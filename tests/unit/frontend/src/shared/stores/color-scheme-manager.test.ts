import { beforeEach, expect, test, vi } from "vitest";

import { preferencesColorSchemeManager } from "@/shared/stores/color-scheme-manager";
import { usePreferencesStore } from "@/shared/stores/preferences";

beforeEach(() => {
  usePreferencesStore.getState().setColorScheme("auto");
});

test("test_preferences_color_scheme_manager", () => {
  const manager = preferencesColorSchemeManager();

  manager.set("dark");

  expect(usePreferencesStore.getState().colorScheme).toBe("dark");
  expect(manager.get("auto")).toBe("dark");
});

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

test("test_preferences_color_scheme_manager_when_cleared", () => {
  const manager = preferencesColorSchemeManager();
  manager.set("dark");

  manager.clear();

  expect(usePreferencesStore.getState().colorScheme).toBe("auto");
});
