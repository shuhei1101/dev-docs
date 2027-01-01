import { expect, test } from "vitest";

import { shortcutsFor } from "@/shared/core/shortcuts";

const summarize = (screen: "doc-view" | "settings" | "not-found", singleKey: boolean) =>
  shortcutsFor(screen, singleKey).map(({ def, hotkeys }) => [def.id, hotkeys]);

// 文書の画面では、検索とショートカットの一覧のキーを、1 文字のキーを含めて返却する（正常系）
test("test_shortcuts_for", () => {
  expect(summarize("doc-view", true)).toEqual([
    ["search", ["Mod+K", "/"]],
    ["help", ["Shift+/"]],
  ]);
});

// 1 文字のショートカットが無効の場合、修飾キーを使用するキーのみを返却する（正常系）
test("test_shortcuts_for_when_single_key_off", () => {
  expect(summarize("doc-view", false)).toEqual([["search", ["Mod+K"]]]);
});

// 設定画面では、ショートカットの一覧のキーのみを返却する（正常系）
test("test_shortcuts_for_when_settings", () => {
  expect(summarize("settings", true)).toEqual([["help", ["Shift+/"]]]);
});
