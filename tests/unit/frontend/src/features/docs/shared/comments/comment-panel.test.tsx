import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import { CommentPanel } from "@/features/docs/shared/comments/comment-panel";
import { useCommentStore } from "@/features/docs/shared/comments/comment-store";
import { commentListElement, installFakeMdmarkElements } from "@tests/helpers/mdmark-elements";
import { failMdmarkLoad } from "@tests/helpers/mdmark-load";
import { toast } from "@/shared/lib/toast";
import { renderWithTheme } from "@tests/helpers/render";

vi.mock("@/shared/lib/toast", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock("@/shared/adapters/mdmark", async (importOriginal) =>
  (await import("@tests/helpers/mdmark-elements")).fakeMdmarkAdapter(importOriginal),
);

installFakeMdmarkElements();

type ListComment = { id: string; docId: string; docTitle: string; location: string };

const writeText = vi.fn();

const addComment = (body: string, headings: string[] = []) =>
  useCommentStore.getState().add({
    docId: "s@main:a.md",
    source: "s",
    ref: "main",
    path: "a.md",
    docTitle: "A",
    headings,
    quote: `引用 ${body}`,
    prefix: "",
    suffix: "",
    body,
  });

const addThree = () => [addComment("一つ目"), addComment("二つ目"), addComment("三つ目")] as const;

const renderPanel = (onOpenChange = vi.fn(), announceLoadFailed = false) =>
  renderWithTheme(
    <CommentPanel
      open
      onOpenChange={onOpenChange}
      github={null}
      onLocate={vi.fn()}
      announceLoadFailed={announceLoadFailed}
    />,
  );

/** 要素の `comments` が代入されるまで待ってから要素を返却する */
const drawnList = async () => {
  await waitFor(() => expect(commentListElement().countOf("comments")).toBeGreaterThan(0));
  return commentListElement();
};

beforeEach(() => {
  vi.clearAllMocks();
  writeText.mockReset();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  useCommentStore.setState({ comments: [] });
});

test("test_comment_panel", async () => {
  const [first, second, third] = addThree();
  useCommentStore.getState().setSelectedIds([first.id, third.id]);
  writeText.mockResolvedValue(undefined);
  renderPanel();
  const list = await drawnList();

  act(() => {
    list.emit("mdmark-comments-action", { action: "copy", ids: [first.id, third.id] });
  });

  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const text = writeText.mock.calls[0]?.[0] as string;
  expect(text).toContain(first.body);
  expect(text).not.toContain(second.body);
  expect(text).toContain(third.body);
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("選択 2 件をクリップボードにコピーしました。"));
});

test("test_comment_panel_when_props", async () => {
  addComment("見出しあり", ["章", "項"]);
  addComment("見出しなし");
  renderPanel();
  const list = await drawnList();

  const comments = list.valueOf("comments") as ListComment[];
  expect(comments.map((item) => item.docTitle)).toEqual(["A", "A"]);
  expect(comments.map((item) => item.location)).toEqual(["章 › 項", "冒頭"]);
  expect((list.valueOf("actions") as { key: string }[]).map((action) => action.key)).toEqual(["copy"]);
});

test("test_comment_panel_when_selected", async () => {
  const [first] = addThree();
  renderPanel();
  const list = await drawnList();

  act(() => {
    list.emit("mdmark-comments-select", { ids: [first.id] });
  });

  expect(useCommentStore.getState().comments.filter((item) => item.selected).map((item) => item.id)).toEqual([first.id]);
  await waitFor(() => expect(list.valueOf("selected")).toEqual([first.id]));
});

test("test_comment_panel_when_clipboard_failed", async () => {
  const comments = addThree();
  writeText.mockRejectedValue(new Error("denied"));
  renderPanel();
  const list = await drawnList();

  act(() => {
    list.emit("mdmark-comments-action", { action: "copy", ids: comments.map((item) => item.id) });
  });

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("クリップボードにコピーできませんでした。"));
});

test("test_comment_panel_when_deleted", async () => {
  const [, second] = addThree();
  const before = useCommentStore.getState().comments;
  renderPanel();
  const list = await drawnList();

  act(() => {
    list.emit("mdmark-comment-delete", { id: second.id });
  });

  await waitFor(() => expect(list.valueOf("comments") as ListComment[]).toHaveLength(2));
  expect(toast.info).toHaveBeenCalledTimes(1);
  const [message, options] = vi.mocked(toast.info).mock.calls[0] as unknown as [
    string,
    { action: { label: string; onClick: () => void } },
  ];
  expect(message).toBe("コメントを削除しました。");
  expect(options.action.label).toBe("元に戻す");

  act(() => options.action.onClick());

  expect(useCommentStore.getState().comments).toEqual(before);
  await waitFor(() =>
    expect((list.valueOf("comments") as ListComment[]).map((item) => item.id)).toEqual(before.map((item) => item.id)),
  );
});

/** 2 件目の修正を要求して、修正欄が出るまで待つ */
const startEditSecond = async () => {
  const [, second] = addThree();
  const onOpenChange = vi.fn();
  renderPanel(onOpenChange);
  const list = await drawnList();
  act(() => {
    list.emit("mdmark-comment-edit-request", { id: second.id });
  });
  const field = await screen.findByRole("textbox", { name: "コメント" });
  return { second, list, field, onOpenChange };
};

test("test_comment_panel_when_edited", async () => {
  const user = userEvent.setup();
  const { second, list, field } = await startEditSecond();

  expect(list.querySelector(`[data-comment-id="${second.id}"]`)?.contains(field)).toBe(true);
  expect(field).toHaveValue(second.body);
  expect(field).toHaveFocus();

  await user.clear(field);
  await user.type(field, "修正した本文");
  await user.click(screen.getByRole("button", { name: "保存" }));

  expect(useCommentStore.getState().comments[1]?.body).toBe("修正した本文");
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "コメント" })).toBeNull());
  expect(list.querySelector(`[data-comment-id="${second.id}"]`)?.textContent).toContain("修正した本文");
});

test("test_comment_panel_when_edit_blank", async () => {
  const user = userEvent.setup();
  const { second, field } = await startEditSecond();

  await user.clear(field);
  await user.type(field, "   ");
  await user.click(screen.getByRole("button", { name: "保存" }));

  expect(screen.getByText("コメントを入力してください。")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "コメント" })).toBeInTheDocument();
  expect(useCommentStore.getState().comments[1]?.body).toBe(second.body);
});

test("test_comment_panel_when_edit_canceled", async () => {
  const user = userEvent.setup();
  const { second, list, field, onOpenChange } = await startEditSecond();

  await user.type(field, "捨てる入力");
  await user.keyboard("{Escape}");

  await waitFor(() => expect(screen.queryByRole("textbox", { name: "コメント" })).toBeNull());
  expect(list.querySelector(`[data-comment-id="${second.id}"]`)?.textContent).toContain(second.body);
  expect(useCommentStore.getState().comments[1]?.body).toBe(second.body);
  expect(onOpenChange).not.toHaveBeenCalled();
});

test("test_comment_panel_when_load_failed", async () => {
  const comments = addThree();
  const { recover } = failMdmarkLoad();
  renderPanel();

  expect(await screen.findByRole("note")).toHaveTextContent("コメントの一覧を表示できませんでした");
  expect(document.querySelector("mdmark-comment-list")).toBeNull();

  await recover();

  const list = await drawnList();
  expect(screen.queryByRole("note")).toBeNull();
  expect((list.valueOf("comments") as ListComment[]).map((item) => item.id)).toEqual(comments.map((item) => item.id));
});

test("test_comment_panel_when_load_failed_announced", async () => {
  failMdmarkLoad();
  renderPanel(vi.fn(), true);

  expect(await screen.findByRole("alert")).toHaveTextContent("コメントの一覧を表示できませんでした");
});
