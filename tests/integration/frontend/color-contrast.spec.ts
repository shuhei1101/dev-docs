import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { openStory } from "./support/storybook";
import { expect, test } from "./support/test";

const ALERT = ".mantine-Alert-root";
/** エラーを表示している入力欄（ラベル・入力した文字・補助文・エラーの文を含む） */
const INVALID_INPUT = '.mantine-InputWrapper-root:has([aria-invalid="true"])';

const AXE_RETRY_LIMIT = 30;
const AXE_RETRY_WAIT_MS = 500;

/** axe の検査の結果が、計測したコントラスト比を持つか */
const hasContrastRatio = (data: unknown): boolean =>
  typeof data === "object" && data !== null && "contrastRatio" in data && typeof data.contrastRatio === "number";

/** 指定した要素の中の文字と背景を axe の color-contrast で検査し、違反の id と、比を計測した要素の数を返却する。Storybook の a11y アドオンが走っている間は待って再取得する */
const inspectContrast = async (page: Page, target: string): Promise<{ violations: string[]; measured: number }> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const result = await new AxeBuilder({ page })
        .include(target)
        .withRules(["color-contrast"])
        .analyze();
      // axe は、表示されていないと判定した要素を、比を計測せずに合格とする
      const measured = result.passes
        .flatMap((pass) => pass.nodes.flatMap((node) => node.any))
        .filter((check) => hasContrastRatio(check.data)).length;
      return { violations: result.violations.map((violation) => violation.id), measured };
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

/** 配信元を追加するダイアログで、入力欄のエラーを表示する */
const submitInvalidSource = async (page: Page) => {
  await page.getByRole("button", { name: "配信元を追加" }).click();
  await page.getByLabel("配信元の ID").fill("Sample_1");
  await page.getByRole("dialog").getByRole("button", { name: "追加", exact: true }).click();
};
const SOURCE_DIALOG_STORY = "settings-settingsscreen--outside-read-disabled";

/** エラーを表示する入力欄を持つストーリーと、エラーを表示する操作・表示されるエラーの文 */
const INVALID_INPUT_STORIES = [
  {
    name: "whole_file_editor",
    id: "docs-docviewscreen--edit-whole-file-invalid",
    text: "YAML として解析できません",
    showError: async () => {},
  },
  {
    name: "source_dialog",
    id: SOURCE_DIALOG_STORY,
    text: "配信元の ID に使用できない文字があります。",
    showError: submitInvalidSource,
  },
  {
    name: "commit_message",
    id: "docs-docviewscreen--pending-panel-on-doc-view",
    text: "200 文字以内で入力してください",
    showError: async (page: Page) => {
      await page.getByRole("button", { name: "コミット", exact: true }).click();
      await page.getByLabel("コミットの説明").fill("あ".repeat(201));
    },
  },
  {
    name: "comment_edit",
    id: "docs-docviewscreen--comment-panel-narrow",
    text: "コメントを入力してください。",
    showError: async (page: Page) => {
      await page.getByRole("button", { name: "修正" }).first().click();
      await page.getByRole("textbox", { name: "コメント", exact: true }).fill("   ");
      await page.getByRole("button", { name: "保存" }).click();
    },
  },
];

const THEMES = [
  { theme: "light", storyId: (id: string) => id },
  { theme: "dark", storyId: dark },
] as const;

for (const story of STORIES) {
  // アラートの見出し・説明・一覧・ボタン・リンクの文字が、背景とのコントラストの基準を満たす（正常系）
  test(story.name, async ({ page }) => {
    await openStory(page, story.id);
    await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", story.theme);
    const alert = page.locator(ALERT);
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(story.text);
    const { violations, measured } = await inspectContrast(page, ALERT);
    expect(violations).toEqual([]);
    expect(measured).toBeGreaterThan(0);
  });
}

for (const { theme, storyId } of THEMES) {
  for (const story of INVALID_INPUT_STORIES) {
    // 入力欄のエラーを表示しているとき、入力した文字とエラーの文が、背景とのコントラストの基準を満たす（正常系）
    test(`invalid_input_${story.name}_${theme}`, async ({ page }) => {
      await openStory(page, storyId(story.id));
      await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", theme);
      await story.showError(page);
      await expect(page.getByText(story.text)).toBeVisible();
      await expect(page.locator(INVALID_INPUT).first()).toBeVisible();
      const { violations, measured } = await inspectContrast(page, INVALID_INPUT);
      expect(violations).toEqual([]);
      expect(measured).toBeGreaterThan(0);
    });
  }

  // 必須の `*` を、コントラストの基準を満たすエラーの文と同じ色で表示する。`*` は aria-hidden のため、axe は検査しない（正常系）
  test(`required_mark_${theme}`, async ({ page }) => {
    await openStory(page, storyId(SOURCE_DIALOG_STORY));
    await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", theme);
    await submitInvalidSource(page);
    const field = page.locator(INVALID_INPUT).filter({ hasText: "配信元の ID" }).first();
    const errorColor = await field
      .locator(".mantine-InputWrapper-error")
      .evaluate((element) => getComputedStyle(element).color);
    await expect(field.locator(".mantine-InputWrapper-required")).toHaveCSS("color", errorColor);
  });
}
