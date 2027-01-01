import { screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { ShortcutDialog } from "@/shared/components/shortcut-dialog/shortcut-dialog";
import { renderWithTheme } from "@tests/helpers/render";

// 1 文字のショートカットが無効の場合、一覧に 1 文字のキーを出さない（正常系）
test("test_shortcut_dialog", () => {
  renderWithTheme(<ShortcutDialog open onOpenChange={vi.fn()} screen="doc-view" singleKey={false} />);

  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("Ctrl");
  expect(dialog.textContent).not.toContain("/");
  expect(dialog.textContent).not.toContain("?");
});
