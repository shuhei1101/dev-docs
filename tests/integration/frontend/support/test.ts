import { test as base } from "@playwright/test";

import { routeJsdelivr } from "./jsdelivr-cache";

/** 全てのテストで、jsDelivr への要求をキャッシュの内容で応答する */
export const test = base.extend<{ jsdelivrCache: void }>({
  jsdelivrCache: [
    async ({ context }, use) => {
      await routeJsdelivr(context);
      await use();
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
