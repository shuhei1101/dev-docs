import { expect, test } from "vitest";

import { splitHighlight } from "@/features/docs/shared/search-dialog/highlight";

// 空白で区切った単語ごとに、大文字と小文字を区別せずに一致した部分を分ける（正常系）
test("test_split_highlight", () => {
  expect(splitHighlight("Foo bar foo", "foo bar")).toEqual([
    { text: "Foo", match: true },
    { text: " ", match: false },
    { text: "bar", match: true },
    { text: " ", match: false },
    { text: "foo", match: true },
  ]);
});

// 単語の記号を正規表現として扱わずに、文字列のまま照合する（正常系）
test("test_split_highlight_when_symbol", () => {
  const parts = splitHighlight("axb a.b", "a.b");

  expect(parts.filter((part) => part.match).map((part) => part.text)).toEqual(["a.b"]);
  expect(parts.map((part) => part.text).join("")).toBe("axb a.b");
});
