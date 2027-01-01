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

// 開いている文書と、それを含むグループを返却する（正常系）
test("test_find_active_page", () => {
  const tabs = [{ title: "設計書", active: true, items: [group("設計", [page("A", "a.md")])] }];

  const active = findActivePage(tabs, "a.md");

  expect(active.groups).toEqual(["設計"]);
  expect(active.page?.path).toBe("a.md");
});

// 入れ子のグループの文書の場合、グループを外側から順に返却する（正常系）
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

// グループに入っていない文書の場合、グループを空で返却する（正常系）
test("test_find_active_page_when_no_group", () => {
  const tabs = [{ title: "設計", active: true, items: [page("A", "a.md")] }];

  const active = findActivePage(tabs, "a.md");

  expect(active.groups).toEqual([]);
  expect(active.page?.path).toBe("a.md");
});

// タブに文書が無い場合、文書を `null`、グループを空で返却する（正常系）
test("test_find_active_page_when_empty_tab", () => {
  const tabs = [{ title: "空", active: true, items: [] }];

  const active = findActivePage(tabs, "a.md");

  expect(active.page).toBeNull();
  expect(active.groups).toEqual([]);
});

// どのタブにも無い文書の場合、一覧に無いことと、指定したタブか先頭のタブを返却する（正常系）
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

// グループの中も含めて、タブの先頭にある文書のパスを返却する（正常系）
test("test_first_page_path", () => {
  const tab = { title: "T", active: true, items: [group("G", [page("B", "b.md")]), page("C", "c.md")] };

  expect(firstPagePath(tab)).toBe("b.md");
});

// 文書の無いタブの場合、`null` を返却する（正常系）
test("test_first_page_path_when_empty", () => {
  expect(firstPagePath({ title: "T", active: true, items: [] })).toBeNull();
});

// 画面のタイトルを、文書・配信元・製品の名前の順に作る（正常系）
test("test_page_title", () => {
  const tab = { title: "設計書", active: true, items: [page("A", "a.md")] };

  const title = pageTitle({ tab, groups: [], page: page("A", "a.md"), listed: true }, "s");

  expect(title).toBe("A | s | dev-docs");
});

// どのタブにも無い文書の場合、文書の名前を画面のタイトルに使用する（正常系）
test("test_page_title_when_unlisted", () => {
  const tab = { title: "はじめに", active: false, items: [page("G", "g.md")] };

  const title = pageTitle({ tab, groups: [], page: null, listed: false }, "s", null, "メモ 1");

  expect(title).toBe("メモ 1 | s | dev-docs");
});
