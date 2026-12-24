import { Textarea } from "@mantine/core";
import { screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { FieldLabel } from "@/shared/components/field-label";
import { renderWithTheme } from "@tests/helpers/render";

test("test_field_label", () => {
  renderWithTheme(
    <>
      <Textarea label={<FieldLabel label="設定ファイル" required />} />
      <Textarea label={<FieldLabel label="書き込みの範囲" required={false} />} />
    </>,
  );

  expect(screen.getByRole("textbox", { name: /^設定ファイル\s*必須$/ })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: /^書き込みの範囲\s*任意$/ })).toBeInTheDocument();
});
