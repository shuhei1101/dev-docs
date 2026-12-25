import type { Locator, Page } from "@playwright/test";

import { expect } from "./test";

/** 閉じたパネルを確かめる画面幅。768px（48rem）で mdmark のパネルの並べ方が替わる */
export const SETTINGS_WIDTHS = [1280, 768, 767, 390] as const;

/** 表のメニューの `テーブル設定` で開くパネルが、開く前と閉じた後に表示されないことを確かめる */
export const expectSettingsHiddenWhenClosed = async (page: Page, scope: Locator) => {
  const settings = page.locator(".mdmark-table-settings").filter({ visible: true });
  const menu = scope.getByRole("button", { name: /^表のメニュー/ });
  await expect(menu).toBeVisible();
  await expect(settings).toHaveCount(0);
  await menu.click();
  await page.getByRole("button", { name: "テーブル設定", exact: true }).click();
  await expect(settings).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
};
