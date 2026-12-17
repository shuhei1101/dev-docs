import { Button, Group, Modal, Text, getDefaultZIndex } from "@mantine/core";
import { type ReactNode, createContext, useContext, useState } from "react";


export type ConfirmRequest = {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  destructive: boolean;
};

type Pending = { request: ConfirmRequest; resolve: (ok: boolean) => void };
type Confirm = (request: ConfirmRequest) => Promise<boolean>;

const ConfirmContext = createContext<Confirm | null>(null);

/** `useConfirmDialog` から開く確認のダイアログを 1 つだけ持つ */
export const ConfirmDialogProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  const [pending, setPending] = useState<Pending | null>(null);

  const confirm: Confirm = (request) =>
    new Promise<boolean>((resolve) => {
      setPending({ request, resolve });
    });

  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {/* 確認のダイアログは外側のクリックで閉じず、Esc で閉じる */}
      <Modal
        opened={pending !== null}
        onClose={() => close(false)}
        title={pending?.request.title}
        closeOnClickOutside={false}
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

/** 確認のダイアログを開き、確定なら true を返却する関数を返却する */
export const useConfirmDialog = (): Confirm => {
  const confirm = useContext(ConfirmContext);
  if (confirm === null)
    throw new Error("ConfirmDialogProvider の中で使用してください");
  return confirm;
};
