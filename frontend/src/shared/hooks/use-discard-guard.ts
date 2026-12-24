import type { MouseEvent } from "react";

import { type ConfirmRequest, useConfirmDialog, useIsConfirmDialogOpen } from "@/shared/components/confirm-dialog";

type Options = {
  /** 入力済みか */
  dirty: boolean;
  /** 破棄の確認の文面 */
  discard: ConfirmRequest;
  /** ダイアログを閉じる処理 */
  onClose: () => void;
};

type DiscardGuard = {
  /** `Modal` の `onClose` とキャンセルのボタンに指定する、閉じる操作 */
  requestClose: () => void;
  /** `Modal` の `overlayProps` に指定する値 */
  overlayProps: { onMouseDown: (event: MouseEvent) => void };
};

// 外側を押してもフォーカスをダイアログの要素に残し、破棄の確認を取り消した後に戻せるようにする
const overlayProps: DiscardGuard["overlayProps"] = {
  onMouseDown: (event) => { event.preventDefault(); },
};

/** 入力を持つダイアログを閉じる操作を受け、入力済みなら破棄の確認で確定した場合のみ閉じる */
export const useDiscardGuard = ({ dirty, discard, onClose }: Options): DiscardGuard => {
  const confirm = useConfirmDialog();
  const confirming = useIsConfirmDialogOpen();

  const requestClose = () => {
    // 確認のダイアログで押した Esc は、下のダイアログの onClose にも届く
    if (confirming) return;
    if (!dirty) {
      onClose();
      return;
    }
    void confirm(discard).then((ok) => {
      if (ok) onClose();
    });
  };

  return { requestClose, overlayProps };
};
