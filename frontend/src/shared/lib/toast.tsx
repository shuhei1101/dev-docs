import { Anchor, Group, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import type { ReactNode } from "react";

/** 通知に添える操作（押すと通知を閉じる） */
export type ToastAction = { label: string; onClick: () => void };

type Options = { action?: ToastAction };

const AUTO_CLOSE_MS = 4000;

const messageOf = (message: string, action: ToastAction | undefined, id: string): ReactNode =>
  action === undefined ? (
    message
  ) : (
    <Group justify="space-between" wrap="nowrap" gap="sm">
      <Text size="sm">{message}</Text>
      <Anchor
        component="button"
        type="button"
        size="sm"
        onClick={() => {
          action.onClick();
          notifications.hide(id);
        }}
      >
        {action.label}
      </Anchor>
    </Group>
  );

const show = (color: string | undefined, message: string, options: Options = {}): void => {
  const id = crypto.randomUUID();
  notifications.show({
    id,
    ...(color === undefined ? {} : { color }),
    message: messageOf(message, options.action, id),
    autoClose: AUTO_CLOSE_MS,
  });
};

/** 画面の右下に出す通知（`@mantine/notifications` を包む） */
export const toast = {
  success: (message: string, options?: Options) => show("green", message, options),
  error: (message: string, options?: Options) => show("red", message, options),
  info: (message: string, options?: Options) => show(undefined, message, options),
};
