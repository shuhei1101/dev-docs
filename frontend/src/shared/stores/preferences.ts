import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { legacyKeyStorage } from "@/shared/stores/legacy-key-storage";

/** 明暗（`auto` は OS の設定に従う）。Mantine の color scheme の値 */
export type ColorScheme = "auto" | "light" | "dark";

/** 文書の画面のサイドバーの幅（CSS px）。既定は 15rem */
export const SIDEBAR_WIDTH = { min: 192, max: 480, initial: 240 } as const;

/** サイドバーの幅を最小・最大の間に収める */
export const clampSidebarWidth = (width: number): number =>
  Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, Math.round(width)));

type PreferencesState = {
  colorScheme: ColorScheme;
  singleKeyShortcuts: boolean;
  sidebarOpen: boolean;
  sidebarWidth: number;
  setColorScheme: (value: ColorScheme) => void;
  setSingleKeyShortcuts: (value: boolean) => void;
  setSidebarOpen: (value: boolean) => void;
  setSidebarWidth: (value: number) => void;
};

/** ブラウザに保存する画面の設定（明暗・1 文字のショートカット・文書の画面のサイドバーの開閉と幅） */
export const usePreferencesStore = create<PreferencesState>()(
  persist(
    (set) => ({
      colorScheme: "auto",
      singleKeyShortcuts: true,
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_WIDTH.initial,
      setColorScheme: (value) => set({ colorScheme: value }),
      setSingleKeyShortcuts: (value) => set({ singleKeyShortcuts: value }),
      setSidebarOpen: (value) => set({ sidebarOpen: value }),
      setSidebarWidth: (value) =>
        set({ sidebarWidth: clampSidebarWidth(value) }),
    }),
    {
      name: "dev-docs:v1:shared:preferences",
      version: 2,
      // 明暗の「OS に従う」を `system` で保存していた版を `auto` に移す
      migrate: (persisted, version) => {
        const state = persisted as Omit<Partial<PreferencesState>, "colorScheme"> & { colorScheme?: string };
        if (version < 2 && state.colorScheme === "system") return { ...state, colorScheme: "auto" };
        return state;
      },
      storage: createJSONStorage(() =>
        legacyKeyStorage(() => localStorage, "dev-docs:preferences"),
      ),
    },
  ),
);
