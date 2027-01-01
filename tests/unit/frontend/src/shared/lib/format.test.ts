import { expect, test } from "vitest";

import { formatJst } from "@/shared/lib/format";

// UTC の日時を、日本時間の月日と時刻に変換する（正常系）
test("test_format_jst", () => {
  expect(formatJst("2026-10-26T14:40:00Z")).toBe("10/26 23:40 JST");
});

// 日本時間で年と日付が変わる日時の場合、翌日の日付に変換する（正常系）
test("test_format_jst_when_date_changes", () => {
  expect(formatJst("2026-12-31T15:05:00Z")).toBe("01/01 00:05 JST");
});
