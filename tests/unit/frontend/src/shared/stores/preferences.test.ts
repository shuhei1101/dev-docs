import { expect, test } from "vitest";

import { clampSidebarWidth } from "@/shared/stores/preferences";

// サイドバーの幅を整数に丸め、下限と上限の範囲に収める（正常系）
test("test_clamp_sidebar_width", () => {
  expect([100, 300.4, 999].map(clampSidebarWidth)).toEqual([192, 300, 480]);
});
