import type { MantineColorSchemeManager } from "@mantine/core";

import { usePreferencesStore } from "@/shared/stores/preferences";

/**
 * Mantine の明暗を、画面の設定（`usePreferencesStore` の `colorScheme`）に保存する。
 * Mantine の `localStorageColorSchemeManager` は、別のキーに保存して設定と二重になるため使用しない
 */
export const preferencesColorSchemeManager = (): MantineColorSchemeManager => {
  let unsubscribe: (() => void) | null = null;
  return {
    get: (defaultValue) => usePreferencesStore.getState().colorScheme ?? defaultValue,
    set: (value) => usePreferencesStore.getState().setColorScheme(value),
    subscribe: (onUpdate) => {
      unsubscribe = usePreferencesStore.subscribe((state, previous) => {
        if (state.colorScheme !== previous.colorScheme) onUpdate(state.colorScheme);
      });
    },
    unsubscribe: () => {
      unsubscribe?.();
      unsubscribe = null;
    },
    clear: () => usePreferencesStore.getState().setColorScheme("auto"),
  };
};
