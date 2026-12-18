import { afterEach, beforeEach, expect, test, vi } from "vitest";

const MDMARK_URL = "https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@develop/dist/index.js";
const MDMARK_CSS = "https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@develop/dist/index.css";

const loadAdapter = async () => {
  vi.resetModules();
  return import("@/shared/adapters/mdmark");
};

beforeEach(() => {
  vi.resetModules();
  vi.doUnmock(MDMARK_URL);
});

afterEach(() => {
  document.head.replaceChildren();
});

test("test_mdmark_urls", async () => {
  const { mdmarkUrls } = await loadAdapter();
  const doc = document.implementation.createHTMLDocument();
  const meta = doc.createElement("meta");
  meta.name = "mdmark-version";
  meta.content = "v0.13.0";
  doc.head.append(meta);

  expect(mdmarkUrls(doc)).toEqual({
    js: "https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@v0.13.0/dist/index.js",
    css: "https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@v0.13.0/dist/index.css",
  });
});

test("test_mdmark_urls_when_meta_missing", async () => {
  const { mdmarkUrls } = await loadAdapter();

  expect(mdmarkUrls(document.implementation.createHTMLDocument()).js).toBe(MDMARK_URL);
});

test("test_load_mdmark", async () => {
  const mount = vi.fn();
  const factory = vi.fn(() => ({ mount }));
  vi.doMock(MDMARK_URL, factory);
  const { loadMdmark } = await loadAdapter();

  const first = await loadMdmark();
  const second = await loadMdmark();

  expect(factory).toHaveBeenCalledTimes(1);
  expect(document.head.querySelectorAll(`link[rel="stylesheet"][href="${MDMARK_CSS}"]`)).toHaveLength(1);
  expect(first).toBe(second);
  expect(first["mount"]).toBe(mount);
});

test("test_load_mdmark_when_failed", async () => {
  const mount = vi.fn();
  let calls = 0;
  vi.doMock(MDMARK_URL, () => {
    calls += 1;
    if (calls === 1) throw new Error("load failed");
    return { mount };
  });
  const { loadMdmark } = await loadAdapter();

  await expect(loadMdmark()).rejects.toThrow();
  const module = await loadMdmark();

  expect(module["mount"]).toBe(mount);
  expect(calls).toBe(2);
});
