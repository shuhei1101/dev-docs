import { expect, test } from "vitest";

import { cssVariablesResolver, theme } from "@/shared/styles/theme";

test("test_css_variables_resolver", () => {
  const variables = cssVariablesResolver(theme as never);

  expect(variables.light["--mantine-color-dimmed"]).toBe("var(--mantine-color-gray-7)");
  expect(variables.dark["--mantine-color-dimmed"]).toBe("var(--mantine-color-dark-1)");
});
