import { expect, test } from "vitest";

import { alignBaseLinks } from "@/features/docs/doc-view/base-links";

// リビジョンのみが異なる画像とリンク（正常系）
test("test_align_base_links", () => {
  // 準備
  const base = [
    "![図](/_api/sources/s/files/docs/a.png?ref=c1) と [設定](https://github.com/o/r/blob/c1/conf.yaml#top)、[直下](https://github.com/o/r/tree/c1)",
    "",
    "| 図 | 設定 | 直下 |",
    "| --- | --- | --- |",
    "| ![図](/_api/sources/s/files/docs/a.png?ref=c1) | [設定](https://github.com/o/r/blob/c1/conf.yaml#top) | [直下](https://github.com/o/r/tree/c1) |",
  ].join("\n");
  const head = [
    "![図](/_api/sources/s/files/docs/a.png?ref=c2) と [設定](https://github.com/o/r/blob/c2/conf.yaml#top)、[直下](https://github.com/o/r/tree/c2)",
    "",
    "| 図 | 設定 | 直下 |",
    "| --- | --- | --- |",
    "| ![図](/_api/sources/s/files/docs/a.png?ref=c2) | [設定](https://github.com/o/r/blob/c2/conf.yaml#top) | [直下](https://github.com/o/r/tree/c2) |",
  ].join("\n");

  // 実行
  const result = alignBaseLinks({
    base: { markdown: base, linkRef: "c1" },
    head: { markdown: head, linkRef: "c2" },
  });

  // 検証
  expect(result).toBe(head);
});

// URL の周りの内容も異なる（正常系）
test("test_align_base_links_when_content_changed", () => {
  // 実行
  const result = alignBaseLinks({
    base: { markdown: "![旧](/_api/sources/s/files/a.png?ref=c1)", linkRef: "c1" },
    head: { markdown: "![新](/_api/sources/s/files/a.png?ref=c2)", linkRef: "c2" },
  });

  // 検証
  expect(result).toBe("![旧](/_api/sources/s/files/a.png?ref=c2)");
});

// 比較元にのみある画像とリンク（正常系）
test("test_align_base_links_when_removed", () => {
  // 準備
  const base =
    "![図](/_api/sources/s/files/a.png?ref=c1) [旧](https://github.com/o/r/blob/c1/old.yaml)";

  // 実行
  const result = alignBaseLinks({
    base: { markdown: base, linkRef: "c1" },
    head: { markdown: "本文", linkRef: "c2" },
  });

  // 検証
  expect(result).toBe(base);
});

// 文書に直接記載された GitHub の URL（正常系）
test("test_align_base_links_when_direct_url", () => {
  // 準備
  const base = "[a](https://github.com/o/r/blob/x1/a.py)";

  // 実行
  const result = alignBaseLinks({
    base: { markdown: base, linkRef: "c1" },
    head: {
      markdown:
        "[a](https://github.com/o/r/blob/x2/a.py) [a](https://github.com/o/r/blob/c2/a.py)",
      linkRef: "c2",
    },
  });

  // 検証
  expect(result).toBe(base);
});

// `/` と記号を含むリビジョン（正常系）
test("test_align_base_links_when_encoded_ref", () => {
  // 実行
  const result = alignBaseLinks({
    base: {
      markdown:
        "![図](/_api/sources/s/files/a.png?ref=feat%2Fx%281%29~1) [設定](https://github.com/o/r/blob/feat/x%281%29~1/conf.yaml)",
      linkRef: "feat/x(1)~1",
    },
    head: {
      markdown:
        "![図](/_api/sources/s/files/a.png?ref=c2) [設定](https://github.com/o/r/blob/c2/conf.yaml)",
      linkRef: "c2",
    },
  });

  // 検証
  expect(result).toBe(
    "![図](/_api/sources/s/files/a.png?ref=c2) [設定](https://github.com/o/r/blob/c2/conf.yaml)",
  );
});

// デコードできない URL（正常系）
test("test_align_base_links_when_malformed", () => {
  // 準備
  const base =
    "![図](/_api/sources/s/files/a.png?ref=%zz) [a](https://github.com/o/r/blob/%zz/a.py)";

  // 実行
  const result = alignBaseLinks({
    base: { markdown: base, linkRef: "c1" },
    head: {
      markdown:
        "![図](/_api/sources/s/files/a.png?ref=c2) [a](https://github.com/o/r/blob/c2/a.py)",
      linkRef: "c2",
    },
  });

  // 検証
  expect(result).toBe(base);
});

// リビジョンが無い本文（正常系）
test.each([
  { name: "比較元", baseRef: null, headRef: "c2" },
  { name: "比較先", baseRef: "c1", headRef: null },
])("test_align_base_links_when_no_ref $name", ({ baseRef, headRef }) => {
  // 実行
  const result = alignBaseLinks({
    base: { markdown: "![図](/_api/sources/s/files/a.png?ref=c1)", linkRef: baseRef },
    head: { markdown: "![図](/_api/sources/s/files/a.png?ref=c2)", linkRef: headRef },
  });

  // 検証
  expect(result).toBe("![図](/_api/sources/s/files/a.png?ref=c1)");
});
