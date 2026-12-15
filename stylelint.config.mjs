/** CSS Modules と index.css の検査（色・大きさは Mantine の CSS 変数と rem() で記載する） */
export default {
  extends: ["stylelint-config-standard"],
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
    "unit-disallowed-list": [
      ["px"],
      { ignoreFunctions: ["rem"], message: "大きさは rem() か --mantine-* の CSS 変数で指定する" },
    ],
  },
};
