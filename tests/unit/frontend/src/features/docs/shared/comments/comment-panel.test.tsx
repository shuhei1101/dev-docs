import { act, render, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, expect, test, vi } from "vitest";

import { CommentPanel } from "@/features/docs/shared/comments/comment-panel";
import { useCommentStore } from "@/features/docs/shared/comments/comment-store";
import { commentListElement, installFakeMdmarkElements } from "@tests/helpers/mdmark-elements";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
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

const addThree = () => ["一つ目", "二つ目", "三つ目"].map((body) => addComment(body));

const renderPanel = () => render(<CommentPanel open onOpenChange={vi.fn()} github={null} onLocate={vi.fn()} />);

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
  const text = writeText.mock.calls[0][0] as string;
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
  expect(toast).toHaveBeenCalledTimes(1);
  const [message, options] = vi.mocked(toast).mock.calls[0] as unknown as [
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
