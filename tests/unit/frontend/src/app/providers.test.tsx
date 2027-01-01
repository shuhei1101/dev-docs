import { render } from "@testing-library/react";
import { expect, test } from "vitest";

import { AppThemeProvider } from "@/app/providers";

// ルート要素の mdmark テーマのクラスを、切り替えた配色に合わせて置き換える（正常系）
test("test_app_theme_provider", () => {
  const root = document.documentElement.classList;
  const { rerender } = render(<AppThemeProvider forceColorScheme="dark">本文</AppThemeProvider>);

  expect(root.contains("mdmark-theme-dark")).toBe(true);

  rerender(<AppThemeProvider forceColorScheme="light">本文</AppThemeProvider>);

  expect(root.contains("mdmark-theme-light")).toBe(true);
  expect(root.contains("mdmark-theme-dark")).toBe(false);
});
