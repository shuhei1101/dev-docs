import js from "@eslint/js";
import boundaries from "eslint-plugin-boundaries";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const SRC = "frontend/src";

/** 余白の style props（Mantine の `m`・`p` の系統と `gap`） */
const SPACING_PROPS = "/^([mp][tbrlxy]?|[mp][se]|gap|rowGap|columnGap)$/";

/** enum の宣言を止める規則 */
const ENUM_RESTRICTION = { selector: "TSEnumDeclaration", message: "enum は使用しない" };

/** `cursorType` に `pointer` を指定していないテーマを止める規則 */
const CURSOR_TYPE_RESTRICTION = {
  selector:
    "CallExpression[callee.name='createTheme'] > ObjectExpression:not(:has(> Property[key.name='cursorType'][value.value='pointer']))",
  message: 'テーマに cursorType: "pointer" を指定する',
};

/** 値の直書きを止める Mantine のスタイルの規則（余白はテーマのキー、色・大きさは CSS Modules） */
const MANTINE_STYLE_RESTRICTIONS = [
  {
    selector: `JSXAttribute[name.name=${SPACING_PROPS}] > JSXExpressionContainer > Literal`,
    message: "余白の style props はテーマのキー（xs〜xl）で指定する",
  },
  {
    selector: `JSXAttribute[name.name=${SPACING_PROPS}] > Literal:not([value=/^(xs|sm|md|lg|xl)$/])`,
    message: "余白の style props はテーマのキー（xs〜xl）で指定する",
  },
  {
    selector: "JSXAttribute[name.name=/^(fw|ff|fz|lh|ta|tt|td|fs|w|h|miw|maw|mih|mah|bg|bd|pos|top|left|right|bottom|inset|display|opacity)$/]",
    message: "余白と c 以外の style props は使用せず、CSS Modules に記載する",
  },
  {
    selector: "JSXAttribute[name.name='c'] Literal:not([value=/^(dimmed|bright|red|green|yellow|blue|gray)$/])",
    message: "文字の色はテーマの色の名前（dimmed など）で指定する",
  },
  {
    selector: "JSXAttribute[name.name='style'] Literal[value=/(-?\\d+(\\.\\d+)?px|#[0-9a-fA-F]{3,8}\\b)/]",
    message: "style に px・16 進の色を直書きしない。rem() と CSS 変数を使用する",
  },
];

/** `test`・`it` に続けて、テストを定義するメソッド */
const TEST_METHODS = ["each", "for", "only", "skip", "fixme"];

/** 呼び出しの対象が `test`・`it` か、そのテストを定義するメソッドか */
const isTestCallee = (callee) => {
  if (callee.type === "CallExpression") return isTestCallee(callee.callee);
  if (callee.type === "TaggedTemplateExpression") return isTestCallee(callee.tag);
  if (callee.type === "MemberExpression") {
    return TEST_METHODS.includes(callee.property.name) && isTestCallee(callee.object);
  }
  return callee.type === "Identifier" && ["test", "it"].includes(callee.name);
};

/** テストの定義か（`test.skip(条件, 理由)` のように、テストの関数を持たない呼び出しは含めない） */
const isTestDefinition = (node) =>
  node.type === "CallExpression" &&
  isTestCallee(node.callee) &&
  node.arguments.slice(1).some(({ type }) => type === "ArrowFunctionExpression" || type === "FunctionExpression");

/** 直前の行に、（正常系）か（異常系）で終わるコメントが無いテストを止める規則 */
const testComment = {
  meta: {
    type: "suggestion",
    schema: [],
    messages: { missing: "テストの直前に、条件と期待する結果を含み（正常系）か（異常系）で終わるコメントを記載する" },
  },
  create: (context) => ({
    ExpressionStatement: (node) => {
      if (!isTestDefinition(node.expression)) return;
      const comment = context.sourceCode.getCommentsBefore(node).at(-1);
      if (comment?.loc.end.line === node.loc.start.line - 1 && /（(正常系|異常系)）\s*$/.test(comment.value)) return;
      context.report({ node, messageId: "missing" });
    },
  }),
};

export default tseslint.config(
  {
    ignores: [
      "src/dev_docs/screen/**",
      "frontend/src/shared/api/generated/**",
      "frontend/src/route-tree.gen.ts",
      "node_modules/**",
      "tmp/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    // 画面と画面のテストは frontend/tsconfig.json の型情報で検査する
    languageOptions: {
      parserOptions: { project: "./frontend/tsconfig.json", tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: [
      "frontend/**/*.{ts,tsx}",
      "tests/unit/frontend/**/*.{ts,tsx}",
      "tests/integration/frontend/**/*.{ts,tsx}",
    ],
    languageOptions: {
      globals: { ...globals.browser },
    },
    plugins: {
      "react-hooks": reactHooks,
      "jsx-a11y": jsxA11y,
      boundaries,
    },
    settings: {
      "boundaries/elements": [
        { type: "app", pattern: `${SRC}/app/**` },
        { type: "routes", pattern: `${SRC}/routes/**` },
        { type: "features", pattern: `${SRC}/features/**` },
        { type: "shared", pattern: `${SRC}/shared/**` },
        { type: "testing", pattern: `${SRC}/testing/**` },
      ],
      "boundaries/include": [`${SRC}/**`],
      "import/resolver": { typescript: { project: "frontend/tsconfig.json" } },
    },
    rules: {
      ...reactHooks.configs["recommended-latest"].rules,
      "jsx-a11y/tabindex-no-positive": "error",
      "jsx-a11y/no-noninteractive-tabindex": "error",
      "jsx-a11y/interactive-supports-focus": "error",
      "jsx-a11y/click-events-have-key-events": "error",
      "jsx-a11y/no-autofocus": "error",
      "jsx-a11y/alt-text": "error",
      "jsx-a11y/anchor-is-valid": "error",
      "jsx-a11y/label-has-associated-control": "error",
      "jsx-a11y/no-static-element-interactions": "error",
      "boundaries/dependencies": [
        "error",
        {
          default: "allow",
          policies: [
            {
              from: { element: { type: "shared" } },
              disallow: {
                to: {
                  element: { types: { anyOf: ["app", "routes", "features"] } },
                },
              },
            },
            {
              from: { element: { type: "features" } },
              disallow: {
                to: { element: { types: { anyOf: ["app", "routes"] } } },
              },
            },
            {
              from: { element: { type: "testing" } },
              disallow: {
                to: {
                  element: { types: { anyOf: ["app", "routes", "features"] } },
                },
              },
            },
          ],
        },
      ],
      complexity: ["error", 15],
      "func-style": ["error", "expression"],
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        { assertionStyle: "as", objectLiteralTypeAssertions: "never" },
      ],
      "no-restricted-syntax": [
        "error",
        ENUM_RESTRICTION,
        ...MANTINE_STYLE_RESTRICTIONS,
      ],
    },
  },
  {
    // テーマは値を直に記載するため、値の直書きの規則の代わりに cursorType を検査する
    files: [`${SRC}/shared/styles/theme.ts`],
    rules: { "no-restricted-syntax": ["error", ENUM_RESTRICTION, CURSOR_TYPE_RESTRICTION] },
  },
  {
    // 単体テストは記載方法を変えずに合格させる（func-style は frontend の実装コードにだけ適用する）
    files: ["tests/unit/frontend/**/*.{ts,tsx}"],
    rules: { "func-style": "off" },
  },
  {
    files: ["tests/unit/frontend/**/*.{ts,tsx}", "tests/integration/frontend/**/*.ts"],
    plugins: { local: { rules: { "test-comment": testComment } } },
    rules: { "local/test-comment": "error" },
  },
  {
    files: ["frontend/*.ts", "tests/integration/frontend/*.ts", "eslint.config.js"],
    languageOptions: { globals: globals.node },
  },
  {
    // frontend/tsconfig.json の対象に無い設定ファイルは、型情報つきの規則の対象から除外する
    files: ["**/*.{js,mjs}", "frontend/*.ts", "frontend/.storybook/*.{ts,tsx}"],
    ...tseslint.configs.disableTypeChecked,
  },
);
