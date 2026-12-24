/** 配置された `<link rel="stylesheet">` を自動で完了させるか */
let automatic = true;

/** `<link>` に `sheet` を持たせて、`load` か `error` を発生させる（ブラウザは `error` の場合も `sheet` を持つ） */
export const settleStylesheet = (
  link: HTMLLinkElement,
  result: "load" | "error" = "load",
): void => {
  Object.defineProperty(link, "sheet", { configurable: true, value: new CSSStyleSheet() });
  link.dispatchEvent(new Event(result));
};

const isStylesheet = (node: Node): node is HTMLLinkElement =>
  node instanceof HTMLLinkElement && node.rel === "stylesheet";

/** `document.head` に配置された `<link rel="stylesheet">` を監視し、自動で完了させる */
export const installStylesheetLinks = (): void => {
  new MutationObserver((records) => {
    if (!automatic) return;
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (isStylesheet(node)) settleStylesheet(node);
      }
    }
  }).observe(document.head, { childList: true });
};

/** 配置された `<link>` を自動で完了させない状態にする */
export const holdStylesheets = (): void => {
  automatic = false;
};

/** 配置された `<link>` を自動で完了させる状態に戻す */
export const releaseStylesheets = (): void => {
  automatic = true;
};
