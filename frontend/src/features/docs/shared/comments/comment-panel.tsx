import { X } from "lucide-react";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  MdmarkCommentEditRequestDetail,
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
import { Textarea } from "@/shared/components/ui/textarea";
import {
  type MdmarkEventHandlers,
  useCellContainers,
  useMdmarkElement,
} from "@/shared/hooks/use-mdmark-element";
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

const BLANK_MESSAGE = "コメントを入力してください。";

/** コメントの本文の入れ物の列のキー */
const BODY_SLOT = "body";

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

type EditFormProps = {
  initial: string;
  onSave: (body: string) => void;
  onCancel: () => void;
};

/** コメントの修正欄。空白だけの本文は保存せず、修正欄の下に案内を出す */
const CommentEditForm = ({ initial, onSave, onCancel }: EditFormProps) => {
  const [draft, setDraft] = useState(initial);
  const [blank, setBlank] = useState(false);
  const errorId = useId();
  const save = () => {
    if (draft.trim() === "") {
      setBlank(true);
      return;
    }
    onSave(draft);
  };
  return (
    <div className="space-y-2">
      <Textarea
        aria-label="コメント"
        // mdmark の本文の中では box-sizing が border-box でなく、枠からはみ出す
        className="box-border"
        aria-invalid={blank || undefined}
        aria-describedby={blank ? errorId : undefined}
        value={draft}
        // 修正を始めたコメントの修正欄へフォーカスを移す
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          // パネルの Sheet を閉じない
          event.stopPropagation();
          event.preventDefault();
          onCancel();
        }}
      />
      {blank && (
        <p id={errorId} className="text-sm text-destructive">
          {BLANK_MESSAGE}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          キャンセル
        </Button>
        <Button size="sm" onClick={save}>
          保存
        </Button>
      </div>
    </div>
  );
};

/** 溜めたコメントの一覧と、コピー・起票 */
export const CommentPanel = ({ open, onOpenChange, github, onLocate }: Props) => {
  const comments = useCommentStore((state) => state.comments);
  const { setSelectedIds, update, remove, restore } = useCommentStore.getState();
  const narrow = useMediaQuery("(max-width: 47.99rem)");
  // 修正中のコメントの ID
  const [editing, setEditing] = useState<string | null>(null);
  const containerOf = useCellContainers();
  const renderBody = useCallback(
    (comment: MdmarkCommentListItem) => containerOf(comment.id, BODY_SLOT),
    [containerOf],
  );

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
    if (editing === id) setEditing(null);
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
            props={{
              comments: items,
              selected,
              actions,
              quoteLines: QUOTE_LINES,
              emptyText: EMPTY_TEXT,
              externalForm: true,
              renderBody,
            }}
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
              "mdmark-comment-edit-request": (event) => {
                setEditing((event.detail as MdmarkCommentEditRequestDetail).id);
              },
              "mdmark-comment-delete": (event) => {
                removeWithUndo((event.detail as { id: string }).id);
              },
            }}
          />
          {comments.map((comment) =>
            createPortal(
              editing === comment.id ? (
                <CommentEditForm
                  initial={comment.body}
                  onSave={(body) => {
                    update(comment.id, body);
                    setEditing(null);
                  }}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <p className="text-sm whitespace-pre-wrap wrap-anywhere">{comment.body}</p>
              ),
              containerOf(comment.id, BODY_SLOT),
              comment.id,
            ),
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
};
