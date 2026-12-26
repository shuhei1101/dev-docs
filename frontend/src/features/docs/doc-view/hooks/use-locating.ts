import { useState } from "react";

import type { DocComment } from "@/features/docs/shared/comments/comment-store";

/**
 * コメントのパネルで場所を選ばれたコメントを持つ。
 * 開いている文書が、そのコメントの文書と違う文書に変わったら戻す。
 * `closing` は、パネルが閉じるのを待ってから移り直す間のみ true
 */
export const useLocating = (
  docId: string,
  openDoc: (comment: DocComment) => void,
) => {
  const [locating, setLocating] = useState<DocComment | null>(null);
  const [closing, setClosing] = useState(false);
  const reset = () => {
    setLocating(null);
    setClosing(false);
  };
  const [openedDocId, setOpenedDocId] = useState(docId);
  if (openedDocId !== docId) {
    setOpenedDocId(docId);
    if (locating !== null && locating.docId !== docId) reset();
  }
  return {
    locating,
    closing,
    onLocated: reset,
    onCovered: () => { setClosing(true); },
    // 開いている文書のコメントは移動せず、本文のマーカーまでスクロールするだけにする
    locate: (comment: DocComment) => {
      setLocating(comment);
      setClosing(false);
      if (comment.docId !== docId) openDoc(comment);
    },
  };
};
