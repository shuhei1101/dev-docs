import { type RefObject, useEffect } from "react";

import type { DocComment } from "@/features/docs/shared/comments/comment-store";
import type { MdmarkHandle } from "@/features/docs/shared/use-mdmark";

/** マーカーの行の上端と下端から、表示を判定する点までの距離（CSS px）。スクロールの位置の端数による重なりを除く */
const HIT_TEST_INSET_PX = 2;

/** 要素を含むブロック（見出し・段落・項目・セルなど） */
const blockOf = (element: HTMLElement): HTMLElement => {
  const parent = element.parentElement;
  if (parent === null || !getComputedStyle(element).display.startsWith("inline")) return element;
  return blockOf(parent);
};

/** マーカーのどの行も、全体を表示できていないか。次の行の文字がマーカーに重なる見出しがあるため、マーカーを含むブロックで判定する */
export const isMarkCovered = (mark: HTMLElement): boolean => {
  const block = blockOf(mark);
  const isVisible = ({ left, width, top, bottom }: DOMRect) =>
    [top + HIT_TEST_INSET_PX, bottom - HIT_TEST_INSET_PX].every((y) =>
      block.contains(document.elementFromPoint(left + width / 2, y)),
    );
  return !Array.from(mark.getClientRects()).some(isVisible);
};

/** 画面の下に重なるパネルがあるか */
const hasBottomPanel = (): boolean =>
  parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--mantine-bottom-panel-height")) > 0;

type UseCommentLocationOptions = {
  /** mdmark が本文を描いた要素 */
  ref: RefObject<HTMLElement | null>;
  ready: boolean;
  handle: MdmarkHandle | null;
  docId: string;
  /** 場所を選ばれたコメント */
  locating: DocComment | null;
  /** コメントのパネルが閉じるのを待っているか */
  closing: boolean;
  /** コメントのパネルを開いているか */
  panelOpen: boolean;
  /** コメントの箇所へ移り終えたとき */
  onLocated: () => void;
  /** マーカーがパネルに隠れて表示できないとき（パネルを閉じる） */
  onCovered: () => void;
};

/** 場所を選ばれたコメントのマーカーへ移る。画面の下に重なるパネルに隠れる場合は、パネルが閉じた後に移り直す */
export const useCommentLocation = ({
  ref,
  ready,
  handle,
  docId,
  locating,
  closing,
  panelOpen,
  onLocated,
  onCovered,
}: UseCommentLocationOptions) => {
  useEffect(() => {
    if (!ready || handle === null || locating === null || locating.docId !== docId) return;
    if (closing && panelOpen) return;
    let cancelled = false;
    void handle.reloadComments().then(() => {
      if (cancelled) return;
      handle.focusComment(locating.id);
      const mark = ref.current?.querySelector<HTMLElement>(".mdmark-comment-mark[data-focused]") ?? null;
      if (panelOpen && mark !== null && hasBottomPanel() && isMarkCovered(mark)) {
        // マーカーにフォーカスを残して閉じると、パネルが、開いたボタンへフォーカスを戻す
        mark.blur();
        onCovered();
        return;
      }
      onLocated();
    });
    return () => {
      cancelled = true;
    };
  }, [ref, ready, handle, locating, docId, closing, panelOpen, onLocated, onCovered]);
};
