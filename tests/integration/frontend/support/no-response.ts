import type { Page, Route } from "@playwright/test";

type ScreenTimeouts = { apiSec: number; mdmarkSec: number };

/** 画面の配信と同じように、画面の制限時間（秒）を `index.html` の meta に入れる */
export const setScreenTimeouts = async (page: Page, timeouts: ScreenTimeouts): Promise<void> => {
  const content = JSON.stringify(timeouts).replaceAll('"', "&quot;");
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "document") {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    const html = (await response.text()).replace("<head>", `<head><meta name="dev-docs-timeouts" content="${content}">`);
    await route.fulfill({ response, body: html });
  });
};

/** 画面の API の応答が無い場面。時間切れは制限時間を 3 秒にして応答を返却せず、通信の失敗は接続を中断する */
export const NO_RESPONSES = [
  {
    name: "timeout",
    reason: "サーバーの応答を待つ上限の 3 秒を超えました。上限は、端末の設定の timeouts.screen.api_sec で変更できます。",
  },
  { name: "disconnected", reason: "サーバーとの通信に失敗しました。" },
] as const;

export type NoResponse = (typeof NO_RESPONSES)[number];

/** `path` と `method` の API の応答を無くす。画面を開く前に呼ぶ。`recover` の後の要求には、先に差し替えた応答を返却する */
export const dropResponse = async (
  page: Page,
  { path, method, how }: { path: RegExp; method: string; how: NoResponse["name"] },
): Promise<{ recover: () => void }> => {
  let dropping = true;
  if (how === "timeout") await setScreenTimeouts(page, { apiSec: 3, mdmarkSec: 15 });
  await page.route(
    (url) => path.test(url.pathname),
    async (route: Route) => {
      if (!dropping || route.request().method() !== method) await route.fallback();
      // 時間切れ: 要求を受けたまま応答しない
      else if (how === "disconnected") await route.abort("failed");
    },
  );
  return {
    recover: () => {
      dropping = false;
    },
  };
};
