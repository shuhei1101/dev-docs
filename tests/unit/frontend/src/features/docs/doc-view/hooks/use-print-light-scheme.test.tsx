import { render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, test } from "vitest";

import { AppThemeProvider } from "@/app/providers";
import { usePrintLightScheme } from "@/features/docs/doc-view/hooks/use-print-light-scheme";
import { usePreferencesStore } from "@/shared/stores/preferences";

const schemeOf = () => document.documentElement.getAttribute("data-mantine-color-scheme");
const print = (type: "beforeprint" | "afterprint") => {
  window.dispatchEvent(new Event(type));
};

const renderWithScheme = (scheme: "light" | "dark") =>
  renderHook(() => usePrintLightScheme(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AppThemeProvider forceColorScheme={scheme}>{children}</AppThemeProvider>
    ),
  });

beforeEach(() => {
  usePreferencesStore.setState({ colorScheme: "dark" });
});

// ダークの画面の印刷の間のみライトにし、保存した明暗を変えない（正常系）
test("test_use_print_light_scheme", () => {
  // 準備
  renderWithScheme("dark");
  expect(schemeOf()).toBe("dark");
  // 実行・検証
  print("beforeprint");
  expect(schemeOf()).toBe("light");
  print("afterprint");
  expect(schemeOf()).toBe("dark");
  expect(usePreferencesStore.getState().colorScheme).toBe("dark");
});

// ライトの画面は、印刷の前後もライトのままにする（正常系）
test("test_use_print_light_scheme_when_light", () => {
  // 準備
  renderWithScheme("light");
  // 実行・検証
  print("beforeprint");
  expect(schemeOf()).toBe("light");
  print("afterprint");
  expect(schemeOf()).toBe("light");
});

// beforeprint が続けて発火しても、印刷の前の明暗に戻す（正常系）
test("test_use_print_light_scheme_when_repeated", () => {
  // 準備
  renderWithScheme("dark");
  // 実行
  print("beforeprint");
  print("beforeprint");
  print("afterprint");
  // 検証
  expect(schemeOf()).toBe("dark");
});

// 印刷の途中で画面を離れたら明暗を戻し、以降の印刷では切り替えない（正常系）
test("test_use_print_light_scheme_when_unmounted", () => {
  // 準備
  const Page = () => {
    usePrintLightScheme();
    return null;
  };
  const { rerender } = render(<AppThemeProvider forceColorScheme="dark"><Page /></AppThemeProvider>);
  print("beforeprint");
  expect(schemeOf()).toBe("light");
  // 実行・検証
  rerender(<AppThemeProvider forceColorScheme="dark">{null}</AppThemeProvider>);
  expect(schemeOf()).toBe("dark");
  print("beforeprint");
  expect(schemeOf()).toBe("dark");
});
