import type { Page } from "@playwright/test";

import { expect } from "./test";

/**
 * 開いた直後のメニューを Esc で閉じる。
 * メニューは中のキー入力でのみ Esc を受け付け、表示の後に先頭の項目へフォーカスを移すため、移り終えてから押す
 */
export const closeMenuByEscape = async (page: Page): Promise<void> => {
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
};
