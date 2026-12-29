import { Anchor, Group, Text } from "@mantine/core";
import { notifications, notificationsStore } from "@mantine/notifications";
import type { ReactNode } from "react";

import { useDelayedFlag } from "@/shared/hooks/use-delayed-flag";

/** 通知に添える操作（押すと通知を閉じる） */
export type ToastAction = { label: string; onClick: () => void };

type Options = { action?: ToastAction };

const AUTO_CLOSE_MS = 4000;

/** 優先する通知は一覧の先頭に入るため、表示の順のみを末尾にする */
const AT_END = { order: 1 } as const;

/**
 * 通知の種類ごとのロール・色と、自動で閉じるまでの時間（`false` は利用者が閉じるまで残す）。
 * 残ったエラーが同時に表示する件数の上限に達していても、成功と案内はエラーより優先し、初めに見える末尾に出す
 */
const KINDS = {
  success: { role: "status", color: "green", autoClose: AUTO_CLOSE_MS, priority: 1, style: AT_END },
  error: { role: "alert", color: "red", autoClose: false, priority: 0 },
  info: { role: "status", autoClose: AUTO_CLOSE_MS, priority: 1, style: AT_END },
} as const;

type ToastKind = keyof typeof KINDS;

/** 通知の要素を追加してから、文を読み上げの対象に加えるまでの時間（支援技術が要素の変化を検知できる状態になるのを待つ） */
const ANNOUNCE_DELAY_MS = 150;

type AnnouncedTextProps = { text: string };

/**
 * 初めから表示し、通知の要素を追加した後に読み上げの対象に加える文。
 * 文ごと追加された `role="status"` の要素を読み上げない支援技術があるため、文の要素を後から作り直す。
 * 作り直す前は、文ごと追加された時点で読み上げる支援技術での二重の読み上げを防ぐために隠す
 */
const AnnouncedText = ({ text }: AnnouncedTextProps) => {
  const announced = useDelayedFlag(true, ANNOUNCE_DELAY_MS);
  return (
    <span key={String(announced)} aria-hidden={announced ? undefined : true}>
      {text}
    </span>
  );
};

const messageOf = (message: ReactNode, action: ToastAction | undefined, id: string): ReactNode =>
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

/** 表示中か表示待ちの、同じ文のエラーの通知を閉じる */
const hideSameError = (message: string): void => {
  const { notifications: shown, queue } = notificationsStore.getState();
  for (const item of [...shown, ...queue]) {
    if (item.id !== undefined && item.color === KINDS.error.color && item.message === message) {
      notifications.hide(item.id);
    }
  }
};

const show = (kind: ToastKind, message: string, options: Options = {}): void => {
  // 閉じるまで残るエラーが同じ文で増え続けないよう、新しい 1 件に置き換える
  if (kind === "error") hideSameError(message);
  const id = crypto.randomUUID();
  // エラーは、同じ文の通知を `message` の文字列で探すため、文字列のままにする
  const text = KINDS[kind].role === "status" ? <AnnouncedText text={message} /> : message;
  notifications.show({ id, ...KINDS[kind], message: messageOf(text, options.action, id) });
};

/** 画面の右下に出す通知（`@mantine/notifications` を包む） */
export const toast = {
  success: (message: string, options?: Options) => show("success", message, options),
  error: (message: string, options?: Options) => show("error", message, options),
  info: (message: string, options?: Options) => show("info", message, options),
};
