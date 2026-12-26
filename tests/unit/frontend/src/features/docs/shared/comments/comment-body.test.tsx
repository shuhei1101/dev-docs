import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { CommentBody, openLinksInNewTab } from "@/features/docs/shared/comments/comment-body";
import type { DocComment } from "@/features/docs/shared/comments/comment-store";
import { requestMdmark } from "@/shared/stores/mdmark-load-store";
import { logger } from "@/shared/lib/logger";
import { defined } from "@tests/helpers/defined";
import { nextTask } from "@tests/helpers/dialog";
import { docComment } from "@tests/helpers/fixtures";
import { failMdmarkLoad } from "@tests/helpers/mdmark-load";

const mount = vi.hoisted(() => vi.fn());

vi.mock("https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@develop/dist/index.js", () => ({ mount }));
vi.mock("@/shared/adapters/mdmark", async (importOriginal) =>
  (await import("@tests/helpers/mdmark-elements")).spyMdmarkAdapter(importOriginal),
);

type Notify = (entries: { isIntersecting: boolean }[]) => void;

let observers: Notify[] = [];

/** 作られた全ての `IntersectionObserver` に、表示領域への出入りを通知する */
const notify = (isIntersecting: boolean) => {
  act(() => {
    for (const observer of observers) observer([{ isIntersecting }]);
  });
};

/** 描いた文字を `mdmark:` の後ろに置く `mount` の偽物 */
const fakeMount = () => {
  const handle = { update: vi.fn(), destroy: vi.fn() };
  mount.mockImplementation(({ el, markdown }: { el: HTMLElement; markdown: string }) => {
    el.textContent = `mdmark:${markdown}`;
    return handle;
  });
  return handle;
};

beforeEach(() => {
  mount.mockReset();
  observers = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: Notify) {
        observers.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("test_comment_body", async () => {
  fakeMount();
  const { container } = render(<CommentBody comment={docComment()} />);
  await nextTask();
  expect(mount).not.toHaveBeenCalled();
  expect(container).toHaveTextContent(/^\*\*結論\*\*$/);

  notify(true);

  await waitFor(() => { expect(mount).toHaveBeenCalledTimes(1); });
  expect(mount.mock.calls[0]?.[0]).toMatchObject({ markdown: "**結論**", docId: "comment:c1" });
});

test("test_comment_body_when_config", async () => {
  fakeMount();
  render(<CommentBody comment={docComment()} />);

  notify(true);

  await waitFor(() => { expect(mount).toHaveBeenCalledTimes(1); });
  expect(mount.mock.calls[0]?.[0]).toMatchObject({
    config: { features: { "side-toc": false, "back-to-top": false, anchors: false, sections: false } },
    breaks: true,
    headingIds: false,
  });
});

test("test_comment_body_when_left", async () => {
  const handle = fakeMount();
  render(<CommentBody comment={docComment()} />);
  notify(true);
  await waitFor(() => { expect(mount).toHaveBeenCalledTimes(1); });

  notify(false);
  await nextTask();

  expect(mount).toHaveBeenCalledTimes(1);
  expect(handle.destroy).not.toHaveBeenCalled();
});

test("test_comment_body_when_updated", async () => {
  const handle = fakeMount();
  const { rerender } = render(<CommentBody comment={docComment()} />);
  notify(true);
  await waitFor(() => { expect(mount).toHaveBeenCalledTimes(1); });

  rerender(<CommentBody comment={docComment({ body: "修正した本文" })} />);

  await waitFor(() => { expect(handle.update).toHaveBeenCalledTimes(1); });
  expect(handle.update).toHaveBeenCalledWith(expect.objectContaining({ markdown: "修正した本文" }));
});

test("test_comment_body_when_mount_failed", async () => {
  const errorLog = vi.spyOn(logger, "error").mockImplementation(() => {});
  mount.mockImplementation(() => {
    throw new Error("mount failed");
  });
  const { container } = render(<CommentBody comment={docComment()} />);

  notify(true);

  await waitFor(() => { expect(errorLog).toHaveBeenCalledWith("mdmark_mount_failed", expect.anything()); });
  await waitFor(() => { expect(container).toHaveTextContent(/^\*\*結論\*\*$/); });
});

test("test_comment_body_when_recovered", async () => {
  fakeMount();
  const { recover } = failMdmarkLoad();
  await act(() => requestMdmark());
  const { container } = render(<CommentBody comment={docComment()} />);
  notify(true);
  await nextTask();
  expect(container).toHaveTextContent(/^\*\*結論\*\*$/);
  expect(mount).not.toHaveBeenCalled();

  await recover();

  await waitFor(() => { expect(container).toHaveTextContent(/^mdmark:\*\*結論\*\*$/); });
  expect(mount).toHaveBeenCalledTimes(1);
});

test("test_comment_body_when_no_observer", async () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  fakeMount();

  const { container } = render(<CommentBody comment={docComment()} />);
  await nextTask();

  expect(container).toHaveTextContent(/^\*\*結論\*\*$/);
});

/** 1 つのリンクを持つ本文に `openLinksInNewTab` を適用し、リンクを返却する */
const openLink = (href: string, overrides: Partial<DocComment> = {}) => {
  const root = document.createElement("div");
  const link = document.createElement("a");
  link.setAttribute("href", href);
  root.append(link);
  openLinksInNewTab({ root, comment: docComment(overrides) });
  return defined(root.querySelector("a") ?? undefined);
};

test("test_open_links_in_new_tab", () => {
  const link = openLink("https://example.com/a");

  expect(link).toHaveAttribute("href", "https://example.com/a");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
});

test("test_open_links_in_new_tab_when_relative", () => {
  const link = openLink("./b.md#手順");

  const url = new URL(link.href);
  expect(url.pathname).toBe("/s/docs/b.md");
  expect(url.searchParams.get("rev")).toBe("v1");
  expect(decodeURIComponent(url.hash)).toBe("#手順");
  expect(link).toHaveAttribute("target", "_blank");
});

test("test_open_links_in_new_tab_when_hash", () => {
  const link = openLink("#概要", { path: "rules/rules.yaml#0", ref: null });

  const url = new URL(link.href);
  expect(url.pathname).toBe("/s/rules/rules.yaml%230");
  expect(decodeURIComponent(url.hash)).toBe("#概要");
  expect(url.searchParams.has("rev")).toBe(false);
});

test("test_open_links_in_new_tab_when_foreign", () => {
  for (const href of ["/plain/docs/p.yaml", "/_api/sources/s/files/a.png"]) {
    const link = openLink(href);

    const url = new URL(link.href);
    expect(url.pathname).toBe(href);
    expect(url.searchParams.has("rev")).toBe(false);
    expect(link).toHaveAttribute("target", "_blank");
  }
});

test("test_open_links_in_new_tab_when_other_scheme", () => {
  const link = openLink("mailto:a@example.com");

  expect(link).toHaveAttribute("href", "mailto:a@example.com");
  expect(link).not.toHaveAttribute("target");
});
