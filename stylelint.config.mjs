import { mkdirSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_THEME,
  convertCssVariables,
  defaultCssVariablesResolver,
  mergeMantineTheme,
} from "@mantine/core";

// テーマが import する CSS Modules は Node で読み込めないため、空のモジュールに置き換えてからテーマを読み込む
registerHooks({
  load: (url, context, nextLoad) =>
    url.endsWith(".module.css")
      ? { format: "module", source: "export default {};", shortCircuit: true }
      : nextLoad(url, context),
});
const { cssVariablesResolver, theme } = await import("./frontend/src/shared/styles/theme.ts");

const ROOT = dirname(fileURLToPath(import.meta.url));

/** テーマから Mantine が生成する CSS 変数を書き出したファイル（無い CSS 変数の参照の検査に使用する） */
const THEME_VARIABLES = join(ROOT, "tmp/stylelint/theme-variables.css");

const writeThemeVariables = () => {
  const merged = mergeMantineTheme(DEFAULT_THEME, theme);
  const base = defaultCssVariablesResolver(merged);
  const own = cssVariablesResolver(merged);
  const css = convertCssVariables(
    {
      variables: { ...base.variables, ...own.variables },
      light: { ...base.light, ...own.light },
      dark: { ...base.dark, ...own.dark },
    },
    ":root",
  );
  mkdirSync(dirname(THEME_VARIABLES), { recursive: true });
  writeFileSync(THEME_VARIABLES, css);
};

writeThemeVariables();

/** CSS Modules と index.css の検査（色・大きさ・フォントは Mantine の CSS 変数と rem() で記載する） */
export default {
  extends: ["stylelint-config-standard"],
  referenceFiles: [THEME_VARIABLES, join(ROOT, "node_modules/@mantine/core/styles.css")],
  rules: {
    // postcss-preset-mantine の @mixin（hover・smaller-than など）
    "at-rule-no-unknown": [true, { ignoreAtRules: ["mixin"] }],
    "at-rule-prelude-no-invalid": [true, { ignoreAtRules: ["mixin"] }],
    // CSS Modules のクラスは JavaScript から classes.camelCase で参照する。mdmark の部品のクラスは kebab-case
    "selector-class-pattern": [
      "^[a-z][a-zA-Z0-9]*(-[a-z0-9]+)*$",
      { message: "クラスは camelCase（CSS Modules）か kebab-case（mdmark の部品）で記載する" },
    ],
    // postcss-simple-vars のブレークポイント（$mantine-breakpoint-sm）を media の条件に使用する
    "media-query-no-invalid": null,
    "color-no-hex": [true, { message: "色は --mantine-* の CSS 変数で指定する" }],
    "color-named": ["never", { message: "色は --mantine-* の CSS 変数で指定する" }],
    "function-disallowed-list": [
      ["rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color"],
      { message: "色は --mantine-* の CSS 変数で指定する" },
    ],
    "unit-disallowed-list": [
      ["px"],
      { ignoreFunctions: ["rem", "em"], message: "大きさは rem() か --mantine-* の CSS 変数で指定する" },
    ],
    "declaration-property-value-allowed-list": [
      { "font-family": ["/^var\\(--mantine-font-family/", "inherit"] },
      { message: "フォントは --mantine-font-family で始まる CSS 変数で指定する" },
    ],
    "no-unknown-custom-properties": true,
  },
};
