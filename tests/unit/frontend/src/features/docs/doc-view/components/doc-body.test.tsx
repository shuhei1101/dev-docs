import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { DocBody } from "@/features/docs/doc-view/components/doc-body";
import { docIdOf, useCommentStore } from "@/features/docs/shared/comments/comment-store";
import { documentResponse } from "@tests/helpers/fixtures";
import { failMdmarkLoad } from "@tests/helpers/mdmark-load";
import { renderInRouter } from "@tests/helpers/render";
import { defined } from "@tests/helpers/defined";

const mount = vi.hoisted(() => vi.fn());
const savedScroll = vi.hoisted(() => vi.fn<() => { scrollX: number; scrollY: number } | undefined>(() => undefined));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useElementScrollRestoration: savedScroll,
}));

vi.mock("https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@develop/dist/index.js", () => ({ mount }));
vi.mock("@/shared/adapters/mdmark", async (importOriginal) =>
  (await import("@tests/helpers/mdmark-elements")).spyMdmarkAdapter(importOriginal),
);

const handle = () => ({
  update: vi.fn(),
  destroy: vi.fn(),
  reloadComments: vi.fn(() => Promise.resolve()),
  focusComment: vi.fn(),
});

const comment = (docId: string, id: string) => ({
  id,
  docId,
  source: "s",
  ref: null,
  path: "a.md",
  docTitle: "A",
  headings: [],
  quote: "x",
  prefix: "",
  suffix: "",
  body: "本文",
  selected: true,
  createdAt: "2026-11-04T00:00:00.000Z",
});

beforeEach(() => {
  savedScroll.mockReset();
  savedScroll.mockReturnValue(undefined);
  mount.mockReset();
  mount.mockReturnValue(handle());
  useCommentStore.setState({ comments: [] });
});

test("test_doc_body", async () => {
  const document = documentResponse({
    markdown:
      "# A\n\n<!-- table: {\"kind\": \"data\", \"features\": {\"columns\": {}}} -->\n\n| 名前 | 備考 |\n| --- | --- |\n| x | y |\n\n<!-- /table -->\n",
    tableKeys: ["t1"],
    columns: { t1: ["備考"] },
  });

  renderInRouter(
    <DocBody document={document as never} onCommentSaved={vi.fn()} locating={null} onLocated={vi.fn()} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />,
  );

  await waitFor(() => expect(mount).toHaveBeenCalled());
  const options = mount.mock.calls[0]?.[0] as { markdown: string };
  expect(options.markdown).not.toContain("# A");
  expect(options.markdown).toContain('"columns":{"備考":{"hidden":true}}');
});

test("test_doc_body_when_internal_link", async () => {
  mount.mockImplementation(({ el }: { el: HTMLElement }) => {
    el.innerHTML = '<a href="./b.md">B</a>';
    return { update: vi.fn(), destroy: vi.fn() };
  });
  const { router } = renderInRouter(
    <DocBody document={documentResponse() as never} onCommentSaved={vi.fn()} locating={null} onLocated={vi.fn()} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />,
    "/s/a.md?rev=v1",
  );

  await act(async () => {
    await userEvent.click(await screen.findByRole("link", { name: "B" }));
  });

  await waitFor(() => expect(router.state.location.pathname).toBe("/s/b.md"));
  expect(router.state.location.search).toMatchObject({ rev: "v1" });
});

test("test_doc_body_when_body_path", async () => {
  mount.mockImplementation(({ el }: { el: HTMLElement }) => {
    el.innerHTML = '<a href="./b.md">B</a>';
    return { update: vi.fn(), destroy: vi.fn() };
  });
  const document = documentResponse({ path: "notes/files/a", bodyPath: "notes/a.md" });
  const { router } = renderInRouter(
    <DocBody document={document as never} onCommentSaved={vi.fn()} locating={null} onLocated={vi.fn()} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />,
    "/s/notes/files/a?rev=v1",
  );

  await act(async () => {
    await userEvent.click(await screen.findByRole("link", { name: "B" }));
  });

  await waitFor(() => expect(router.state.location.pathname).toBe("/s/notes/b.md"));
  expect(router.state.location.search).toMatchObject({ rev: "v1" });
});

test("test_doc_body_when_foreign_link", async () => {
  mount.mockImplementation(({ el }: { el: HTMLElement }) => {
    el.innerHTML = '<a href="/plain/docs/p1.yaml">P</a>';
    return { update: vi.fn(), destroy: vi.fn() };
  });
  const { router } = renderInRouter(
    <DocBody document={documentResponse() as never} onCommentSaved={vi.fn()} locating={null} onLocated={vi.fn()} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />,
    "/s/a.md?rev=v1&base=v0",
  );

  await act(async () => {
    await userEvent.click(await screen.findByRole("link", { name: "P" }));
  });

  await waitFor(() => expect(router.state.location.pathname).toBe("/plain/docs/p1.yaml"));
  expect(router.state.location.search).toEqual({});
});

test("test_doc_body_when_api_link", async () => {
  mount.mockImplementation(({ el }: { el: HTMLElement }) => {
    el.innerHTML = '<a href="/_api/sources/s/files/a.png">画像</a>';
    return { update: vi.fn(), destroy: vi.fn() };
  });
  const { router } = renderInRouter(
    <DocBody document={documentResponse() as never} onCommentSaved={vi.fn()} locating={null} onLocated={vi.fn()} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />,
    "/s/a.md?rev=v1",
  );

  await act(async () => {
    await userEvent.click(await screen.findByRole("link", { name: "画像" }));
  });

  expect(router.state.location.pathname).toBe("/s/a.md");
});

test("test_doc_body_when_link_hash", async () => {
  mount.mockImplementation(({ el }: { el: HTMLElement }) => {
    el.innerHTML = '<a href="./c.yaml#items%5B%E6%89%8B%E9%A0%86%5D">C</a>';
    return { update: vi.fn(), destroy: vi.fn() };
  });
  const { router } = renderInRouter(
    <DocBody document={documentResponse() as never} onCommentSaved={vi.fn()} locating={null} onLocated={vi.fn()} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />,
    "/s/a.md?rev=v1",
  );

  await act(async () => {
    await userEvent.click(await screen.findByRole("link", { name: "C" }));
  });

  await waitFor(() => {
    expect(router.state.location.pathname).toBe("/s/c.yaml");
  });
  expect(router.state.location.search).toMatchObject({ rev: "v1" });
  expect(router.state.location.hash).toBe("items[手順]");
});

test("test_doc_body_when_link_hash_malformed", async () => {
  mount.mockImplementation(({ el }: { el: HTMLElement }) => {
    el.innerHTML = '<a href="./c.yaml#100%">C</a>';
    return { update: vi.fn(), destroy: vi.fn() };
  });
  const { router } = renderInRouter(
    <DocBody document={documentResponse() as never} onCommentSaved={vi.fn()} locating={null} onLocated={vi.fn()} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />,
    "/s/a.md",
  );

  await act(async () => {
    await userEvent.click(await screen.findByRole("link", { name: "C" }));
  });

  await waitFor(() => {
    expect(router.state.location.pathname).toBe("/s/c.yaml");
  });
  expect(router.state.location.hash).toBe("100%");
});

test("test_doc_body_when_base", async () => {
  const document = documentResponse({ tableKeys: ["t1"], columns: { t1: ["備考"] } });
  const baseMarkdown = {
    markdown:
      "# A\n\n<!-- table: {\"kind\": \"data\", \"features\": {\"columns\": {}}} -->\n\n| 名前 | 備考 |\n| --- | --- |\n| x | z |\n\n<!-- /table -->\n",
    tableKeys: ["t1"],
    linkRef: "c1",
  };

  renderInRouter(
    <DocBody document={document as never} baseMarkdown={baseMarkdown} onCommentSaved={vi.fn()} locating={null} onLocated={vi.fn()} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />,
  );

  await waitFor(() => expect(mount).toHaveBeenCalled());
  const options = mount.mock.calls[0]?.[0] as { baseMarkdown: string };
  expect(options.baseMarkdown).not.toContain("# A");
  expect(options.baseMarkdown).toContain('"columns":{"備考":{"hidden":true}}');
});

// 比較元の URL のリビジョンを比較先に合わせる（正常系）
test("test_doc_body_when_base_link_ref", async () => {
  // 準備
  const document = documentResponse({
    markdown: "![図](/_api/sources/s/files/a.png?ref=c2)",
    linkRef: "c2",
  });
  const baseMarkdown = {
    markdown: "![図](/_api/sources/s/files/a.png?ref=c1)",
    tableKeys: [],
    linkRef: "c1",
  };

  // 実行
  renderInRouter(
    <DocBody document={document as never} baseMarkdown={baseMarkdown} onCommentSaved={vi.fn()} locating={null} onLocated={vi.fn()} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />,
  );

  // 検証
  await waitFor(() => {
    expect(mount).toHaveBeenCalled();
  });
  const options = mount.mock.calls[0]?.[0] as { markdown: string; baseMarkdown: string };
  expect(options.markdown).toBe("![図](/_api/sources/s/files/a.png?ref=c2)");
  expect(options.baseMarkdown).toBe(options.markdown);
});

test("test_doc_body_when_comments_changed", async () => {
  const document = documentResponse();
  const docId = docIdOf(document as never);
  useCommentStore.setState({ comments: [comment(docId, "c1"), comment(docId, "c2")] });
  const current = handle();
  mount.mockReturnValue(current);

  renderInRouter(
    <DocBody document={document as never} onCommentSaved={vi.fn()} locating={null} onLocated={vi.fn()} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />,
  );
  await waitFor(() => expect(mount).toHaveBeenCalled());
  current.reloadComments.mockClear();
  act(() => useCommentStore.getState().remove("c1"));

  await waitFor(() => expect(current.reloadComments).toHaveBeenCalledTimes(1));
});

test("test_doc_body_when_locating", async () => {
  const document = documentResponse();
  const docId = docIdOf(document as never);
  const current = handle();
  mount.mockReturnValue(current);
  const onLocated = vi.fn();

  renderInRouter(
    <DocBody document={document as never} onCommentSaved={vi.fn()} locating={comment(docId, "c1")} onLocated={onLocated} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />,
  );

  await waitFor(() => expect(current.focusComment).toHaveBeenCalledWith("c1"));
  expect(current.reloadComments.mock.invocationCallOrder[0]).toBeLessThan(
    defined(current.focusComment.mock.invocationCallOrder[0]),
  );
  expect(current.focusComment).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(onLocated).toHaveBeenCalledTimes(1));
});

test("test_doc_body_when_scroll_restored", async () => {
  savedScroll.mockReturnValue({ scrollX: 0, scrollY: 400 });
  // jsdom は配置を計算せず `scrollTop` の書き込みを捨てるので、書き込んだ値を保つ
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
  try {
    renderInRouter(
      <div data-scroll-restoration-id="doc-body" data-testid="area">
        <DocBody document={documentResponse() as never} onCommentSaved={vi.fn()} locating={null} onLocated={vi.fn()} closing={false} commentPanelOpen={false} onCovered={vi.fn()} />
      </div>,
    );

    await waitFor(() => expect(mount).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId("area").scrollTop).toBe(400));
  } finally {
    if (descriptor) Object.defineProperty(Element.prototype, "scrollTop", descriptor);
  }
});

test("test_doc_body_when_load_failed", async () => {
  const { message, allow } = failMdmarkLoad();
  const Switcher = () => {
    const [path, setPath] = useState("a.md");
    return (
      <>
        <button type="button" onClick={() => { setPath("b.md"); }}>
          次の文書
        </button>
        <DocBody
          document={documentResponse({ path }) as never}
          onCommentSaved={vi.fn()}
          locating={null}
          onLocated={vi.fn()}
          closing={false}
          commentPanelOpen={false}
          onCovered={vi.fn()}
        />
      </>
    );
  };
  renderInRouter(<Switcher />);

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("本文を表示できませんでした");
  expect(alert).toHaveTextContent(`原因: ${message}`);
  expect(mount).not.toHaveBeenCalled();

  allow();
  await userEvent.click(screen.getByRole("button", { name: "次の文書" }));

  await waitFor(() => {
    expect(screen.queryByRole("alert")).toBeNull();
  });
  expect(mount).toHaveBeenCalledTimes(1);
});
