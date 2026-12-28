import { expect, test } from "vitest";

import {
  DEFAULT_SCREEN_TIMEOUTS,
  TIMEOUTS_META,
  readScreenTimeouts,
  timeoutReason,
} from "@/shared/core/screen-timeouts";

/** 制限時間の `<meta>` を持つ文書 */
const documentWith = (content: string): Document => {
  const doc = document.implementation.createHTMLDocument();
  const meta = doc.createElement("meta");
  meta.name = TIMEOUTS_META;
  meta.content = content;
  doc.head.append(meta);
  return doc;
};

// meta の値を参照する（正常系）
test("test_read_screen_timeouts", () => {
  // 準備
  const doc = documentWith('{"apiSec":160,"mdmarkSec":90}');

  // 実行・検証
  expect(readScreenTimeouts(doc)).toEqual({ apiSec: 160, mdmarkSec: 90 });
});

// meta が無い（正常系）
test("test_read_screen_timeouts_when_missing", () => {
  // 準備
  const doc = document.implementation.createHTMLDocument();

  // 実行・検証
  expect(readScreenTimeouts(doc)).toEqual(DEFAULT_SCREEN_TIMEOUTS);
});

// meta の値が不正（異常系）
test.each(["{", '{"apiSec":"x"}', '{"apiSec":0,"mdmarkSec":15}'])(
  "test_read_screen_timeouts_when_invalid: %s",
  (content) => {
    // 準備
    const doc = documentWith(content);

    // 実行・検証
    expect(() => readScreenTimeouts(doc)).toThrow();
  },
);

// 秒数と設定のキーを含める（正常系）
test("test_timeout_reason", () => {
  // 実行・検証
  expect(timeoutReason({ limitSec: 15, key: "timeouts.screen.mdmark_sec" })).toBe(
    "待つ上限の 15 秒を超えました。上限は、端末の設定の timeouts.screen.mdmark_sec で変更できます",
  );
});
