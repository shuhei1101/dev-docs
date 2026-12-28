import "@testing-library/jest-dom/vitest";

import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";

import { MDMARK_VERSION_META } from "@/shared/adapters/mdmark";
import { installStylesheetLinks, releaseStylesheets } from "@/testing/stylesheet-links";

// 端末の負荷が高いときも、画面の更新を待てる長さにする
configure({ asyncUtilTimeout: 10_000 });

// jsdom は相対 URL の fetch を解けないため、画面のオリジンの絶対 URL に変換する
const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) =>
  originalFetch(
    typeof input === "string" && input.startsWith("/")
      ? new URL(input, window.location.origin)
      : input,
    init,
  );

// jsdom に無い API
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
  onchange: null,
})) as typeof window.matchMedia;
window.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
} as unknown as typeof IntersectionObserver;
Element.prototype.scrollIntoView ??= () => {};

// jsdom は外部のスタイルシートを読み込まないため、完了を再現する
installStylesheetLinks();

// vi.mock に指定する URL は変数にできないため、読み込み先を develop に固定する
beforeEach(() => {
  if (document.head.querySelector(`meta[name="${MDMARK_VERSION_META}"]`)) return;
  const meta = document.createElement("meta");
  meta.name = MDMARK_VERSION_META;
  meta.content = "develop";
  document.head.append(meta);
});

afterEach(() => {
  cleanup();
  releaseStylesheets();
  window.localStorage.clear();
  window.sessionStorage.clear();
});
