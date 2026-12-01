import { expect, test } from "vitest";

import { findActivePage, firstPagePath, pageTitle } from "@/features/docs/doc-view/nav";
import type { NavItem } from "@/shared/api/generated/model";

const page = (title: string, path: string) => ({
  kind: "page" as const,
  title,
  path,
  items: [],
  change: null,
});
const group = (title: string, items: NavItem[]): NavItem => ({
  kind: "group" as const,
  title,
  path: null,
  items,
  change: null,
});

test("test_find_active_page", () => {
  const tabs = [{ title: "設計書", active: true, items: [group("設計", [page("A", "a.md")])] }];

  const active = findActivePage(tabs, "a.md");

  expect(active.groups).toEqual(["設計"]);
  expect(active.page?.path).toBe("a.md");
});

test("test_find_active_page_when_nested_group", () => {
  const tabs = [
    {
      title: "設計",
      active: true,
      items: [group("設計書", [group("画面", [page("A", "a.md")])])],
    },
  ];

  const active = findActivePage(tabs, "a.md");

  expect(active.groups).toEqual(["設計書", "画面"]);
  expect(active.page?.path).toBe("a.md");
});

test("test_find_active_page_when_no_group", () => {
  const tabs = [{ title: "設計", active: true, items: [page("A", "a.md")] }];

  const active = findActivePage(tabs, "a.md");

  expect(active.groups).toEqual([]);
  expect(active.page?.path).toBe("a.md");
});

test("test_find_active_page_when_empty_tab", () => {
  const tabs = [{ title: "空", active: true, items: [] }];

  const active = findActivePage(tabs, "a.md");

  expect(active.page).toBeNull();
  expect(active.groups).toEqual([]);
});

test("test_find_active_page_when_unlisted", () => {
  const tabs = [
    { title: "はじめに", active: false, items: [page("G", "g.md")] },
    { title: "設計", active: false, items: [page("D", "d.md")] },
  ];

  const selected = findActivePage(tabs, "a.md", 1);
  const omitted = findActivePage(tabs, "a.md");

  for (const active of [selected, omitted]) {
    expect(active.listed).toBe(false);
    expect(active.page).toBeNull();
    expect(active.groups).toEqual([]);
  }
  expect(selected.tab).toBe(tabs[1]);
  expect(omitted.tab).toBe(tabs[0]);
});

test("test_first_page_path", () => {
  const tab = { title: "T", active: true, items: [group("G", [page("B", "b.md")]), page("C", "c.md")] };

  expect(firstPagePath(tab)).toBe("b.md");
});

test("test_first_page_path_when_empty", () => {
  expect(firstPagePath({ title: "T", active: true, items: [] })).toBeNull();
});

test("test_page_title", () => {
  const tab = { title: "設計書", active: true, items: [page("A", "a.md")] };

  const title = pageTitle({ tab, groups: [], page: page("A", "a.md"), listed: true }, "s");

  expect(title).toBe("A | s | dev-docs");
});

test("test_page_title_when_unlisted", () => {
  const tab = { title: "はじめに", active: false, items: [page("G", "g.md")] };

  const title = pageTitle({ tab, groups: [], page: null, listed: false }, "s", null, "メモ 1");

  expect(title).toBe("メモ 1 | s | dev-docs");
});
