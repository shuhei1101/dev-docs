import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
} from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { useBodyPosition } from "@/features/docs/doc-view/hooks/use-body-position";

type Anchors = Record<string, Record<string, string>>;

const savedScroll = vi.hoisted(() =>
  vi.fn<() => { scrollX: number; scrollY: number } | undefined>(() => undefined),
);

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useElementScrollRestoration: savedScroll,
}));

const onHashChange = vi.fn();
const scrollTopDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");

beforeEach(() => {
  savedScroll.mockReset();
  savedScroll.mockReturnValue(undefined);
  onHashChange.mockReset();
  window.addEventListener("hashchange", onHashChange);
});

afterEach(() => {
  window.removeEventListener("hashchange", onHashChange);
  if (scrollTopDescriptor) Object.defineProperty(Element.prototype, "scrollTop", scrollTopDescriptor);
});

/** jsdom は配置を計算せず `scrollTop` の書き込みを捨てるので、要素ごとに書き込んだ値を保つ（書き込む前は `initial`） */
const keepScrollTop = (initial = 0) => {
  const positions = new WeakMap<Element, number>();
  Object.defineProperty(Element.prototype, "scrollTop", {
    get() {
      return positions.get(this as Element) ?? initial;
    },
    set(value: number) {
      positions.set(this as Element, value);
    },
    configurable: true,
  });
};

/** 文書のパスごとの `itemAnchors` でフックを呼ぶ部品 */
const Probe = ({ anchors }: { anchors: Anchors }) => {
  const ref = useRef<HTMLDivElement>(null);
  const { _splat: path = "" } = useParams({ strict: false });
  useBodyPosition({ ref, ready: true, docId: `s@main:${path}`, itemAnchors: anchors[path] ?? {} });
  return <div ref={ref}>{path}</div>;
};

/** 本文の領域とフックを、メモリの履歴のルーターに配置し、最初の位置が確定するまで待つ */
const renderPosition = async ({
  path,
  anchors = {},
  loader,
}: {
  path: string;
  anchors?: Anchors;
  loader?: (path: string) => Promise<void>;
}) => {
  const rootRoute = createRootRoute({
    component: () => (
      <div data-scroll-restoration-id="doc-body" data-testid="area">
        <Outlet />
      </div>
    ),
  });
  const docRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/$source/$",
    loader: ({ params }) => loader?.((params as { _splat: string })._splat),
    component: () => <Probe anchors={anchors} />,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([docRoute]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const length = router.history.length;
  render(<RouterProvider router={router as never} />);
  const area = await screen.findByTestId("area");
  await waitFor(() => { expect(router.state.resolvedLocation).toBeDefined(); });
  /** 配信元 `s` の文書の `#` 以降へ移る */
  const go = (splat: string, hash: string) =>
    router.navigate({ to: "/$source/$", params: { source: "s", _splat: splat }, hash });
  return { router, area, length, go };
};

// 保存したスクロール位置がある場合、ハッシュの見出しへ移動せずに、その位置へ戻す（正常系）
test("test_use_body_position_when_saved", async () => {
  keepScrollTop(900);
  savedScroll.mockReturnValue({ scrollX: 0, scrollY: 400 });

  const { area } = await renderPosition({ path: "/s/c.yaml#手順" });

  await waitFor(() => { expect(area.scrollTop).toBe(400); });
  expect(onHashChange).not.toHaveBeenCalled();
});

// ハッシュが項目の ID の場合、履歴を増やさずに見出しの ID へ置き換え、ハッシュの変更を 1 回通知する（正常系）
test("test_use_body_position_when_item_id", async () => {
  keepScrollTop();

  const { router, length } = await renderPosition({
    path: "/s/c.yaml#step-01",
    anchors: { "c.yaml": { "step-01": "手順" } },
  });

  await waitFor(() => { expect(onHashChange).toHaveBeenCalledTimes(1); });
  expect(router.state.location.hash).toBe("手順");
  expect(router.history.length).toBe(length);
});

// 置き換えた見出しの ID がほかの項目の ID と同じ場合も、置き換えを 1 回で終える（正常系）
test("test_use_body_position_when_anchor_is_other_id", async () => {
  keepScrollTop();

  const { router } = await renderPosition({
    path: "/s/c.yaml#a",
    anchors: { "c.yaml": { a: "b", b: "c" } },
  });

  await waitFor(() => { expect(onHashChange).toHaveBeenCalledTimes(1); });
  expect(router.state.location.hash).toBe("b");
});

// ハッシュが見出しの ID の場合、置き換えずに、ハッシュの変更を 1 回通知する（正常系）
test("test_use_body_position_when_heading_id", async () => {
  keepScrollTop();

  const { router } = await renderPosition({ path: "/s/a.md#手順" });

  await waitFor(() => { expect(onHashChange).toHaveBeenCalledTimes(1); });
  expect(router.state.location.hash).toBe("手順");
});

// 同じ文書の項目へ移動した場合、ハッシュを見出しの ID に置き換え、スクロール位置を先頭に戻さない（正常系）
test("test_use_body_position_when_same_document", async () => {
  keepScrollTop();
  const { router, area, go } = await renderPosition({
    path: "/s/c.yaml",
    anchors: { "c.yaml": { "step-01": "手順" } },
  });
  area.scrollTop = 300;

  await act(() => go("c.yaml", "step-01"));

  await waitFor(() => { expect(onHashChange).toHaveBeenCalledTimes(1); });
  expect(router.state.location.hash).toBe("手順");
  expect(area.scrollTop).toBe(300);
});

// 対応する項目が無いハッシュで別の文書へ移動した場合、本文の先頭を表示する（正常系）
test("test_use_body_position_when_unknown_hash", async () => {
  keepScrollTop();
  const { area, go } = await renderPosition({ path: "/s/c.yaml" });
  area.scrollTop = 300;

  await act(() => go("d.yaml", "none"));

  await screen.findByText("d.yaml");
  await waitFor(() => { expect(area.scrollTop).toBe(0); });
});

// 移動先の文書の読み込み中は位置とハッシュを変えず、読み込み後に移動先の対応でハッシュを置き換える（正常系）
test("test_use_body_position_when_loading", async () => {
  keepScrollTop();
  let finish = () => {};
  const loading = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const { router, area, go } = await renderPosition({
    path: "/s/a.md",
    // 前の文書にも同じ `id` の項目を配置し、前の文書の対応で置き換えないことを確認する
    anchors: { "a.md": { "step-01": "前の手順" }, "c.yaml": { "step-01": "手順" } },
    loader: (path) => (path === "c.yaml" ? loading : Promise.resolve()),
  });
  area.scrollTop = 300;

  act(() => {
    void go("c.yaml", "step-01");
  });
  await waitFor(() => { expect(router.state.location.pathname).toBe("/s/c.yaml"); });

  expect(screen.getByText("a.md")).toBeInTheDocument();
  expect(router.state.location.hash).toBe("step-01");
  expect(area.scrollTop).toBe(300);

  await act(async () => {
    finish();
    await loading;
  });

  await waitFor(() => { expect(router.state.location.hash).toBe("手順"); });
});
