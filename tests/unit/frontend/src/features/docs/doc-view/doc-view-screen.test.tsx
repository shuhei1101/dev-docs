import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { docIdOf, useCommentStore } from "@/features/docs/shared/comments/comment-store";
import { usePreferencesStore } from "@/shared/stores/preferences";
import { usePendingEditsStore } from "@/shared/stores/pending-edits-store";
import screenClasses from "@/features/docs/doc-view/doc-view-screen.module.css";
import { docEdit, documentResponse, group, page, refsResponse, settingsSource, settingsView } from "@tests/helpers/fixtures";
import { server } from "@tests/helpers/msw-server";
import { nextTask, waitForClosed } from "@tests/helpers/dialog";
import { commentListElement, installFakeMdmarkElements } from "@tests/helpers/mdmark-elements";
import { failMdmarkLoad } from "@tests/helpers/mdmark-load";
import { renderApp } from "@tests/helpers/render-app";
import { defined } from "@tests/helpers/defined";

const mount = vi.hoisted(() => vi.fn());

vi.mock("https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@develop/dist/index.js", () => ({ mount }));
vi.mock("@/shared/adapters/mdmark", async (importOriginal) =>
  (await import("@tests/helpers/mdmark-elements")).spyMdmarkAdapter(importOriginal),
);

const useHandlers = (document: Record<string, unknown>) =>
  server.use(
    http.get("/_api/sources/:source/docs/*", () => HttpResponse.json(document)),
    http.get("/_api/sources/:source/docs", () => HttpResponse.json(document)),
    http.get("/_api/sources/:source/refs", () => HttpResponse.json(refsResponse())),
    http.get("/_api/settings/sources", () =>
      HttpResponse.json(settingsView([settingsSource("s")])),
    ),
  );

beforeEach(() => {
  usePreferencesStore.setState({ sidebarOpen: true, sidebarWidth: 240, colorScheme: "auto" });
  mount.mockReset();
  mount.mockReturnValue({ update: vi.fn(), destroy: vi.fn() });
});

test("test_doc_view_screen", async () => {
  useHandlers(documentResponse());

  renderApp("/s/a.md");

  expect(await screen.findByRole("heading", { level: 1, name: "A" })).toBeInTheDocument();
  expect(screen.getByRole("navigation", { name: "パンくず" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "A" })).toHaveAttribute("aria-current", "page");
  await waitFor(() => expect(document.title).toBe("A | s | dev-docs"));
  await waitFor(() => expect(mount).toHaveBeenCalled());
  expect((mount.mock.calls[0]?.[0] as { markdown: string }).markdown).not.toContain("# A");
});

test("test_doc_view_screen_when_empty_tab", async () => {
  useHandlers(documentResponse());
  const { router } = renderApp("/s/a.md");
  await screen.findByRole("heading", { level: 1, name: "A" });

  await userEvent.click(screen.getByText("規約"));

  expect(await screen.findByText("規約の文書はありません")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/s/a.md");
});

test("test_doc_view_screen_when_unlisted", async () => {
  useHandlers(
    documentResponse({
      path: "memo/m1",
      name: "メモ 1",
      kindTitle: "メモ",
      tabs: [
        // 開いている文書を配下に持たない group は閉じるため、サイドバーの文書は group に入れない
        { title: "設計書", active: false, items: [page("A", "a.md")] },
        { title: "規約", active: false, items: [page("R", "r.md")] },
      ],
    }),
  );

  renderApp("/s/memo/m1");

  expect(await screen.findByRole("heading", { level: 1, name: "メモ 1" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "設計書" })).not.toHaveAttribute("aria-current");
  expect(screen.getByRole("link", { name: "規約" })).not.toHaveAttribute("aria-current");
  expect(screen.getByRole("link", { name: "A" })).toBeInTheDocument();
  await waitFor(() => expect(document.title).toBe("メモ 1 | s | dev-docs"));
});

test("test_doc_view_screen_when_conversion_error", async () => {
  useHandlers(
    documentResponse({
      markdown: null,
      conversionError: { reason: "timeout", kind: "rules", script: "scripts/convert.py", detail: "x" },
      tabs: [{ title: "設計書", active: true, items: [group("設計", [page("A", "a.md")])] }],
    }),
  );

  renderApp("/s/a.md");

  expect(await screen.findByText("本文を変換できませんでした")).toBeInTheDocument();
  expect(mount).not.toHaveBeenCalled();
});

test("test_doc_view_screen_when_sidebar_closed", async () => {
  useHandlers(documentResponse());
  renderApp("/s/a.md");
  await screen.findByRole("heading", { level: 1, name: "A" });
  const sidebarWidth = () => document.getElementById("doc-sidebar")?.style.getPropertyValue("--doc-sidebar-width");
  const width = sidebarWidth();
  expect(width).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "サイドバーを閉じる" }));

  expect(screen.queryByRole("navigation", { name: "文書の一覧" })).not.toBeInTheDocument();
  expect(screen.queryByRole("separator", { name: "サイドバーの幅" })).not.toBeInTheDocument();
  expect(usePreferencesStore.getState().sidebarOpen).toBe(false);

  await userEvent.click(screen.getByRole("button", { name: "サイドバーを開く" }));

  expect(screen.getByRole("navigation", { name: "文書の一覧" })).toBeInTheDocument();
  expect(sidebarWidth()).toBe(width);
});

test("test_doc_view_screen_when_edit_fields", async () => {
  useHandlers(documentResponse({ path: "notes/n1", edit: docEdit() }));

  renderApp("/s/notes/n1?edit=fields");

  expect(await screen.findByRole("radio", { name: "表示した場所で修正" })).toBeChecked();
  expect(screen.getByRole("button", { name: "概要 を編集" })).toBeInTheDocument();
});

test("test_doc_view_screen_when_not_editable", async () => {
  useHandlers(documentResponse({ edit: null }));

  renderApp("/s/a.md?edit=file");

  expect(await screen.findByRole("heading", { level: 1, name: "A" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "編集" })).not.toBeInTheDocument();
  await waitFor(() => expect(mount).toHaveBeenCalled());
});

test("test_doc_view_screen_when_pending_panel", async () => {
  useHandlers(documentResponse({ path: "notes/n1", edit: docEdit() }));
  usePendingEditsStore.setState({
    bySource: {
      s: [
        {
          key: "body:n1:@file",
          kind: "body",
          op: "update",
          docId: "n1",
          docKind: "note",
          expectedVersion: "v-n1",
          docPath: "notes/n1.yaml",
          values: { "@file": "title: n2\n" },
          before: { "@file": "title: n1\n" },
          label: "ファイル全体（notes/n1.yaml）",
        },
      ],
    },
    baseCommitBySource: { s: "ccc3333" },
  });
  const { router } = renderApp("/s/notes/n1");
  await screen.findByRole("heading", { level: 1 });

  await userEvent.click(screen.getByRole("button", { name: /^レビュー中/ }));

  expect(router.state.location.pathname).toBe("/s/notes/n1");
  await userEvent.click(await screen.findByText("ファイル全体（notes/n1.yaml）"));
  await waitFor(() => expect(router.state.location.search).toMatchObject({ edit: "file" }));
  expect(router.state.location.pathname).toBe("/s/notes/n1.yaml");
});

test("test_doc_view_screen_when_layout", async () => {
  useHandlers(documentResponse());

  renderApp("/s/a.md");

  const heading = await screen.findByRole("heading", { level: 1, name: "A" });
  const scroll = document.getElementById("doc-scroll");
  expect(scroll).not.toBeNull();
  expect(scroll).toContainElement(heading);
  expect(scroll).toHaveClass(defined(screenClasses["scroll"]));
  expect(scroll?.closest(`.${screenClasses["screen"]}`)).not.toBeNull();
  expect(document.getElementById("doc-sidebar")?.className ?? "").not.toMatch(/\bsticky\b/);
});

const fireBeforeUnload = () => {
  const event = new Event("beforeunload", { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
};

const pendingEdit = {
  key: "body:n1:@file",
  kind: "body",
  op: "update",
  docId: "n1",
  docKind: "note",
  expectedVersion: "v-n1",
  docPath: "notes/n1.yaml",
  values: { "@file": "title: n2\n" },
  before: { "@file": "title: n1\n" },
  label: "ファイル全体（notes/n1.yaml）",
} as const;

test("test_doc_view_screen_when_comment_panel_in_url", async () => {
  useHandlers(documentResponse());
  const { router } = renderApp("/s/a.md");
  await screen.findByRole("heading", { level: 1, name: "A" });
  const length = window.history.length;

  await userEvent.click(screen.getByRole("button", { name: /^コメント \d+ 件$/ }));

  await waitFor(() => expect(router.state.location.search).toMatchObject({ panel: "comments" }));
  expect(await screen.findByRole("dialog", { name: /コメント/ })).toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: /^レビュー中/ }));

  await waitFor(() => expect(router.state.location.search).toMatchObject({ panel: "edits" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /コメント/ })).not.toBeInTheDocument());
  expect(window.history.length).toBe(length);
});

test("test_doc_view_screen_when_leave_guard", async () => {
  useHandlers(documentResponse());
  usePendingEditsStore.setState({ bySource: { s: [] }, baseCommitBySource: {} });
  renderApp("/s/a.md");
  await screen.findByRole("heading", { level: 1, name: "A" });

  expect(fireBeforeUnload().defaultPrevented).toBe(false);
  act(() => usePendingEditsStore.setState({ bySource: { s: [pendingEdit as never] }, baseCommitBySource: { s: "ccc3333" } }));

  expect(fireBeforeUnload().defaultPrevented).toBe(true);
});

// 印刷の間のみ、ダークの画面をライトの配色にする（正常系）
test("test_doc_view_screen_when_print", async () => {
  // 準備
  usePreferencesStore.setState({ colorScheme: "dark" });
  useHandlers(documentResponse());
  renderApp("/s/a.md");
  await screen.findByRole("heading", { level: 1, name: "A" });
  const scheme = () => document.documentElement.getAttribute("data-mantine-color-scheme");
  expect(scheme()).toBe("dark");
  // 実行・検証
  window.dispatchEvent(new Event("beforeprint"));
  expect(scheme()).toBe("light");
  window.dispatchEvent(new Event("afterprint"));
  expect(scheme()).toBe("dark");
});

/** jsdom が計算しない本文の領域の位置を、要素ごとに書き込んだ値で保つ。テストの終わりに元へ戻す */
const keepScrollPositions = () => {
  // jsdom は配置を計算せず `scrollTop` の書き込みを捨てるので、要素ごとに書き込んだ値を保つ
  const positions = new WeakMap<Element, number>();
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
  Object.defineProperty(Element.prototype, "scrollTop", {
    get() {
      return positions.get(this as Element) ?? 0;
    },
    set(value: number) {
      positions.set(this as Element, value);
    },
    configurable: true,
  });
  // jsdom の要素は `scrollTo` を持たないので、`top` を書き込む偽物を配置する
  Object.defineProperty(Element.prototype, "scrollTo", {
    value(this: Element, options?: ScrollToOptions | number, top?: number) {
      const next = typeof options === "object" ? options.top : top;
      if (next !== undefined) positions.set(this, next);
    },
    configurable: true,
  });
  onTestFinished(() => {
    Reflect.deleteProperty(Element.prototype, "scrollTo");
    if (descriptor) Object.defineProperty(Element.prototype, "scrollTop", descriptor);
  });
};

test("test_doc_view_screen_when_scroll_restored", async () => {
  keepScrollPositions();
  useHandlers(documentResponse());
  const { router } = renderApp("/s/a.md");
  await screen.findByRole("heading", { level: 1, name: "A" });
  const body = () => document.querySelector('[data-scroll-restoration-id="doc-body"]');
  expect(body()).not.toBeNull();

  const first = body() as Element;
  first.scrollTop = 400;
  first.dispatchEvent(new Event("scroll", { bubbles: true }));
  await act(() => router.navigate({ to: "/$source/$", params: { source: "s", _splat: "b.md" } }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/s/b.md"));
  expect((body() as Element).scrollTop).toBe(0);

  act(() => router.history.back());

  await waitFor(() => expect(router.state.location.pathname).toBe("/s/a.md"));
  await waitFor(() => expect((body() as Element).scrollTop).toBe(400));
});

test("test_doc_view_screen_when_item_link_opened", async () => {
  mount.mockImplementation(({ el, docId }: { el: HTMLElement; docId: string }) => {
    el.innerHTML = docId.endsWith(":a.md") ? '<a href="./c.yaml#step-01">C へ</a>' : "<h2 id=\"手順\">手順</h2>";
    return { update: vi.fn(), destroy: vi.fn() };
  });
  useHandlers(documentResponse());
  server.use(
    http.get("/_api/sources/:source/docs/c.yaml", async () => {
      await delay(100);
      return HttpResponse.json(
        documentResponse({ path: "c.yaml", name: "C", markdown: "## 手順\n", itemAnchors: { "step-01": "手順" } }),
      );
    }),
  );
  const { router } = renderApp("/s/a.md");
  const link = await screen.findByRole("link", { name: "C へ" });
  const length = router.history.length;

  await userEvent.click(link);

  await screen.findByRole("heading", { level: 2, name: "手順" });
  await waitFor(() => {
    expect(router.state.location.hash).toBe("手順");
  });
  expect(router.state.location.pathname).toBe("/s/c.yaml");
  expect(router.history.length).toBe(length + 1);
});

test("test_doc_view_screen_when_load_failed", async () => {
  const LIST_FAILED = "コメントの一覧を表示できませんでした";
  const conversionError = { reason: "timeout", kind: "rules", script: "scripts/convert.py", detail: "x" };
  const failures = () =>
    screen.queryAllByRole("alert").filter((item) => item.textContent.includes("を表示できませんでした"));
  failMdmarkLoad();
  useHandlers(documentResponse());
  const view = renderApp("/s/a.md?panel=comments");

  expect(await screen.findByRole("note")).toHaveTextContent(LIST_FAILED);
  expect(failures()).toHaveLength(1);
  expect(failures()[0]).toHaveTextContent("本文を表示できませんでした");

  await userEvent.click(screen.getByText("規約"));

  await waitFor(() => {
    expect(failures()[0]).toHaveTextContent(LIST_FAILED);
  });
  expect(failures()).toHaveLength(1);
  view.unmount();

  useHandlers(documentResponse({ markdown: null, conversionError }));
  renderApp("/s/a.md?panel=comments");

  expect(await screen.findByText("本文を変換できませんでした")).toBeInTheDocument();
  await waitFor(() => {
    expect(failures()).toHaveLength(1);
  });
  expect(failures()[0]).toHaveTextContent(LIST_FAILED);
});

/** コメントのパネルが本文の全体に重なる画面にする（画面の幅は、`matchMedia` の偽物の既定で狭い幅になる）。テストの終わりに元へ戻す */
const coverBodyWithPanel = () => {
  // jsdom は配置を計算しないため、パネルの高さとマーカーの行の矩形を決める
  const height = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 281));
  const rows = vi
    .spyOn(Element.prototype, "getClientRects")
    .mockReturnValue([new DOMRect(0, 0, 100, 18)] as unknown as DOMRectList);
  Object.defineProperty(document, "elementFromPoint", {
    value: () => document.querySelector("mdmark-comment-list"),
    configurable: true,
  });
  onTestFinished(() => {
    height.mockRestore();
    rows.mockRestore();
    Reflect.deleteProperty(document, "elementFromPoint");
  });
};

/** 本文に付けた 1 件のコメントを持つ `documentResponse()` の文書を、コメントのパネルを開いて表示する */
const openCommentedDoc = async () => {
  installFakeMdmarkElements();
  coverBodyWithPanel();
  const focusComment = vi.fn(() => {
    const mark = document.querySelector<HTMLElement>(".mdmark-comment-mark");
    if (mark === null) return;
    mark.dataset["focused"] = "";
    mark.focus();
  });
  mount.mockImplementation(({ el, docId }: { el: HTMLElement; docId: string }) => {
    if (!docId.startsWith("comment:")) el.innerHTML = '<p><mark class="mdmark-comment-mark" tabindex="-1">本文</mark></p>';
    return { update: vi.fn(), destroy: vi.fn(), reloadComments: vi.fn(() => Promise.resolve()), focusComment };
  });
  const doc = documentResponse();
  useCommentStore.setState({ comments: [] });
  const comment = useCommentStore.getState().add({
    docId: docIdOf(doc),
    source: doc.source,
    ref: doc.ref,
    path: doc.path,
    docTitle: "A",
    headings: [],
    quote: "本文",
    prefix: "",
    suffix: "",
    body: "修正してください",
  });
  const { router } = renderApp("/s/a.md?panel=comments");
  await waitFor(() => { expect(document.querySelector(".mdmark-comment-mark")).not.toBeNull(); });
  await waitFor(() => { expect(commentListElement().countOf("comments")).toBeGreaterThan(0); });
  const emit = (type: string) => {
    act(() => { commentListElement().emit(type, { id: comment.id }); });
  };
  return { router, focusComment, emit };
};

test("test_doc_view_screen_when_comment_covered", async () => {
  keepScrollPositions();
  useHandlers(documentResponse());
  const { router, focusComment, emit } = await openCommentedDoc();
  const scroll = defined(document.getElementById("doc-scroll") ?? undefined);
  scroll.scrollTop = 400;
  const length = window.history.length;

  emit("mdmark-comment-locate");

  await waitFor(() => { expect(router.state.location.search).not.toHaveProperty("panel"); });
  await waitFor(() => { expect(focusComment).toHaveBeenCalledTimes(2); });
  expect(scroll.scrollTop).toBe(400);
  expect(window.history.length).toBe(length);
});

test("test_doc_view_screen_when_comment_covered_stay", async () => {
  const DISCARD_TITLE = "修正した内容を破棄しますか?";
  useHandlers(documentResponse());
  const { router, focusComment, emit } = await openCommentedDoc();
  emit("mdmark-comment-edit-request");
  const field = await screen.findByRole("textbox", { name: "コメント" });
  await userEvent.type(field, "x");

  emit("mdmark-comment-locate");
  await screen.findByRole("dialog", { name: DISCARD_TITLE });
  await userEvent.click(within(screen.getByRole("dialog", { name: DISCARD_TITLE })).getByRole("button", { name: "キャンセル" }));
  await waitForClosed(DISCARD_TITLE);

  expect(router.state.location.search).toMatchObject({ panel: "comments" });
  expect(field).toHaveValue("修正してくださいx");
  expect(focusComment).toHaveBeenCalledTimes(1);

  await userEvent.type(field, "{Backspace}");
  await userEvent.click(within(screen.getByRole("dialog", { name: /コメント/ })).getByRole("button", { name: "閉じる" }));
  await waitFor(() => { expect(router.state.location.search).not.toHaveProperty("panel"); });
  await nextTask();

  expect(focusComment).toHaveBeenCalledTimes(1);
});
