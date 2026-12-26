import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { isMarkCovered, useCommentLocation } from "@/features/docs/doc-view/hooks/use-comment-location";
import { nextTask } from "@tests/helpers/dialog";
import { defined } from "@tests/helpers/defined";
import { docComment } from "@tests/helpers/fixtures";

const BOTTOM_PANEL_HEIGHT = "--mantine-bottom-panel-height";
const DOC_ID = "s@main:a.md";
/** マーカーの 1 行の高さ。1 行目は y が 0〜18、2 行目は 18〜36 */
const ROW_HEIGHT = 18;

const locating = docComment({ docId: DOC_ID });

const elementFromPoint = vi.fn<(x: number, y: number) => Element | null>();

beforeEach(() => {
  elementFromPoint.mockReset();
  // jsdom の document は elementFromPoint を持たない
  Object.defineProperty(document, "elementFromPoint", { value: elementFromPoint, configurable: true });
});

afterEach(() => {
  Reflect.deleteProperty(document, "elementFromPoint");
  document.documentElement.style.removeProperty(BOTTOM_PANEL_HEIGHT);
  document.body.replaceChildren();
});

/** 本文を描き、1 つ目のマーカーに `rows` 行の矩形を持たせる */
const drawBody = (html: string, rows = 1) => {
  const body = document.createElement("div");
  body.innerHTML = html;
  const panel = document.createElement("aside");
  document.body.append(body, panel);
  const mark = defined(body.querySelector<HTMLElement>(".mdmark-comment-mark") ?? undefined);
  const rects = Array.from({ length: rows }, (_, row) => new DOMRect(0, row * ROW_HEIGHT, 100, ROW_HEIGHT));
  mark.getClientRects = () => rects as unknown as DOMRectList;
  return { body, panel, mark };
};

const MARK = '<mark class="mdmark-comment-mark" tabindex="-1">結論</mark>';
const PARAGRAPH = `<p>${MARK}です</p>`;

/** 1 行目の上端の側は `top`、下端の側は `bottom` を、点の要素として返却する */
const hitRow = ({ top, bottom }: { top: Element; bottom: Element }) => {
  elementFromPoint.mockImplementation((_x, y) => (y < ROW_HEIGHT / 2 ? top : bottom));
};

/** `focusComment` でマーカーへフォーカスを移す `useMdmark` の `handle` の偽物 */
const fakeHandle = (mark: HTMLElement | null) => ({
  update: vi.fn(),
  destroy: vi.fn(),
  reloadComments: vi.fn(() => Promise.resolve()),
  focusComment: vi.fn(() => {
    if (mark === null) return;
    mark.dataset["focused"] = "";
    mark.focus();
  }),
});

type Options = Parameters<typeof useCommentLocation>[0];

const renderLocation = (body: HTMLElement, handle: ReturnType<typeof fakeHandle>, overrides: Partial<Options> = {}) => {
  const initialProps: Options = {
    ref: { current: body },
    ready: true,
    handle,
    docId: DOC_ID,
    locating,
    closing: false,
    panelOpen: true,
    onLocated: vi.fn(),
    onCovered: vi.fn(),
    ...overrides,
  };
  const view = renderHook((props: Options) => { useCommentLocation(props); }, { initialProps });
  return { initialProps, ...view };
};

const openBottomPanel = (height = "633px") => {
  document.documentElement.style.setProperty(BOTTOM_PANEL_HEIGHT, height);
};

test("test_use_comment_location", async () => {
  openBottomPanel();
  const { body, mark } = drawBody(PARAGRAPH);
  hitRow({ top: mark, bottom: mark });
  const handle = fakeHandle(mark);

  const { initialProps } = renderLocation(body, handle);

  await waitFor(() => { expect(initialProps.onLocated).toHaveBeenCalledTimes(1); });
  expect(handle.focusComment).toHaveBeenCalledTimes(1);
  expect(handle.focusComment).toHaveBeenCalledWith("c1");
  expect(handle.reloadComments.mock.invocationCallOrder[0]).toBeLessThan(
    defined(handle.focusComment.mock.invocationCallOrder[0]),
  );
  expect(initialProps.onCovered).not.toHaveBeenCalled();
});

test("test_use_comment_location_when_covered", async () => {
  openBottomPanel();
  const { body, panel, mark } = drawBody(PARAGRAPH);
  hitRow({ top: panel, bottom: panel });
  const handle = fakeHandle(mark);
  const focusedOnCovered: (Element | null)[] = [];
  const onCovered = vi.fn(() => { focusedOnCovered.push(document.activeElement); });

  const { initialProps, rerender } = renderLocation(body, handle, { onCovered });
  await waitFor(() => { expect(onCovered).toHaveBeenCalledTimes(1); });
  expect(focusedOnCovered).toEqual([document.body]);

  rerender({ ...initialProps, closing: true });
  await nextTask();
  expect(handle.focusComment).toHaveBeenCalledTimes(1);
  expect(initialProps.onLocated).not.toHaveBeenCalled();

  rerender({ ...initialProps, closing: true, panelOpen: false });
  await waitFor(() => { expect(initialProps.onLocated).toHaveBeenCalledTimes(1); });
  expect(handle.focusComment).toHaveBeenCalledTimes(2);
  expect(mark).toHaveFocus();
  expect(onCovered).toHaveBeenCalledTimes(1);
});

test("test_use_comment_location_when_wide", async () => {
  openBottomPanel("0rem");
  const { body, panel, mark } = drawBody(PARAGRAPH);
  hitRow({ top: panel, bottom: panel });

  const { initialProps } = renderLocation(body, fakeHandle(mark));

  await waitFor(() => { expect(initialProps.onLocated).toHaveBeenCalledTimes(1); });
  expect(initialProps.onCovered).not.toHaveBeenCalled();
});

test("test_use_comment_location_when_other_doc", async () => {
  const { body, mark } = drawBody(PARAGRAPH);
  const handle = fakeHandle(mark);

  const { initialProps, rerender } = renderLocation(body, handle, { docId: "s@main:b.md", panelOpen: false });
  await nextTask();
  expect(handle.focusComment).not.toHaveBeenCalled();

  rerender({ ...initialProps, docId: DOC_ID });
  await waitFor(() => { expect(handle.focusComment).toHaveBeenCalledTimes(1); });
});

test("test_use_comment_location_when_mark_missing", async () => {
  openBottomPanel();
  const { body, panel } = drawBody(PARAGRAPH);
  hitRow({ top: panel, bottom: panel });

  const { initialProps } = renderLocation(body, fakeHandle(null));

  await waitFor(() => { expect(initialProps.onLocated).toHaveBeenCalledTimes(1); });
  expect(initialProps.onCovered).not.toHaveBeenCalled();
});

test("test_is_mark_covered", () => {
  const { mark } = drawBody(PARAGRAPH);
  hitRow({ top: mark, bottom: mark });

  expect(isMarkCovered(mark)).toBe(false);
});

test("test_is_mark_covered_when_partly", () => {
  const { panel, mark } = drawBody(PARAGRAPH);
  hitRow({ top: mark, bottom: panel });

  expect(isMarkCovered(mark)).toBe(true);
});

test("test_is_mark_covered_when_one_row_visible", () => {
  const { panel, mark } = drawBody('<p><mark class="mdmark-comment-mark"><b>結論</b></mark>です</p>', 2);
  const inner = defined(mark.firstElementChild ?? undefined);
  elementFromPoint.mockImplementation((_x, y) => (y < ROW_HEIGHT ? inner : panel));

  expect(isMarkCovered(mark)).toBe(false);
});

test("test_is_mark_covered_when_next_line_overlaps", () => {
  const { body, mark } = drawBody(`<h2>${MARK}と、折り返した次の行</h2>`);
  hitRow({ top: mark, bottom: defined(body.querySelector("h2") ?? undefined) });

  expect(isMarkCovered(mark)).toBe(false);
});

test("test_is_mark_covered_when_inside_inline_block", () => {
  const { body, mark } = drawBody(`<h2><button style="display: inline-block">${MARK}</button></h2>`);
  hitRow({ top: mark, bottom: defined(body.querySelector("h2") ?? undefined) });

  expect(isMarkCovered(mark)).toBe(false);
});

test("test_is_mark_covered_when_sticky_header", () => {
  const { body, mark } = drawBody(
    `<table><thead><tr><th>項目</th></tr></thead><tbody><tr><td>${MARK}</td></tr></tbody></table>`,
  );
  const header = defined(body.querySelector("th") ?? undefined);
  hitRow({ top: header, bottom: header });

  expect(isMarkCovered(mark)).toBe(true);
});
