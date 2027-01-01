import { rem } from "@mantine/core";
import { expect, test } from "vitest";

import { cssVariablesResolver, theme } from "@/shared/styles/theme";

// トップバーの高さと、補足の文字の色を、色は配色ごとに指定する（正常系）
test("test_css_variables_resolver", () => {
  const variables = cssVariablesResolver(theme as never);

  expect(variables.variables["--mantine-topbar-height"]).toBe(rem(48));
  expect(variables.light["--mantine-color-dimmed"]).toBe("var(--mantine-color-gray-7)");
  expect(variables.dark["--mantine-color-dimmed"]).toBe("var(--mantine-color-dark-1)");
});

// エラーの文字の色を、配色ごとに指定する（正常系）
test("test_css_variables_resolver_when_error", () => {
  const variables = cssVariablesResolver(theme as never);

  expect(variables.light["--mantine-color-error"]).toBe("var(--mantine-color-red-9)");
  expect(variables.dark["--mantine-color-error"]).toBe("var(--mantine-color-red-4)");
});

// アラートの中のリンクの色を、配色ごとに指定する（正常系）
test("test_css_variables_resolver_when_alert_anchor", () => {
  const variables = cssVariablesResolver(theme as never);

  expect(variables.light["--mantine-color-alert-anchor"]).toBe("var(--mantine-color-blue-9)");
  expect(variables.dark["--mantine-color-alert-anchor"]).toBe("var(--mantine-color-anchor)");
});

// スクロールの上の余白を指定し、画面に重なるパネルの高さと幅を 0 にする（正常系）
test("test_css_variables_resolver_when_scroll_padding", () => {
  const variables = cssVariablesResolver(theme as never);

  expect(variables.variables["--mantine-scroll-padding-top"]).toBe(rem(96));
  expect(variables.variables["--mantine-bottom-panel-height"]).toBe(rem(0));
  expect(variables.variables["--mantine-side-panel-width"]).toBe(rem(0));
});
