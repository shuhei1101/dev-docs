import { expect, test } from "vitest";

import {
  applyHiddenColumns,
  columnTableKeys,
  findTables,
} from "@/features/docs/doc-view/tables";
import { defined } from "@tests/helpers/defined";

/** 1 行の表のマーカーの JSON の引数を返す */
const markerArgs = (line: string): unknown =>
  JSON.parse(line.replace(/^<!--\s*table:\s*/, "").replace(/\s*-->\s*$/, ""));

const MARKDOWN = [
  "| a | b |",
  "| --- | --- |",
  "| 1 | 2 |",
  "",
  '<!-- table: {"kind": "data", "features": {"columns": {}}} -->',
  "",
  "| 名前 | 備考 |",
  "| --- | --- |",
  "| x | y |",
  "",
  "<!-- /table -->",
  "",
  "```",
  "| c | d |",
  "| --- | --- |",
  "```",
  "",
].join("\n");

// 表ごとにキー・マーカー・列の切り替えの有無を返却し、コードブロックの中の表を含めない（正常系）
test("test_find_tables", () => {
  const tables = findTables({ markdown: MARKDOWN, tableKeys: ["t1", "t2"] });

  expect(tables).toEqual([
    { key: "t1", marker: null, columns: false },
    {
      key: "t2",
      marker: { start: 4, end: 4, text: '<!-- table: {"kind": "data", "features": {"columns": {}}} -->' },
      columns: true,
    },
  ]);
});

// 列の切り替えを持つ表のみに隠す列を加え、マーカーの無い表を変更しない（正常系）
test("test_apply_hidden_columns", () => {
  const result = applyHiddenColumns({
    markdown: MARKDOWN,
    tableKeys: ["t1", "t2"],
    columns: { t1: ["a"], t2: ["備考"] },
  });

  expect(markerArgs(defined(result.split("\n")[4]))).toEqual({
    kind: "data",
    features: { columns: {} },
    columns: { 備考: { hidden: true } },
  });
  expect(result.split("\n").slice(0, 3)).toEqual(MARKDOWN.split("\n").slice(0, 3));
});

const LEGACY_MARKDOWN = [
  "<!-- table: data +columns -->",
  "",
  "| 名前 | 備考 |",
  "| --- | --- |",
  "| x | y |",
  "",
  "<!-- /table -->",
  "",
].join("\n");

// 以前の書式のマーカーは、列の切り替えを持たない表として返却する（正常系）
test("test_find_tables_when_legacy_marker", () => {
  const tables = findTables({ markdown: LEGACY_MARKDOWN, tableKeys: ["t1"] });

  expect(tables).toEqual([
    {
      key: "t1",
      marker: { start: 0, end: 0, text: "<!-- table: data +columns -->" },
      columns: false,
    },
  ]);
});

// 以前の書式のマーカーの表には、隠す列を加えない（正常系）
test("test_apply_hidden_columns_when_legacy_marker", () => {
  const result = applyHiddenColumns({
    markdown: LEGACY_MARKDOWN,
    tableKeys: ["t1"],
    columns: { t1: ["備考"] },
  });

  expect(result).toBe(LEGACY_MARKDOWN);
});

// 列の切り替えを持つ表のキーのみを返却する（正常系）
test("test_column_table_keys", () => {
  expect(columnTableKeys({ markdown: MARKDOWN, tableKeys: ["t1", "t2"] })).toEqual(["t2"]);
});

const JSON_MARKDOWN = [
  '<!-- table: {"kind": "data", "features": {"columns": {}}} -->',
  "",
  "| 名前 | 備考 |",
  "| --- | --- |",
  "| x | y |",
  "",
  "<!-- /table -->",
  "",
  "<!-- table: {",
  '  "kind": "data", "columns": {"備考": {"hidden": true}}',
  "} -->",
  "",
  "| 名前 | 備考 |",
  "| --- | --- |",
  "| x | y |",
  "",
  "<!-- /table -->",
  "",
  '<!-- table: {"kind": "data", "features": {"columns": {"enabled": false}}, "columns": {"備考": {"hidden": true}}} -->',
  "",
  "| 名前 | 備考 |",
  "| --- | --- |",
  "| x | y |",
  "",
  "<!-- /table -->",
  "",
  '<!-- table: {"kind": "data"} -->',
  "",
  "| 名前 | 備考 |",
  "| --- | --- |",
  "| x | y |",
  "",
  "<!-- /table -->",
  "",
].join("\n");

// 列の切り替えの指定か隠した列を持つ表を切り替えの対象にし、無効にした表を除外する。複数行のマーカーの範囲も返却する（正常系）
test("test_find_tables_when_json_marker", () => {
  const tables = findTables({
    markdown: JSON_MARKDOWN,
    tableKeys: ["t1", "t2", "t3", "t4"],
  });

  expect(tables.map((table) => table.columns)).toEqual([true, true, false, false]);
  expect(tables[1]?.marker?.start).toBe(8);
  expect(tables[1]?.marker?.end).toBe(10);
});

// 隠す列を保存した内容に置き換え、列のほかの設定を残す。隠す列が無くなる表には、列の切り替えを加える（正常系）
test("test_apply_hidden_columns_when_json_marker", () => {
  const markdown = [
    "<!-- table: {",
    '  "kind": "data",',
    '  "columns": {"説明": {"hidden": true, "width": {"mode": "nowrap"}}}',
    "} -->",
    "",
    "| 名前 | 説明 | 備考 |",
    "| --- | --- | --- |",
    "| x | y | z |",
    "",
    "<!-- /table -->",
    "",
    '<!-- table: {"kind": "data", "columns": {"ID": {"hidden": true}}} -->',
    "",
    "| 表示 | ID |",
    "| --- | --- |",
    "| x | a |",
    "",
    "<!-- /table -->",
    "",
  ].join("\n");

  const result = applyHiddenColumns({
    markdown,
    tableKeys: ["t1", "t2"],
    columns: { t1: ["備考"], t2: [] },
  });
  const markers = result.split("\n").filter((line) => line.startsWith("<!-- table:"));

  expect(markers).toHaveLength(2);
  expect(markerArgs(defined(markers[0]))).toEqual({
    kind: "data",
    columns: { 説明: { width: { mode: "nowrap" } }, 備考: { hidden: true } },
  });
  expect(markerArgs(defined(markers[1]))).toEqual({ kind: "data", features: { columns: {} } });
});
