import { useMantineColorScheme } from "@mantine/core";

import type { ColorScheme } from "@/shared/stores/preferences";

/** 明暗のボタンを押すたびに、OS に従う → ライト → ダーク → OS に従う の順に切り替える */
const NEXT_SCHEME = {
  auto: "light",
  light: "dark",
  dark: "auto",
} as const satisfies Record<ColorScheme, ColorScheme>;

/** 今の明暗と、次の明暗へ切り替える関数 */
export const useColorSchemeToggle = (): { colorScheme: ColorScheme; toggle: () => void } => {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  return { colorScheme, toggle: () => setColorScheme(NEXT_SCHEME[colorScheme]) };
};
