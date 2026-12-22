import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { BrowserContext } from "@playwright/test";

/** jsDelivr の応答を保存するフォルダ。全ての worker が共有し、実行の開始ごとに空にする */
export const JSDELIVR_CACHE_DIR = join(import.meta.dirname, "..", ".jsdelivr-cache");

const JSDELIVR_ORIGIN = "https://cdn.jsdelivr.net";

/** 追従している mdmark のタグ（`mdmark-version.ini` の 1 行目）から先頭の v を除いた、npm のバージョン */
const MDMARK_NPM_VERSION = (
  readFileSync(
    join(import.meta.dirname, "..", "..", "..", "..", "mdmark-version.ini"),
    "utf8",
  ).split("\n", 1)[0] ?? ""
).replace(/^v/, "");

/** 画面の既定のバージョンの mdmark の、本文の描画の起点になる 2 ファイル */
export const MDMARK_ENTRY_URLS = [
  `${JSDELIVR_ORIGIN}/npm/@shuhei_nishikawa/mdmark@${MDMARK_NPM_VERSION}/dist/index.js`,
  `${JSDELIVR_ORIGIN}/npm/@shuhei_nishikawa/mdmark@${MDMARK_NPM_VERSION}/dist/index.css`,
] as const;

const FETCH_TIMEOUT_MS = 30_000;
const FETCH_ATTEMPTS = 3;

/** 応答のうち、保存して返却し直すヘッダー */
const KEPT_HEADERS = ["content-type", "access-control-allow-origin"] as const;

type CachedMeta = { status: number; headers: Record<string, string> };

export type CachedResponse = CachedMeta & { body: Buffer };

const cacheKey = (url: string): string => createHash("sha256").update(url).digest("hex");

const metaPath = (key: string): string => join(JSDELIVR_CACHE_DIR, `${key}.json`);

const bodyPath = (key: string): string => join(JSDELIVR_CACHE_DIR, `${key}.body`);

/** 一時ファイルに書き込んでから改名し、ほかの worker に書きかけのファイルを参照させない */
const writeAtomically = async (path: string, data: string | Buffer): Promise<void> => {
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, data);
  await rename(temporary, path);
};

const readCached = async (key: string): Promise<CachedResponse | null> => {
  let meta: CachedMeta;
  try {
    meta = JSON.parse(await readFile(metaPath(key), "utf8")) as CachedMeta;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  return { ...meta, body: await readFile(bodyPath(key)) };
};

/** 1 回 30 秒・3 回までの再試行で取得する。5xx と通信の失敗は再試行し、それ以外の応答はそのまま返却する */
const fetchWithRetry = async (url: string): Promise<CachedResponse> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (response.status >= 500) {
        lastError = new Error(`${url} が ${response.status} を返却しました`);
        continue;
      }
      const headers: Record<string, string> = {};
      for (const name of KEPT_HEADERS) {
        const value = response.headers.get(name);
        if (value !== null) headers[name] = value;
      }
      return { status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) };
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`${url} を ${FETCH_ATTEMPTS} 回試して取得できませんでした`, { cause: lastError });
};

/** 同じ worker の中で同じ URL を同時に取得しない */
const inFlight = new Map<string, Promise<CachedResponse>>();

/** キャッシュにあればその内容を、無ければ取得した内容を返却する（200 の応答だけを保存し、それ以外は後の要求で取り直す） */
export const cachedResponse = (url: string): Promise<CachedResponse> => {
  const key = cacheKey(url);
  const running = inFlight.get(key);
  if (running) return running;
  const loading = (async () => {
    const cached = await readCached(key);
    if (cached) return cached;
    const fetched = await fetchWithRetry(url);
    if (fetched.status !== 200) return fetched;
    await writeAtomically(bodyPath(key), fetched.body);
    await writeAtomically(metaPath(key), JSON.stringify({ status: fetched.status, headers: fetched.headers }));
    return fetched;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, loading);
  return loading;
};

/** キャッシュのフォルダを空にして作り直す */
export const resetJsdelivrCache = async (): Promise<void> => {
  await rm(JSDELIVR_CACHE_DIR, { recursive: true, force: true });
  await mkdir(JSDELIVR_CACHE_DIR, { recursive: true });
};

/** ブラウザのコンテキストの jsDelivr への GET を、キャッシュの内容で応答する */
export const routeJsdelivr = async (context: BrowserContext): Promise<void> => {
  await context.route(`${JSDELIVR_ORIGIN}/**`, async (route) => {
    const request = route.request();
    if (request.method() !== "GET") {
      await route.continue();
      return;
    }
    let response: CachedResponse;
    try {
      response = await cachedResponse(request.url());
    } catch (error) {
      // 要求を保留のまま残さず、取得できなかった原因を出して中断する
      console.error(error);
      await route.abort("failed");
      return;
    }
    await route.fulfill({ status: response.status, headers: response.headers, body: response.body });
  });
};
