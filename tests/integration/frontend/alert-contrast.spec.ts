import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { openStory } from "./support/storybook";
import { expect, test } from "./support/test";

const ALERT = ".mantine-Alert-root";

const AXE_RETRY_LIMIT = 10;
const AXE_RETRY_WAIT_MS = 500;

/** アラートの中の文字と背景が満たさない axe の color-contrast の違反の id。Storybook の a11y アドオンが走っている間は待って再取得する */
const contrastViolations = async (page: Page): Promise<string[]> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const result = await new AxeBuilder({ page })
        .include(ALERT)
        .withRules(["color-contrast"])
        .analyze();
      return result.violations.map((violation) => violation.id);
    } catch (error) {
      const running =
        error instanceof Error &&
        error.message.includes("Axe is already running");
      if (!running || attempt >= AXE_RETRY_LIMIT) throw error;
      await page.waitForTimeout(AXE_RETRY_WAIT_MS);
    }
  }
};

/** ダークのテーマで開くストーリーの id */
const dark = (id: string) => `${id}&globals=theme:dark`;


const STORIES = [
  {
    name: "project_index_unreachable_alert",
    id: "shared-projectindexunreachablealert--unreachable",
    theme: "light" as const,
    text: "project-index に接続できませんでした",
  },
  {
    name: "project_index_unreachable_alert_dark",
    id: dark("shared-projectindexunreachablealert--unreachable"),
    theme: "dark" as const,
    text: "project-index に接続できませんでした",
  },
  {
    name: "doc_view_conversion_error",
    id: "docs-docviewscreen--conversion-error",
    theme: "light" as const,
    text: "本文を変換できませんでした",
  },
  {
    name: "doc_view_conversion_error_dark",
    id: dark("docs-docviewscreen--conversion-error"),
    theme: "dark" as const,
    text: "本文を変換できませんでした",
  },
  {
    name: "mdmark_load_failed",
    id: "shared-mdmarkloadfailed--failed",
    theme: "light" as const,
    text: "表を表示できませんでした",
  },
  {
    name: "mdmark_load_failed_dark",
    id: dark("shared-mdmarkloadfailed--failed"),
    theme: "dark" as const,
    text: "表を表示できませんでした",
  },
  {
    name: "conflict_link",
    id: "layout-pendingpanel--conflict",
    theme: "light" as const,
    text: "PR を開く",
  },
  {
    name: "conflict_link_dark",
    id: dark("layout-pendingpanel--conflict"),
    theme: "dark" as const,
    text: "PR を開く",
  },
  {
    name: "conflict_script_failed",
    id: "metadata-metadatascreen--conflict-script-failed",
    theme: "light" as const,
    text: "衝突したときのスクリプトが失敗しました",
  },
  {
    name: "conflict_script_failed_dark",
    id: dark("metadata-metadatascreen--conflict-script-failed"),
    theme: "dark" as const,
    text: "衝突したときのスクリプトが失敗しました",
  },
];

for (const story of STORIES) {
  // アラートの見出し・説明・一覧・ボタン・リンクの文字が、背景とのコントラストの基準を満たす（正常系）
  test(story.name, async ({ page }) => {
    await openStory(page, story.id);
    await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", story.theme);
    const alert = page.locator(ALERT);
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(story.text);
    expect(await contrastViolations(page)).toEqual([]);
  });
}
