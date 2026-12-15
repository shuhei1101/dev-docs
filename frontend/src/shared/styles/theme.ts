import {
  ActionIcon,
  type CSSVariablesResolver,
  Button,
  DEFAULT_THEME,
  type DefaultMantineSize,
  Drawer,
  Menu,
  Modal,
  Popover,
  Tooltip,
  createTheme,
  rem,
} from "@mantine/core";

/** 余白の大きさ。Mantine の既定（xs〜xl）に、アイコンと文言・補足の行の間に使う xxs を加える */
type Spacing = "xxs" | DefaultMantineSize;

declare module "@mantine/core" {
  // 型の拡張は interface の宣言のマージでだけ記載できる
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions
  export interface MantineThemeSizesOverride {
    spacing: Record<Spacing, string>;
  }
}

/** メニュー・ダイアログ・パネルは動きを付けずに出す */
const NO_TRANSITION = { duration: 0 } as const;

/** ダイアログ・パネルの閉じるボタンの読み上げの名前 */
const CLOSE_BUTTON_PROPS = { "aria-label": "閉じる" } as const;

/**
 * ダイアログ・パネルの見出しの行（header 要素）を landmark にしない。
 * 中身の section が role="dialog" を持つため、header がトップバーと並ぶ 2 つ目の banner になる
 */
const HEADER_NOT_LANDMARK = { header: { role: "none" } } as const;

/** 画面全体のテーマ（デザイン方針の「開発者ツール」） */
export const theme = createTheme({
  primaryColor: "blue",
  // 白い文字を載せる塗りとリンクの文字が背景と 4.5:1 の差を持つ濃さ
  primaryShade: 8,
  defaultRadius: "sm",
  cursorType: "pointer",
  fontFamily:
    'ui-sans-serif, system-ui, "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", sans-serif',
  fontFamilyMonospace: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace',
  headings: { fontWeight: "600" },
  spacing: { ...DEFAULT_THEME.spacing, xxs: rem(4) },
  components: {
    Button: Button.extend({ defaultProps: { size: "xs", variant: "default" } }),
    ActionIcon: ActionIcon.extend({
      defaultProps: { size: "lg", variant: "subtle", color: "gray" },
    }),
    Menu: Menu.extend({
      defaultProps: { transitionProps: NO_TRANSITION, shadow: "md", position: "bottom-start" },
    }),
    Modal: Modal.extend({
      defaultProps: {
        transitionProps: NO_TRANSITION,
        closeButtonProps: CLOSE_BUTTON_PROPS,
        attributes: HEADER_NOT_LANDMARK,
      },
    }),
    Drawer: Drawer.extend({
      defaultProps: {
        transitionProps: NO_TRANSITION,
        closeButtonProps: CLOSE_BUTTON_PROPS,
        attributes: HEADER_NOT_LANDMARK,
      },
    }),
    Popover: Popover.extend({ defaultProps: { transitionProps: NO_TRANSITION, shadow: "md" } }),
    Tooltip: Tooltip.extend({
      defaultProps: { withArrow: true, openDelay: 300, transitionProps: NO_TRANSITION },
    }),
  },
});

/** 補足の文字（dimmed）を、背景と 4.5:1 の差を持つ濃さにする（Mantine の既定は足りない） */
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: { "--mantine-color-dimmed": "var(--mantine-color-gray-7)" },
  dark: { "--mantine-color-dimmed": "var(--mantine-color-dark-1)" },
});
