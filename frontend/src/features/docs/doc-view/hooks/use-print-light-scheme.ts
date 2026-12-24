import { useEffect } from "react";

/** Mantine が明暗ごとの CSS 変数の値を決める `<html>` の属性 */
const COLOR_SCHEME_ATTRIBUTE = "data-mantine-color-scheme";

/**
 * 印刷・PDF 保存の間のみ、画面をライトの配色にする。
 * 紙面は `beforeprint` の処理の直後に作成されるため、再描画を待たずに属性を書き換える
 */
export const usePrintLightScheme = (): void => {
  useEffect(() => {
    const root = document.documentElement;
    let previous: string | null = null;
    const toLight = () => {
      const current = root.getAttribute(COLOR_SCHEME_ATTRIBUTE);
      if (current === null || current === "light") return;
      previous = current;
      root.setAttribute(COLOR_SCHEME_ATTRIBUTE, "light");
    };
    const restore = () => {
      if (previous === null) return;
      root.setAttribute(COLOR_SCHEME_ATTRIBUTE, previous);
      previous = null;
    };
    window.addEventListener("beforeprint", toLight);
    window.addEventListener("afterprint", restore);
    return () => {
      restore();
      window.removeEventListener("beforeprint", toLight);
      window.removeEventListener("afterprint", restore);
    };
  }, []);
};
