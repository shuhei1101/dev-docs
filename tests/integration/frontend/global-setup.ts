import { MDMARK_ENTRY_URLS, cachedResponse, resetJsdelivrCache } from "./support/jsdelivr-cache";

/** jsDelivr のキャッシュを空にし、本文の描画の起点になる mdmark の 2 ファイルをテストの開始前に取得する */
const globalSetup = async (): Promise<void> => {
  await resetJsdelivrCache();
  for (const url of MDMARK_ENTRY_URLS) {
    const response = await cachedResponse(url);
    if (response.status !== 200) {
      throw new Error(`${url} が ${response.status} を返却しました`);
    }
  }
};

export default globalSetup;
