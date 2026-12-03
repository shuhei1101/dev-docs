import { X } from "lucide-react";
import { useMemo, useRef } from "react";
import { toast } from "sonner";

import {
  buildIssueUrl,
  formatComments,
} from "@/features/docs/shared/comments/comment-format";
import {
  type DocComment,
  useCommentStore,
} from "@/features/docs/shared/comments/comment-store";
import type {
  MdmarkCommentListAction,
  MdmarkCommentListElement,
  MdmarkCommentListItem,
} from "@/shared/adapters/mdmark";
import type { GitHubTarget } from "@/shared/api/generated/model";
import { Button } from "@/shared/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/shared/components/ui/sheet";
import { type MdmarkEventHandlers, useMdmarkElement } from "@/shared/hooks/use-mdmark-element";
import { useMediaQuery } from "@/shared/hooks/use-media-query";
import { cn } from "@/shared/lib/utils";

/**
 * 狭い幅のパネル（画面の高さの 75% 以内）。見出しを残し、その下のコメントの一覧を縦にスクロールする。
 * 見出しと操作のバーを残すと一覧にコメント 1 件分を残せない低い画面では、パネル全体を縦にスクロールする
 */
const NARROW_CONTENT = "max-h-sheet w-full gap-0 overflow-y-auto";
const NARROW_LIST = "min-h-0 short-comment-sheet:flex-none short-comment-sheet:overflow-visible";

const EMPTY_TEXT = "コメントはありません。本文の文字列を選ぶと追加できます。";

const QUOTE_LINES = 2;

const ISSUE_ACTION: MdmarkCommentListAction = { key: "issue", label: "Issue を作成" };

const COPY_ACTION: MdmarkCommentListAction = { key: "copy", label: "コピー" };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  github: GitHubTarget | null;
  onLocate: (comment: DocComment) => void;
};

/** コメントを `<mdmark-comment-list>` の 1 件にする */
const toListItem = (comment: DocComment): MdmarkCommentListItem => ({
  id: comment.id,
  docId: `${comment.source}:${comment.path}`,
  docTitle: comment.docTitle,
  quote: comment.quote,
  body: comment.body,
  location: comment.headings.length > 0 ? comment.headings.join(" › ") : "冒頭",
  createdAt: comment.createdAt,
});

/** `<mdmark-comment-list>`（Sheet の中身と一緒に描き始めるため、要素へのつなぎを中身の部品に持つ） */
const CommentList = ({
  props,
  events,
}: {
  props: Partial<MdmarkCommentListElement>;
  events: MdmarkEventHandlers;
}) => {
  const ref = useRef<MdmarkCommentListElement>(null);
  useMdmarkElement(ref, props, events);
  return <mdmark-comment-list ref={ref} />;
};

/** 溜めたコメントの一覧と、コピー・起票 */
export const CommentPanel = ({ open, onOpenChange, github, onLocate }: Props) => {
  const comments = useCommentStore((state) => state.comments);
  const { setSelectedIds, update, remove, restore } = useCommentStore.getState();
  const narrow = useMediaQuery("(max-width: 47.99rem)");

  const items = useMemo(() => comments.map(toListItem), [comments]);
  const selected = useMemo(
    () => comments.filter((comment) => comment.selected).map((comment) => comment.id),
    [comments],
  );
  const actions = useMemo(
    () => (github === null ? [COPY_ACTION] : [ISSUE_ACTION, COPY_ACTION]),
    [github],
  );

  const commentOf = (id: string) => comments.find((comment) => comment.id === id);

  const copy = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      toast.error("クリップボードにコピーできませんでした。");
      return false;
    }
  };

  const onCopy = async (chosen: DocComment[]) => {
    if (await copy(formatComments(chosen))) {
      toast.success(`選択 ${chosen.length} 件をクリップボードにコピーしました。`);
    }
  };

  const onIssue = async (chosen: DocComment[]) => {
    if (github === null) return;
    const body = formatComments(chosen);
    if (!(await copy(body))) return;
    const { url, truncated } = buildIssueUrl(github, body);
    window.open(url, "_blank", "noopener");
    toast.success("Issue の作成画面を別のタブで開きました。");
    if (truncated)
      toast.success("本文が長いため末尾を切り詰め、全文をクリップボードにコピーしました。");
  };

  // 削除したコメントは、通知の「元に戻す」で削除する前の位置に戻す
  const removeWithUndo = (id: string) => {
    const removed = remove(id);
    if (removed === null) return;
    toast("コメントを削除しました。", {
      action: {
        label: "元に戻す",
        onClick: () => restore(removed.comment, removed.index),
      },
    });
  };

  return (
    <Sheet modal={false} disablePointerDismissal open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={narrow ? "bottom" : "right"}
        showCloseButton={false}
        overlay={false}
        className={narrow ? NARROW_CONTENT : "top-12! bottom-0! h-auto! w-96 max-w-full"}
      >
        <SheetHeader className={cn("flex-row items-center justify-between", narrow && "shrink-0")}>
          <SheetTitle>
            コメント{" "}
            <span className="text-sm font-normal text-muted-foreground">{comments.length} 件</span>
          </SheetTitle>
          <Button variant="ghost" size="icon" aria-label="閉じる" onClick={() => onOpenChange(false)}>
            <X />
          </Button>
        </SheetHeader>
        <div className={cn("comment-panel-list flex-1 overflow-y-auto px-4 pb-4", narrow && NARROW_LIST)}>
          <CommentList
            props={{ comments: items, selected, actions, quoteLines: QUOTE_LINES, emptyText: EMPTY_TEXT }}
            events={{
              "mdmark-comments-select": (event) => {
                setSelectedIds((event.detail as { ids: string[] }).ids);
              },
              "mdmark-comments-action": (event) => {
                const { action, ids } = event.detail as { action: string; ids: string[] };
                const chosen = ids.flatMap((id) => commentOf(id) ?? []);
                if (action === COPY_ACTION.key) void onCopy(chosen);
                if (action === ISSUE_ACTION.key) void onIssue(chosen);
              },
              "mdmark-comment-locate": (event) => {
                const comment = commentOf((event.detail as { id: string }).id);
                if (comment !== undefined) onLocate(comment);
              },
              "mdmark-comment-edit": (event) => {
                const { id, body } = event.detail as { id: string; body: string };
                update(id, body);
              },
              "mdmark-comment-delete": (event) => {
                removeWithUndo((event.detail as { id: string }).id);
              },
            }}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
};
