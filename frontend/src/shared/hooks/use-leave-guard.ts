import { useBlocker } from "@tanstack/react-router";

import { type ConfirmRequest, useConfirmDialog } from "@/shared/components/confirm-dialog";

/** 画面の中の移動の移動先 */
export type LeaveTarget = { search: Record<string, unknown> };

type Options = {
  /** 画面の中の移動も止めるときの確認のダイアログの文面。省くとタブを閉じる・再読み込みだけ警告する */
  navigation?: ConfirmRequest | undefined;
  /** 止める移動か。省くと全ての移動を止める */
  leaves?: ((next: LeaveTarget) => boolean) | undefined;
  /** 移動を取りやめた後の処理。`from` は、移動しようとしたときにフォーカスしていた要素 */
  onStay?: ((from: Element | null) => void) | undefined;
};

/** `active` の間はタブを閉じる・再読み込みを警告し、`navigation` があれば画面の中の移動も確認のダイアログで止める */
export const useLeaveGuard = (
  active: boolean,
  { navigation, leaves = () => true, onStay }: Options = {},
): void => {
  const confirm = useConfirmDialog();
  useBlocker({
    enableBeforeUnload: () => active,
    shouldBlockFn: async ({ next }) => {
      if (!active || navigation === undefined || !leaves(next)) return false;
      const from = document.activeElement;
      if (await confirm(navigation)) return false;
      onStay?.(from);
      return true;
    },
  });
};
