import { beforeEach, expect, test, vi } from "vitest";

import { preferencesColorSchemeManager } from "@/shared/stores/color-scheme-manager";
import { usePreferencesStore } from "@/shared/stores/preferences";

beforeEach(() => {
  usePreferencesStore.getState().setColorScheme("auto");
});

// 配色を設定すると利用者の設定に保存し、その配色を返却する（正常系）
test("test_preferences_color_scheme_manager", () => {
  const manager = preferencesColorSchemeManager();

  manager.set("dark");

  expect(usePreferencesStore.getState().colorScheme).toBe("dark");
  expect(manager.get("auto")).toBe("dark");
});

// 配色の変化のみを通知し、ほかの設定の変化を通知しない（正常系）
test("test_preferences_color_scheme_manager_when_subscribed", () => {
  const manager = preferencesColorSchemeManager();
  const onUpdate = vi.fn();
  manager.subscribe(onUpdate);

  usePreferencesStore.getState().setColorScheme("light");
  usePreferencesStore.getState().setSingleKeyShortcuts(false);
  manager.unsubscribe();

  expect(onUpdate).toHaveBeenCalledTimes(1);
  expect(onUpdate).toHaveBeenCalledWith("light");
});

// 配色の設定を削除すると、自動に戻す（正常系）
test("test_preferences_color_scheme_manager_when_cleared", () => {
  const manager = preferencesColorSchemeManager();
  manager.set("dark");

  manager.clear();

  expect(usePreferencesStore.getState().colorScheme).toBe("auto");
});
