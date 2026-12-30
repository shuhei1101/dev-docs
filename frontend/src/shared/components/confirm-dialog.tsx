import { Text } from "@mantine/core";
import { ModalsProvider, modals } from "@mantine/modals";
import { type ReactNode, createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

export type ConfirmRequest = {
  title: string;
  description?: ReactNode;
  confirmText: string;
  cancelText?: string;
  variant?: "default" | "destructive";
};

/** `owner` は確認を開いた部品の識別子、`modalId` は `ModalsProvider` のダイアログの識別子 */
type Pending = { modalId: string; owner: string; request: ConfirmRequest; resolve: (ok: boolean) => void };
type Confirm = (request: ConfirmRequest) => Promise<boolean>;

type ConfirmContextValue = {
  isOpen: boolean;
  open: (params: { owner: string; request: ConfirmRequest }) => Promise<boolean>;
  /** `owner` が開いた確認と、次のタスクで開く予定の確認を取り消す */
  dismiss: (owner: string) => void;
};

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

/** `ModalsProvider` で確認のダイアログを開く */
const openModal = ({ modalId, request }: Pending, onAnswer: (ok: boolean) => void) => {
  const { title, description, confirmText, cancelText = "キャンセル", variant = "default" } = request;
  modals.openConfirmModal({
    modalId,
    title,
    children: (
      <Text size="sm" c="dimmed" component="div">
        {description}
      </Text>
    ),
    labels: { confirm: confirmText, cancel: cancelText },
    // テーマの Button の既定は variant が default で、color のみでは赤にならない
    confirmProps: { variant: "filled", ...(variant === "destructive" ? { color: "red" } : {}) },
    withCloseButton: false,
    closeOnConfirm: false,
    closeOnCancel: false,
    onConfirm: () => { onAnswer(true); },
    onCancel: () => { onAnswer(false); },
    // 外側のクリックと Esc は onCancel を呼ばず onClose のみを呼ぶ
    onClose: () => { onAnswer(false); },
  });
};

/**
 * `useConfirmDialog` から開く確認のダイアログを 1 つだけ持つ。
 * 同じ Esc が下のダイアログにも届くため、その処理が全て終わる次のタスクで開閉する
 */
export const ConfirmDialogProvider = ({ children }: { children: ReactNode }) => {
  const [isOpen, setIsOpen] = useState(false);
  // 開いている確認と、次のタスクで開く予定の確認
  const active = useRef<Pending | null>(null);
  const scheduled = useRef(new Set<Pending>());

  /** 開いている確認を閉じ、`ok` で解決する */
  const settle = useCallback((ok: boolean) => {
    const closing = active.current;
    if (closing === null) return;
    active.current = null;
    setIsOpen(false);
    modals.close(closing.modalId);
    closing.resolve(ok);
  }, []);

  const show = useCallback(
    (next: Pending) => {
      const previous = active.current;
      active.current = next;
      setIsOpen(true);
      openModal(next, (ok) => {
        setTimeout(() => {
          if (active.current === next) settle(ok);
        });
      });
      // 開いている確認は、取り消した扱いにして置き換える。
      // 先に閉じるとフォーカスの戻り先が変わるため、次の確認を開いた後に閉じる
      if (previous === null) return;
      modals.close(previous.modalId);
      previous.resolve(false);
    },
    [settle],
  );

  const open = useCallback<ConfirmContextValue["open"]>(
    ({ owner, request }) =>
      new Promise<boolean>((resolve) => {
        const next: Pending = { modalId: crypto.randomUUID(), owner, request, resolve };
        scheduled.current.add(next);
        setTimeout(() => {
          if (!scheduled.current.delete(next)) return;
          // 確認のボタンへフォーカスが移る前に、Modal の副作用が戻り先（今の要素）を記録できるよう、同期で反映する
          flushSync(() => { show(next); });
        });
      }),
    [show],
  );

  const dismiss = useCallback(
    (owner: string) => {
      for (const next of scheduled.current) {
        if (next.owner !== owner) continue;
        scheduled.current.delete(next);
        next.resolve(false);
      }
      if (active.current?.owner === owner) settle(false);
    },
    [settle],
  );

  return (
    <ConfirmContext.Provider value={{ isOpen, open, dismiss }}>
      <ModalsProvider>{children}</ModalsProvider>
    </ConfirmContext.Provider>
  );
};

const useConfirmContext = (): ConfirmContextValue => {
  const context = useContext(ConfirmContext);
  if (context === null)
    throw new Error("ConfirmDialogProvider の中で使用してください");
  return context;
};

/** 確認のダイアログを開き、確定なら true を返却する関数を返却する。呼び出した部品が描画から除かれたら、開いた確認を取り消す */
export const useConfirmDialog = (): Confirm => {
  const { open, dismiss } = useConfirmContext();
  const owner = useId();
  useEffect(() => () => { dismiss(owner); }, [dismiss, owner]);
  return (request) => open({ owner, request });
};

/**
 * `useConfirmDialog` の確認のダイアログを開いているか。
 * Mantine の `Modal.Stack` は、重ねた下のダイアログを隠すため使用しない
 */
export const useIsConfirmDialogOpen = (): boolean => useConfirmContext().isOpen;
