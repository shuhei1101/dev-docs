import { Button, Group, Modal, Text, getDefaultZIndex } from "@mantine/core";
import { type ReactNode, createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";


export type ConfirmRequest = {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  destructive: boolean;
};

/** `owner` は確認を開いた部品の識別子 */
type Pending = { owner: string; request: ConfirmRequest; resolve: (ok: boolean) => void };
type Confirm = (request: ConfirmRequest) => Promise<boolean>;

type ConfirmContextValue = {
  isOpen: boolean;
  open: (params: { owner: string; request: ConfirmRequest }) => Promise<boolean>;
  /** `owner` が開いた確認と、次のタスクで開く予定の確認を取り消す */
  dismiss: (owner: string) => void;
};

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

/**
 * `useConfirmDialog` から開く確認のダイアログを 1 つだけ持つ。
 * 同じ Esc が下のダイアログにも届くため、その処理が全て終わる次のタスクで開閉する
 */
export const ConfirmDialogProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  const [pending, setPending] = useState<Pending | null>(null);
  // 開いている確認と、次のタスクで開く予定の確認
  const active = useRef<Pending | null>(null);
  const scheduled = useRef(new Set<Pending>());

  const show = useCallback((next: Pending | null) => {
    active.current = next;
    setPending(next);
  }, []);

  const open = useCallback<ConfirmContextValue["open"]>(
    ({ owner, request }) =>
      new Promise<boolean>((resolve) => {
        const next: Pending = { owner, request, resolve };
        scheduled.current.add(next);
        setTimeout(() => {
          if (!scheduled.current.delete(next)) return;
          // 開いている確認は、取り消した扱いにして置き換える
          active.current?.resolve(false);
          // 確認のボタンへフォーカスが移る前に、Modal の副作用が戻り先（今の要素）を記録できるよう、同期で反映する
          flushSync(() => {
            show(next);
          });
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
      const opened = active.current;
      if (opened?.owner !== owner) return;
      show(null);
      opened.resolve(false);
    },
    [show],
  );

  const close = (ok: boolean) => {
    const closing = active.current;
    setTimeout(() => {
      if (closing === null || active.current !== closing) return;
      show(null);
      closing.resolve(ok);
    });
  };

  return (
    <ConfirmContext.Provider value={{ isOpen: pending !== null, open, dismiss }}>
      {children}
      {/* 外側のクリックと Esc は、キャンセルと同じ扱いで閉じる */}
      <Modal
        opened={pending !== null}
        onClose={() => close(false)}
        title={pending?.request.title}
        withCloseButton={false}
        // ほかのダイアログの上で開く
        zIndex={getDefaultZIndex("modal") + 1}
      >
        <Text size="sm" c="dimmed" component="div">
          {pending?.request.description}
        </Text>
        <Group justify="flex-end" mt="lg">
          <Button onClick={() => close(false)}>キャンセル</Button>
          <Button
            variant="filled"
            color={pending?.request.destructive ? "red" : undefined}
            onClick={() => close(true)}
          >
            {pending?.request.confirmLabel}
          </Button>
        </Group>
      </Modal>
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

/** `useConfirmDialog` の確認のダイアログを開いているか */
export const useIsConfirmDialogOpen = (): boolean => useConfirmContext().isOpen;
