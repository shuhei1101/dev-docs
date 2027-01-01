import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { CommentPanel } from "@/features/docs/shared/comments/comment-panel";
import { useCommentStore } from "@/features/docs/shared/comments/comment-store";
import { ConfirmDialogProvider } from "@/shared/components/confirm-dialog";
import { nextTask, waitForClosed } from "@tests/helpers/dialog";
import { commentListElement, installFakeMdmarkElements } from "@tests/helpers/mdmark-elements";
import { failMdmarkLoad } from "@tests/helpers/mdmark-load";
import { toast } from "@/shared/lib/toast";
import { renderInRouter } from "@tests/helpers/render";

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

type PanelHostProps = { onOpenChange: (open: boolean) => void; announceLoadFailed: boolean };

/** パネルを開いた状態で描き、`パネルの開閉` のボタンで `open` を切り替える */
const PanelHost = ({ onOpenChange, announceLoadFailed }: PanelHostProps) => {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => { setOpen((current) => !current); }}>
        パネルの開閉
      </button>
      <CommentPanel
        open={open}
        onOpenChange={onOpenChange}
        github={null}
        onLocate={vi.fn()}
        announceLoadFailed={announceLoadFailed}
      />
    </>
  );
};

const renderPanel = (onOpenChange = vi.fn(), announceLoadFailed = false) =>
  renderInRouter(
    <ConfirmDialogProvider>
      <PanelHost onOpenChange={onOpenChange} announceLoadFailed={announceLoadFailed} />
    </ConfirmDialogProvider>,
    "/s/a.md?panel=comments",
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

// 選択したコメントのみをクリップボードにコピーし、件数を通知する（正常系）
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

// 文書の名前と、見出しの階層か「冒頭」を一覧に指定し、操作をコピーのみにする（正常系）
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

// 一覧での選択を保存し、一覧の選択の状態に反映する（正常系）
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

// クリップボードへの書き込みに失敗した場合、失敗を通知する（異常系）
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

// コメントを削除すると通知を 1 回出し、「元に戻す」で元の順番に戻す（正常系）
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

const findField = () => screen.findByRole("textbox", { name: "コメント" });

const requestEdit = (list: ReturnType<typeof commentListElement>, id: string) => { act(() => {
    list.emit("mdmark-comment-edit-request", { id });
  }); };

const requestDelete = (list: ReturnType<typeof commentListElement>, id: string) => { act(() => {
    list.emit("mdmark-comment-delete", { id });
  }); };

/** 2 件目の修正を要求して、修正欄が出るまで待つ */
const startEditSecond = async () => {
  const [first, second] = addThree();
  const onOpenChange = vi.fn();
  const { router } = renderPanel(onOpenChange);
  const list = await drawnList();
  requestEdit(list, second.id);
  const field = await findField();
  return { first, second, list, field, onOpenChange, router };
};

const DISCARD_TITLE = "修正した内容を破棄しますか?";

/** 破棄の確認のダイアログが出るまで待ち、ボタンを押して閉じるまで待つ */
const answerDiscard = async (button: "キャンセル" | "破棄") => {
  const dialog = await screen.findByRole("dialog", { name: DISCARD_TITLE });
  expect(dialog).toHaveTextContent("コメントの修正欄に入力した内容は保存されていません。");
  await userEvent.click(within(dialog).getByRole("button", { name: button }));
  await waitForClosed(DISCARD_TITLE);
};

// 修正欄を対象のコメントの中に出してフォーカスし、保存すると本文を書き換えて欄を閉じる（正常系）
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

// 修正欄が空白のみの場合、入力を求めるエラーを出し、保存せずに欄を残す（異常系）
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

// 変更の無い修正欄で Esc を押すと、本文を保って欄のみを閉じ、パネルを閉じない（正常系）
test("test_comment_panel_when_edit_canceled", async () => {
  const user = userEvent.setup();
  const { second, list, field, onOpenChange } = await startEditSecond();

  await user.click(field);
  await user.keyboard("{Escape}");

  await waitFor(() => expect(screen.queryByRole("textbox", { name: "コメント" })).toBeNull());
  expect(list.querySelector(`[data-comment-id="${second.id}"]`)?.textContent).toContain(second.body);
  expect(useCommentStore.getState().comments[1]?.body).toBe(second.body);
  expect(onOpenChange).not.toHaveBeenCalled();
});

// mdmark を読み込めない場合は一覧の代わりに失敗の案内を出し、読み込めるようになると一覧を出す（異常系）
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

// 失敗の通知を担当する場合、mdmark を読み込めないことを `alert` で出す（異常系）
test("test_comment_panel_when_load_failed_announced", async () => {
  failMdmarkLoad();
  renderPanel(vi.fn(), true);

  expect(await screen.findByRole("alert")).toHaveTextContent("コメントの一覧を表示できませんでした");
});

// 修正中のキャンセル・Esc・別のコメントの修正・削除で破棄の確認を取り消すと、入力した内容とコメントを残す（正常系）
test("test_comment_panel_when_edit_discard_cancelled", async () => {
  const { first, second, list, field } = await startEditSecond();
  const before = useCommentStore.getState().comments;
  await userEvent.type(field, "の追記");
  const operations: (() => Promise<void> | void)[] = [
    () => userEvent.click(screen.getByRole("button", { name: "キャンセル" })),
    () => userEvent.type(field, "{Escape}"),
    () => { requestEdit(list, first.id); },
    () => { requestDelete(list, second.id); },
  ];

  for (const operate of operations) {
    await operate();
    await answerDiscard("キャンセル");
    expect(await findField()).toHaveValue(`${second.body}の追記`);
    expect(useCommentStore.getState().comments).toEqual(before);
  }
});

// 修正中のキャンセル・Esc・別のコメントの修正・削除で破棄を確定すると、入力した内容を破棄して操作を続ける（正常系）
test("test_comment_panel_when_edit_discard_confirmed", async () => {
  const { first, second, list, field } = await startEditSecond();
  const secondCell = () => list.querySelector(`[data-comment-id="${second.id}"]`);

  await userEvent.type(field, "の追記");
  await userEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  await answerDiscard("破棄");
  expect(screen.queryByRole("textbox", { name: "コメント" })).toBeNull();
  expect(secondCell()?.textContent).toBe(second.body);

  requestEdit(list, second.id);
  await userEvent.type(await findField(), "の追記{Escape}");
  await answerDiscard("破棄");
  expect(screen.queryByRole("textbox", { name: "コメント" })).toBeNull();
  expect(secondCell()?.textContent).toBe(second.body);

  requestEdit(list, second.id);
  await userEvent.type(await findField(), "の追記");
  requestEdit(list, first.id);
  await answerDiscard("破棄");
  expect(await findField()).toHaveValue(first.body);

  await userEvent.type(await findField(), "の追記");
  requestDelete(list, first.id);
  await answerDiscard("破棄");
  expect(screen.queryByRole("textbox", { name: "コメント" })).toBeNull();
  expect(useCommentStore.getState().comments).toHaveLength(2);
});

// 入力した内容を元に戻した場合、破棄の確認を出さずに修正欄を閉じる（正常系）
test("test_comment_panel_when_edit_reverted", async () => {
  const { field } = await startEditSecond();

  await userEvent.type(field, "x{Backspace}{Escape}");
  await nextTask();

  expect(screen.queryByRole("dialog", { name: DISCARD_TITLE })).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "コメント" })).toBeNull();
});

// ほかの箇所で保存された本文を、未変更の修正欄には反映し、変更中の修正欄には反映しない（正常系）
test("test_comment_panel_when_saved_elsewhere", async () => {
  const { second, field } = await startEditSecond();
  const saveElsewhere = (body: string) => { act(() => {
      useCommentStore.getState().update(second.id, body);
    }); };

  saveElsewhere("別の箇所の本文");
  expect(field).toHaveValue("別の箇所の本文");

  await userEvent.type(field, "の追記");
  saveElsewhere("さらに別の本文");
  expect(field).toHaveValue("別の箇所の本文の追記");
});

// 修正中にパネルが閉じる移動をすると破棄を確認し、取り消すと留まり、確定すると移動する（正常系）
test("test_comment_panel_when_navigation_blocked", async () => {
  const { field, router, second } = await startEditSecond();
  await userEvent.type(field, "の追記");

  act(() => { router.history.push("/s/a.md"); });
  await answerDiscard("キャンセル");
  expect(router.state.location.search).toEqual({ panel: "comments" });
  expect(await findField()).toHaveValue(`${second.body}の追記`);

  act(() => { router.history.push("/s/a.md"); });
  await answerDiscard("破棄");
  await waitFor(() => { expect(router.state.location.search).toEqual({}); });
});

// 修正中でもパネルが開いたままの移動では、破棄を確認せず、入力した内容を残す（正常系）
test("test_comment_panel_when_panel_kept", async () => {
  const { field, router, second } = await startEditSecond();
  await userEvent.type(field, "の追記");

  act(() => { router.history.push("/s/b.md?panel=comments"); });

  await waitFor(() => { expect(router.state.location.pathname).toBe("/s/b.md"); });
  await nextTask();
  expect(screen.queryByRole("dialog", { name: DISCARD_TITLE })).not.toBeInTheDocument();
  expect(await findField()).toHaveValue(`${second.body}の追記`);
});

// 破棄の確認を取り消した時点で元の要素が無い場合、修正欄にフォーカスを戻す（正常系）
test("test_comment_panel_when_origin_removed", async () => {
  const { field, router } = await startEditSecond();
  await userEvent.type(field, "の追記");
  const origin = document.createElement("button");
  document.body.append(origin);
  origin.focus();

  act(() => { router.history.push("/s/a.md"); });
  await screen.findByRole("dialog", { name: DISCARD_TITLE });
  origin.remove();
  await answerDiscard("キャンセル");

  await waitFor(() => expect(field).toHaveFocus());
});

// 修正中にパネルを閉じて再度開くと、修正欄を閉じた状態で一覧を出す（正常系）
test("test_comment_panel_when_closed", async () => {
  const { second } = await startEditSecond();
  const toggle = screen.getByText("パネルの開閉");

  fireEvent.click(toggle);
  await waitFor(() => { expect(document.querySelector("mdmark-comment-list")).toBeNull(); });
  fireEvent.click(toggle);

  const list = await drawnList();
  await waitFor(() => { expect(list.querySelector(`[data-comment-id="${second.id}"]`)?.textContent).toContain(second.body); },
  );
  expect(screen.queryByRole("textbox", { name: "コメント" })).toBeNull();
});
