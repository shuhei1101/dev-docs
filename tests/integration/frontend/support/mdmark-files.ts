import type { Locator, Page } from "@playwright/test";

import { MDMARK_ENTRY_URLS } from "./jsdelivr-cache";
import { expect } from "./test";

const [JS_URL, CSS_URL] = MDMARK_ENTRY_URLS;

/** mdmark の本文の描画の起点になるファイルの URL */
export const MDMARK_FILES = { js: JS_URL, css: CSS_URL } as const;

export type MdmarkFile = keyof typeof MDMARK_FILES;

/** JS が届いてから CSS に応答するまでの時間。CSS を待たずに JS を実行すると、この間に表が描かれる */
const STYLESHEET_LAG_MS = 500;

/** mdmark の CSS の応答を保留する。`release` は JS が届いてからキャッシュの内容で応答し、`fail` は中断する */
export const holdStylesheet = async (page: Page) => {
  let settle: (deliver: boolean) => void = () => {};
  const settled = new Promise<boolean>((resolve) => {
    settle = resolve;
  });
  const scriptArrived = new Promise<void>((resolve) => {
    page.on("response", (response) => {
      if (response.url() === JS_URL) resolve();
    });
  });
  const requested = new Promise<void>((resolve) => {
    page.on("request", (request) => {
      if (request.url() === CSS_URL) resolve();
    });
  });
  await page.route(CSS_URL, async (route) => {
    if (await settled) await route.fallback();
    else await route.abort("failed");
  });
  return {
    requested,
    release: async () => {
      await scriptArrived;
      await page.waitForTimeout(STYLESHEET_LAG_MS);
      settle(true);
    },
    fail: () => {
      settle(false);
    },
  };
};

/** mdmark のファイルへの要求を中断する。`recover` の後の要求には、キャッシュの内容で応答する */
export const failMdmarkFile = async (page: Page, file: MdmarkFile) => {
  let failing = true;
  // 失敗のログは、読み込みの結果が確定するたびに 1 件出る
  let failures = 0;
  page.on("console", (message) => {
    if (message.text().includes("mdmark_load_failed")) failures += 1;
  });
  await page.route(MDMARK_FILES[file], async (route) => {
    if (failing) await route.abort("failed");
    else await route.fallback();
  });
  return {
    recover: () => {
      failing = false;
    },
    /** `retry` で始まる再取得が失敗に確定するまで待つ（失敗の表示は、再取得の間も前回の失敗を出し続ける） */
    untilRetryFailed: async (retry: () => Promise<void>) => {
      const before = failures;
      await retry();
      await expect.poll(() => failures).toBeGreaterThan(before);
    },
  };
};

/** 読み込みの失敗の警告に、見出し・説明・ファイルの URL を含む原因・再読み込みのボタンがあることを確かめる */
export const expectLoadFailedAlert = async (alert: Locator, title: string, file: MdmarkFile) => {
  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText(title);
  await expect(alert).toContainText("ネットワークの接続を確認してから、再読み込みしてください。");
  await expect(alert).toContainText(`原因: mdmark のファイルを読み込めませんでした: ${MDMARK_FILES[file]}`);
  await expect(alert.getByRole("button", { name: "再読み込み" })).toBeVisible();
};

/** 読み込みを待つ上限を超えた失敗の警告に、上限の秒数と設定のキーを含む原因があることを確かめる */
export const expectLoadTimedOut = async (alert: Locator, file: MdmarkFile, limitSec: number) => {
  await expect(alert).toContainText(
    `原因: mdmark のファイルを読み込めませんでした: ${MDMARK_FILES[file]}（待つ上限の ${String(limitSec)} 秒を超えました。上限は、端末の設定の timeouts.screen.mdmark_sec で変更できます）`,
  );
};

/** 印刷のメディアで、読み込みの失敗の警告の見出し・説明・原因が見え、再読み込みのボタンが見えないことを確かめる */
export const expectLoadFailedPrinted = async (alert: Locator, title: string) => {
  await expect(alert.getByText(title)).toBeVisible();
  await expect(alert.getByText("ネットワークの接続を確認してから、再読み込みしてください。")).toBeVisible();
  await expect(alert.getByText(/^原因: /)).toBeVisible();
  await expect(alert.getByRole("button", { name: "再読み込み" })).toBeHidden();
};

/** 表の見出しの列幅（2 回続けて同じ値になるまで待つ） */
export const columnWidths = async (table: Locator): Promise<number[]> => {
  let widths: number[] = [];
  await expect
    .poll(async () => {
      const previous = widths;
      widths = await table
        .getByRole("columnheader")
        .evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().width)));
      return widths.length > 0 && widths.join() === previous.join();
    })
    .toBe(true);
  return widths;
};
