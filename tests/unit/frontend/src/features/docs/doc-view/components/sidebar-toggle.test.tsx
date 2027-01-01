import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { SidebarToggle } from "@/features/docs/doc-view/components/sidebar-toggle";
import { renderWithTheme } from "@tests/helpers/render";

// サイドバーを開いている場合、閉じるボタンを出し、押すと閉じることを通知する（正常系）
test("test_sidebar_toggle", async () => {
  const onOpenChange = vi.fn();
  renderWithTheme(<SidebarToggle open onOpenChange={onOpenChange} />);

  const button = screen.getByRole("button", { name: "サイドバーを閉じる" });
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(button).toHaveAttribute("aria-controls", "doc-sidebar");
  await userEvent.click(button);

  expect(onOpenChange).toHaveBeenCalledWith(false);
});

// サイドバーを閉じている場合、開くボタンを出し、制御する対象を指さず、押すと開くことを通知する（正常系）
test("test_sidebar_toggle_when_closed", async () => {
  const onOpenChange = vi.fn();
  renderWithTheme(<SidebarToggle open={false} onOpenChange={onOpenChange} />);

  const button = screen.getByRole("button", { name: "サイドバーを開く" });
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(button).not.toHaveAttribute("aria-controls");
  await userEvent.click(button);

  expect(onOpenChange).toHaveBeenCalledWith(true);
});
