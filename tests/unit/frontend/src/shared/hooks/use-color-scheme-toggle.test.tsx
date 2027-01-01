import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, test } from "vitest";

import { AppThemeProvider } from "@/app/providers";
import { useColorSchemeToggle } from "@/shared/hooks/use-color-scheme-toggle";
import { usePreferencesStore } from "@/shared/stores/preferences";

const wrapper = ({ children }: { children: ReactNode }) => <AppThemeProvider>{children}</AppThemeProvider>;

beforeEach(() => {
  usePreferencesStore.getState().setColorScheme("auto");
});

// 切り替えるたびに、自動・ライト・ダークの順に配色を変えて保存する（正常系）
test("test_use_color_scheme_toggle", () => {
  const { result } = renderHook(() => useColorSchemeToggle(), { wrapper });
  expect(result.current.colorScheme).toBe("auto");

  const seen = ["light", "dark", "auto"].map(() => {
    act(() => result.current.toggle());
    return [result.current.colorScheme, usePreferencesStore.getState().colorScheme];
  });

  expect(seen).toEqual([
    ["light", "light"],
    ["dark", "dark"],
    ["auto", "auto"],
  ]);
});
