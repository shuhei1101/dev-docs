import {
  ActionIcon,
  Alert,
  Badge,
  type CSSVariablesResolver,
  Button,
  Drawer,
  Input,
  Menu,
  Modal,
  Notification,
  Popover,
  Switch,
  Tooltip,
  createTheme,
  rem,
} from "@mantine/core";

// Node で直接 import する stylelint.config.mjs は @/ の別名を解決しないため、相対パスにする
import classes from "./theme.module.css";

/** メニュー・ダイアログ・パネルは動きを付けずに出す */
const NO_TRANSITION = { duration: 0 } as const;

/** ダイアログ・パネル・通知の閉じるボタンの読み上げの名前 */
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
  components: {
    // 淡い背景の中のリンクの文字も、背景と 4.5:1 の差を持つ濃さにする。
    // 緑の Alert はダークで 4.45:1 のため、リンクを追加する場合はダークの値も見直す（現在はリンクを持たない）
    Alert: Alert.extend({
      styles: { root: { "--mantine-color-anchor": "var(--mantine-color-alert-anchor)" } },
    }),
    Badge: Badge.extend({ classNames: { root: classes["badge"] } }),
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
    Notification: Notification.extend({ defaultProps: { closeButtonProps: CLOSE_BUTTON_PROPS } }),
    Popover: Popover.extend({ defaultProps: { transitionProps: NO_TRANSITION, shadow: "md" } }),
    Switch: Switch.extend({ classNames: { input: classes["switchInput"] } }),
    // アイコンだけのボタンのツールチップはホバーとフォーカスで出す
    Tooltip: Tooltip.extend({
      defaultProps: {
        withArrow: true,
        openDelay: 300,
        transitionProps: NO_TRANSITION,
        events: { hover: true, focus: true, touch: false },
      },
    }),
    // 入力欄の文字は、スマホで入力時に拡大されない 16px（md）にする
    Input: Input.extend({ styles: { input: { fontSize: "var(--mantine-font-size-md)" } } }),
  },
});

/** 補足の文字（dimmed）とエラーの文字（error）を、背景と 4.5:1 の差を持つ濃さにする（Mantine の既定は足りない） */
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {
    // トップバーの高さ。トップバーと、その下に留める要素（表の見出しの行・サイドパネル）が参照する
    "--mantine-topbar-height": rem(48),
    // 画面全体のスクロールの上端の余白
    "--mantine-scroll-padding-top": rem(96),
    // 画面の下に重なるパネルの高さ。狭い幅で横のパネルを開いている間は、パネルが実際の高さに上書きする
    "--mantine-bottom-panel-height": rem(0),
    // 画面の右に重なるパネルの幅。広い幅で横のパネルを開いている間は、パネルが実際の幅に上書きする
    "--mantine-side-panel-width": rem(0),
  },
  light: {
    "--mantine-color-dimmed": "var(--mantine-color-gray-7)",
    "--mantine-color-error": "var(--mantine-color-red-9)",
    "--mantine-color-alert-anchor": "var(--mantine-color-blue-9)",
  },
  dark: {
    "--mantine-color-dimmed": "var(--mantine-color-dark-1)",
    "--mantine-color-error": "var(--mantine-color-red-4)",
    "--mantine-color-alert-anchor": "var(--mantine-color-anchor)",
  },
});
