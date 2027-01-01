import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DEFAULT_SCREEN_TIMEOUTS } from "@/shared/core/screen-timeouts";
import { holdStylesheets, settleStylesheet } from "@/testing/stylesheet-links";
import { defined } from "@tests/helpers/defined";

const MDMARK_URL = "https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@develop/dist/index.js";
const MDMARK_NPM = "https://cdn.jsdelivr.net/npm/@shuhei_nishikawa/mdmark@";
const VERSION_FILE = "../../../../../../mdmark-version.ini?raw";
const MDMARK_CSS = "https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@develop/dist/index.css";

const loadAdapter = async () => {
  vi.resetModules();
  return import("@/shared/adapters/mdmark");
};

const documentWithVersion = (version: string): Document => {
  const doc = document.implementation.createHTMLDocument();
  const meta = doc.createElement("meta");
  meta.name = "mdmark-version";
  meta.content = version;
  doc.head.append(meta);
  return doc;
};

beforeEach(() => {
  vi.resetModules();
  vi.doUnmock(MDMARK_URL);
  vi.doUnmock(VERSION_FILE);
});

const stylesheets = () =>
  document.head.querySelectorAll<HTMLLinkElement>(`link[rel="stylesheet"][href="${MDMARK_CSS}"]`);

const preloads = () => document.head.querySelectorAll(`link[rel="modulepreload"][href="${MDMARK_URL}"]`);

/** 配置された CSS の `<link>` を待って返却する */
const placedStylesheet = async () => {
  await vi.waitFor(() => {
    expect(stylesheets()).toHaveLength(1);
  });
  return defined(stylesheets()[0]);
};

/** 待っている処理を全て進める（タイマーは進めない） */
const settleTasks = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

afterEach(() => {
  vi.useRealTimers();
  document.head.replaceChildren();
});

// バージョンがタグの場合、npm の配布物の URL を返却する（正常系）
test("test_mdmark_urls", async () => {
  const { mdmarkUrls } = await loadAdapter();

  expect(mdmarkUrls(documentWithVersion("v0.13.0"))).toEqual({
    js: `${MDMARK_NPM}0.13.0/dist/index.js`,
    css: `${MDMARK_NPM}0.13.0/dist/index.css`,
  });
});

// バージョンがブランチかコミットの場合、GitHub の配布物の URL を返却する（正常系）
test("test_mdmark_urls_when_not_tag", async () => {
  const { mdmarkUrls } = await loadAdapter();

  expect(mdmarkUrls(documentWithVersion("develop")).js).toBe(MDMARK_URL);
  expect(mdmarkUrls(documentWithVersion("73ca260")).js).toBe(
    "https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@73ca260/dist/index.js",
  );
});

// ページにバージョンの指定が無い場合、バージョンのファイルの値を使用する（正常系）
test("test_mdmark_urls_when_meta_missing", async () => {
  vi.doMock(VERSION_FILE, () => ({ default: "v1.2.3\n" }));
  const { mdmarkUrls } = await loadAdapter();

  expect(mdmarkUrls(document.implementation.createHTMLDocument()).js).toBe(
    `${MDMARK_NPM}1.2.3/dist/index.js`,
  );
});

// 2 回読み込んでも、スクリプトの取得と CSS の配置は 1 回のみで、同じモジュールを返却する（正常系）
test("test_load_mdmark", async () => {
  const mount = vi.fn();
  const factory = vi.fn(() => ({ mount }));
  vi.doMock(MDMARK_URL, factory);
  const { loadMdmark } = await loadAdapter();

  const first = await loadMdmark();
  const second = await loadMdmark();

  expect(factory).toHaveBeenCalledTimes(1);
  expect(stylesheets()).toHaveLength(1);
  expect(preloads()).toHaveLength(1);
  expect(first).toBe(second);
  expect(first["mount"]).toBe(mount);
});

// スクリプトの読み込みに失敗した場合、URL を含むエラーを送出し、次の呼び出しで再度読み込む（異常系）
test("test_load_mdmark_when_failed", async () => {
  const mount = vi.fn();
  let calls = 0;
  vi.doMock(MDMARK_URL, () => {
    calls += 1;
    if (calls === 1) throw new Error("load failed");
    return { mount };
  });
  const { loadMdmark } = await loadAdapter();

  await expect(loadMdmark()).rejects.toThrow(MDMARK_URL);
  const module = await loadMdmark();

  expect(module["mount"]).toBe(mount);
  expect(calls).toBe(2);
  expect(stylesheets()).toHaveLength(1);
});

// CSS の読み込みが終わるまで、スクリプトを先読みのみにし、終わった後に実行する（正常系）
test("test_load_mdmark_when_stylesheet_pending", async () => {
  holdStylesheets();
  const mount = vi.fn();
  const factory = vi.fn(() => ({ mount }));
  vi.doMock(MDMARK_URL, factory);
  const { loadMdmark } = await loadAdapter();

  const loading = loadMdmark();
  const link = await placedStylesheet();
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(factory).not.toHaveBeenCalled();
  expect(preloads()).toHaveLength(1);

  settleStylesheet(link);

  expect((await loading)["mount"]).toBe(mount);
  expect(factory).toHaveBeenCalledTimes(1);
});

// CSS の読み込みに失敗した場合、スクリプトを実行せずに CSS を取り除き、次の呼び出しで再度読み込む（異常系）
test("test_load_mdmark_when_stylesheet_failed", async () => {
  holdStylesheets();
  const mount = vi.fn();
  const factory = vi.fn(() => ({ mount }));
  vi.doMock(MDMARK_URL, factory);
  const { loadMdmark } = await loadAdapter();

  const failed = expect(loadMdmark()).rejects.toThrow(MDMARK_CSS);
  settleStylesheet(await placedStylesheet(), "error");
  await failed;

  expect(factory).not.toHaveBeenCalled();
  expect(stylesheets()).toHaveLength(0);

  const loading = loadMdmark();
  settleStylesheet(await placedStylesheet());

  expect((await loading)["mount"]).toBe(mount);
  expect(stylesheets()).toHaveLength(1);
});

// CSS の読み込みが上限を超えた場合、URL・上限・設定のキーを含むエラーを送出し、後から読み込めてもスクリプトを実行しない（異常系）
test("test_load_mdmark_when_stylesheet_timeout", async () => {
  vi.useFakeTimers();
  holdStylesheets();
  const timeouts = document.createElement("meta");
  timeouts.name = "dev-docs-timeouts";
  timeouts.content = JSON.stringify({ apiSec: 120, mdmarkSec: 20 });
  document.head.append(timeouts);
  const factory = vi.fn(() => ({ mount: vi.fn() }));
  vi.doMock(MDMARK_URL, factory);
  const { loadMdmark } = await loadAdapter();
  const onFailed = vi.fn<(error: Error) => void>();

  void loadMdmark().catch(onFailed);
  await settleTasks();
  const link = defined(stylesheets()[0]);
  timeouts.remove();
  await vi.advanceTimersByTimeAsync(20_000 - 1);

  expect(onFailed).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(1);

  const message = onFailed.mock.calls[0]?.[0].message;
  expect(message).toContain(MDMARK_CSS);
  expect(message).toContain("20 秒");
  expect(message).toContain("timeouts.screen.mdmark_sec");
  expect(stylesheets()).toHaveLength(0);

  vi.useRealTimers();
  settleStylesheet(link);
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(factory).not.toHaveBeenCalled();
});

// スクリプトの読み込みが上限を超えた場合、URL を含むエラーを送出し、読み込めた後の呼び出しではモジュールを返却する（異常系）
test("test_load_mdmark_when_script_timeout", async () => {
  vi.useFakeTimers();
  const mount = vi.fn();
  let deliver = () => {};
  const delivered = new Promise<{ mount: typeof mount }>((resolve) => {
    deliver = () => {
      resolve({ mount });
    };
  });
  const factory = vi.fn(() => delivered);
  vi.doMock(MDMARK_URL, factory);
  const { loadMdmark } = await loadAdapter();
  const onFailed = vi.fn<(error: Error) => void>();

  void loadMdmark().catch(onFailed);
  await vi.advanceTimersByTimeAsync(DEFAULT_SCREEN_TIMEOUTS.mdmarkSec * 1000);

  expect(onFailed.mock.calls[0]?.[0].message).toContain(MDMARK_URL);

  vi.useRealTimers();
  deliver();

  expect((await loadMdmark())["mount"]).toBe(mount);
});

// 読み込み中の CSS がページにある場合、CSS を追加せずに、読み込みが終わるまで待つ（正常系）
test("test_load_mdmark_when_stylesheet_exists", async () => {
  holdStylesheets();
  const factory = vi.fn(() => ({ mount: vi.fn() }));
  vi.doMock(MDMARK_URL, factory);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = MDMARK_CSS;
  document.head.append(link);
  const { loadMdmark } = await loadAdapter();

  const loading = loadMdmark();
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(factory).not.toHaveBeenCalled();

  settleStylesheet(link);
  await loading;

  expect(factory).toHaveBeenCalledTimes(1);
  expect(stylesheets()).toHaveLength(1);
});

// 読み込み済みの CSS がページにある場合、待たずにスクリプトを実行する（正常系）
test("test_load_mdmark_when_stylesheet_loaded", async () => {
  holdStylesheets();
  const mount = vi.fn();
  const factory = vi.fn(() => ({ mount }));
  vi.doMock(MDMARK_URL, factory);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = MDMARK_CSS;
  document.head.append(link);
  settleStylesheet(link);
  const { loadMdmark } = await loadAdapter();

  const module = await loadMdmark();

  expect(module["mount"]).toBe(mount);
  expect(factory).toHaveBeenCalledTimes(1);
});
