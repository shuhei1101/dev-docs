import { Pencil, Trash2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  buildIssueUrl,
  formatComments,
} from "@/features/docs/shared/comments/comment-format";
import {
  type DocComment,
  useCommentStore,
} from "@/features/docs/shared/comments/comment-store";
import type { GitHubTarget } from "@/shared/api/generated/model";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/checkbox";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/shared/components/ui/sheet";
import { Textarea } from "@/shared/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip";
import { useMediaQuery } from "@/shared/hooks/use-media-query";
import { cn } from "@/shared/lib/utils";

/**
 * 狭い幅のパネル（画面の高さの 25% 以内）。見出しとフッターを残し、間の一覧を縦にスクロールする。
 * 見出しとフッターを残すと一覧にコメント 1 件分を残せない低い画面では、パネル全体を縦にスクロールする
 */
const NARROW_CONTENT = "max-h-sheet-quarter w-full gap-0 overflow-y-auto";
const NARROW_LIST = "min-h-0 short-comment-sheet:flex-none short-comment-sheet:overflow-visible";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  github: GitHubTarget | null;
  onLocate: (comment: DocComment) => void;
};

const placeOf = (comment: DocComment): string =>
  [
    comment.docTitle,
    ...(comment.headings.length > 0 ? comment.headings : ["冒頭"]),
  ].join(" › ");

/** 溜めたコメントの一覧と、コピー・起票 */
export const CommentPanel = ({
  open,
  onOpenChange,
  github,
  onLocate,
}: Props) => {
  const { comments, setSelected, update, remove, restore } = useCommentStore();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const narrow = useMediaQuery("(max-width: 47.99rem)");

  const chosen = comments.filter((comment) => comment.selected);
  const all = comments.length > 0 && chosen.length === comments.length;
  const mixed = chosen.length > 0 && !all;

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

  const copy = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      toast.error("クリップボードにコピーできませんでした。");
      return false;
    }
  };

  const onCopy = async () => {
    if (await copy(formatComments(chosen))) {
      toast.success(
        `選択 ${chosen.length} 件をクリップボードにコピーしました。`,
      );
    }
  };

  const onIssue = async () => {
    if (github === null) return;
    const body = formatComments(chosen);
    if (!(await copy(body))) return;
    const { url, truncated } = buildIssueUrl(github, body);
    window.open(url, "_blank", "noopener");
    toast.success("Issue の作成画面を別のタブで開きました。");
    if (truncated)
      toast.success(
        "本文が長いため末尾を切り詰め、全文をクリップボードにコピーしました。",
      );
  };

  const startEdit = (comment: DocComment) => {
    setEditingId(comment.id);
    setDraft(comment.body);
    setInvalid(false);
  };

  const save = () => {
    if (draft.trim() === "") {
      setInvalid(true);
      return;
    }
    if (editingId !== null) update(editingId, draft);
    setEditingId(null);
  };

  return (
    <Sheet
      modal={false}
      disablePointerDismissal
      open={open}
      onOpenChange={onOpenChange}
    >
      <SheetContent
        side={narrow ? "bottom" : "right"}
        showCloseButton={false}
        overlay={false}
        className={
          narrow ? NARROW_CONTENT : "top-12! bottom-0! h-auto! w-96 max-w-full"
        }
      >
        <SheetHeader
          className={cn(
            "flex-row items-center justify-between",
            narrow && "shrink-0",
          )}
        >
          <SheetTitle>
            コメント{" "}
            <span className="text-sm font-normal text-muted-foreground">
              {comments.length} 件
            </span>
          </SheetTitle>
          <Button
            variant="ghost"
            size="icon"
            aria-label="閉じる"
            onClick={() => onOpenChange(false)}
          >
            <X />
          </Button>
        </SheetHeader>
        <div
          className={cn(
            "flex flex-1 flex-col gap-3 overflow-y-auto px-4",
            narrow && NARROW_LIST,
          )}
        >
          {comments.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              コメントはありません。本文の文字列を選ぶと追加できます。
            </p>
          ) : (
            <>
              <div className="flex items-center gap-2 text-sm">
                <Checkbox
                  id="select-all-comments"
                  aria-label="すべて選択"
                  checked={all}
                  indeterminate={mixed}
                  onCheckedChange={(checked) => setSelected(null, checked)}
                />
                <label htmlFor="select-all-comments">すべて選択</label>
              </div>
              <ul className="space-y-3">
                {comments.map((comment, index) => (
                  <li
                    key={comment.id}
                    className="space-y-2 rounded-lg border border-border p-3"
                  >
                    <div className="flex items-start gap-2">
                      <Checkbox
                        aria-label={`${index + 1} 件目を選択`}
                        checked={comment.selected}
                        onCheckedChange={(checked) =>
                          setSelected(comment.id, checked)
                        }
                      />
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left text-xs text-primary hover:underline"
                        onClick={() => onLocate(comment)}
                      >
                        {placeOf(comment)}
                      </button>
                      {editingId !== comment.id && (
                        <>
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={`${index + 1} 件目のコメントを修正`}
                                  onClick={() => startEdit(comment)}
                                />
                              }
                            >
                              <Pencil />
                            </TooltipTrigger>
                            <TooltipContent>修正</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={`${index + 1} 件目のコメントを削除`}
                                  onClick={() => removeWithUndo(comment.id)}
                                />
                              }
                            >
                              <Trash2 />
                            </TooltipTrigger>
                            <TooltipContent>削除</TooltipContent>
                          </Tooltip>
                        </>
                      )}
                    </div>
                    <blockquote className="line-clamp-2 border-l-2 border-border pl-2 text-xs text-muted-foreground">
                      「{comment.quote}」
                    </blockquote>
                    {editingId === comment.id ? (
                      <div className="space-y-2">
                        <Textarea
                          aria-label="コメント"
                          ref={(element) => element?.focus()}
                          value={draft}
                          onChange={(event) => setDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key !== "Escape") return;
                            // パネルまで閉じないよう、Esc を修正欄で止める
                            event.stopPropagation();
                            setEditingId(null);
                          }}
                        />
                        {invalid && (
                          <p className="text-xs text-destructive">
                            コメントを入力してください。
                          </p>
                        )}
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setEditingId(null)}
                          >
                            キャンセル
                          </Button>
                          <Button size="sm" onClick={save}>
                            保存
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm whitespace-pre-wrap">
                        {comment.body}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        {comments.length > 0 && (
          <div
            className={cn(
              "flex gap-2 border-t border-border p-4",
              narrow && "shrink-0",
            )}
          >
            <Button disabled={chosen.length === 0} onClick={onCopy}>
              選択 {chosen.length} 件をコピー
            </Button>
            {github !== null && (
              <Button
                variant="outline"
                disabled={chosen.length === 0}
                onClick={onIssue}
              >
                Issue を作成
              </Button>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
};
