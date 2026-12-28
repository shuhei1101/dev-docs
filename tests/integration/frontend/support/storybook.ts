import type { Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const STORYBOOK = "http://127.0.0.1:6199";

/** ストーリーの描画が始まるまで待つ上限。Storybook は初めて開くストーリーをビルドするため、画面の読み込みの上限（navigationTimeout）と同じ値にする */
const STORY_LOAD_TIMEOUT_MS = 60_000;

/** Storybook のストーリーを、サイドバーなしの画面で開き、ストーリーの描画が始まる(body に sb-show-main が付く)まで待つ。ストーリーの読み込みが失敗したら Storybook のエラーの表示の文言で失敗させる */
export const openStory = async (page: Page, id: string): Promise<void> => {
  await page.goto(`${STORYBOOK}/iframe.html?id=${id}&viewMode=story`);
  await page.locator("body.sb-show-main, body.sb-show-errordisplay").waitFor({
    state: "attached",
    timeout: STORY_LOAD_TIMEOUT_MS,
  });
  if (await page.locator("body.sb-show-errordisplay").count()) {
    throw new Error(`ストーリー ${id} を開けませんでした: ${await page.locator("#error-message").innerText()}`);
  }
};

const AXE_RETRY_LIMIT = 30;
const AXE_RETRY_WAIT_MS = 500;

/** ストーリーを単独で配置したために出る検出(ランドマークと見出し 1)を除いた axe の違反の id。Storybook の a11y アドオンが走っている間は待って再取得する */
export const axeViolations = async (page: Page): Promise<string[]> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .disableRules(["landmark-one-main", "page-has-heading-one", "region"])
        .analyze();
      return result.violations.map((violation) => violation.id);
    } catch (error) {
      const running = error instanceof Error && error.message.includes("Axe is already running");
      if (!running || attempt >= AXE_RETRY_LIMIT) throw error;
      await page.waitForTimeout(AXE_RETRY_WAIT_MS);
    }
  }
};
