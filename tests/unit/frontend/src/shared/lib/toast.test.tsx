import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { AppThemeProvider } from "@/app/providers";
import { toast } from "@/shared/lib/toast";

const renderNotifications = () => render(<AppThemeProvider>{null}</AppThemeProvider>);

test("test_toast_success", async () => {
  renderNotifications();

  act(() => toast.success("保存しました。"));

  expect(await screen.findByText("保存しました。")).toBeInTheDocument();
});

test("test_toast_when_action", async () => {
  renderNotifications();
  const onClick = vi.fn();

  act(() => toast.info("コメントを削除しました。", { action: { label: "元に戻す", onClick } }));
  await userEvent.click(await screen.findByRole("button", { name: "元に戻す" }));

  expect(onClick).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByText("コメントを削除しました。")).not.toBeInTheDocument());
});
