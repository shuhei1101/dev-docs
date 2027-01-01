import type { StorybookConfig } from "@storybook/react-vite";

/** カタログに載せ、起動時に依存を走査するストーリー（Vite の root からの glob） */
const STORY_GLOB = "src/**/*.stories.@(ts|tsx)";

const config: StorybookConfig = {
  stories: [`../${STORY_GLOB}`],
  addons: [
    "@storybook/addon-a11y",
    "msw-storybook-addon",
  ],
  framework: "@storybook/react-vite",
  staticDirs: ["./public"],
  viteFinal: (viteConfig) => ({
    ...viteConfig,
    // Storybook が走査の起点に指定するストーリーのパスは、実行したフォルダが基準のため、Vite の root（frontend/）からは見つからない。
    // 起動時に見つからない依存は、ストーリーを初めて開いた時点で追加され、開いている全ての画面が再読み込みされる
    optimizeDeps: {
      ...viteConfig.optimizeDeps,
      entries: [STORY_GLOB, viteConfig.optimizeDeps?.entries ?? []].flat(),
    },
    // 画面の配信用のビルド設定（出力先・ルート生成）は Storybook に持ち込まない
    plugins: (viteConfig.plugins ?? []).filter(
      (plugin) =>
        !(
          plugin &&
          "name" in plugin &&
          String(plugin.name).includes("tanstack-router")
        ),
    ),
  }),
};

export default config;
