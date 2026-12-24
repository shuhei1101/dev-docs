import { Button, Group, Stack, Text, Textarea } from "@mantine/core";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "@/shared/lib/toast";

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
import { MdmarkLoadFailedNotice } from "@/shared/components/mdmark-load-failed";
import { SidePanel } from "@/shared/components/side-panel/side-panel";
import {
  type MdmarkEventHandlers,
  useCellContainers,
  useMdmarkElement,
} from "@/shared/hooks/use-mdmark-element";

import classes from "@/features/docs/shared/comments/comment-panel.module.css";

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
  /** 一覧の読み込みの失敗を読み上げるか（本文の側に失敗の警告が出ない場合に true） */
  announceLoadFailed: boolean;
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
  announceLoadFailed,
}: {
  props: Partial<MdmarkCommentListElement>;
  events: MdmarkEventHandlers;
  announceLoadFailed: boolean;
}) => {
  const ref = useRef<MdmarkCommentListElement>(null);
  const { error } = useMdmarkElement(ref, props, events);
  if (error !== null) {
    return (
      <MdmarkLoadFailedNotice title="コメントの一覧を表示できませんでした" announce={announceLoadFailed} />
    );
  }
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
    <Stack gap="xs">
      <Textarea
        aria-label="コメント"
        autosize
        minRows={3}
        error={blank ? BLANK_MESSAGE : undefined}
        errorProps={{ id: errorId }}
        aria-describedby={blank ? errorId : undefined}
        value={draft}
        // 修正を始めたコメントの修正欄へフォーカスを移す
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
        // 修正欄の Esc でパネル（Drawer）を閉じない
        data-mantine-stop-propagation
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onCancel();
        }}
      />
      <Group justify="flex-end" gap="xs">
        <Button variant="subtle" onClick={onCancel}>
          キャンセル
        </Button>
        <Button variant="filled" onClick={save}>
          保存
        </Button>
      </Group>
    </Stack>
  );
};

/** 溜めたコメントの一覧と、コピー・起票 */
export const CommentPanel = ({ open, onOpenChange, github, onLocate, announceLoadFailed }: Props) => {
  const comments = useCommentStore((state) => state.comments);
  const { setSelectedIds, update, remove, restore } = useCommentStore.getState();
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
    toast.info("コメントを削除しました。", {
      action: {
        label: "元に戻す",
        onClick: () => restore(removed.comment, removed.index),
      },
    });
  };

  return (
    <SidePanel
      opened={open}
      onClose={() => onOpenChange(false)}
      title={
        <>
          コメント{" "}
          <Text component="span" size="sm" c="dimmed">
            {comments.length} 件
          </Text>
        </>
      }
      size="sm"
      narrowHeight="tall"
      bodyClassName={`comment-panel-list ${classes["list"]}`}
    >
          <CommentList
            announceLoadFailed={announceLoadFailed}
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
                <Text size="sm" className={classes["body"]}>
                  {comment.body}
                </Text>
              ),
              containerOf(comment.id, BODY_SLOT),
              comment.id,
            ),
          )}
    </SidePanel>
  );
};
