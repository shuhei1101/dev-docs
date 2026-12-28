import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { FetchFailedAlert } from "@/shared/components/fetch-failed-alert";
import { AppError, NoResponseError } from "@/shared/core/app-error";
import { renderWithTheme } from "@tests/helpers/render";

// 見出し・理由・再読み込みを出す（正常系）
test("test_fetch_failed_alert", async () => {
  // 準備
  const onReload = vi.fn();
  const error = new AppError("HTTP 500", 500, {
    type: "about:blank",
    title: "InternalError",
    status: 500,
    detail: "x",
    nextSteps: [],
  });

  // 実行
  renderWithTheme(<FetchFailedAlert title="取得できませんでした" error={error} onReload={onReload} />);
  await userEvent.click(screen.getByRole("button", { name: "再読み込み" }));

  // 検証
  const alert = within(screen.getByRole("alert"));
  expect(alert.getByText("取得できませんでした")).toBeInTheDocument();
  expect(alert.getByText("x")).toBeInTheDocument();
  expect(onReload).toHaveBeenCalledTimes(1);
});

// 再読み込みを持たない（正常系）
test("test_fetch_failed_alert_when_no_reload", () => {
  // 実行
  renderWithTheme(<FetchFailedAlert title="取得できませんでした" error={new NoResponseError("応答が無い")} />);

  // 検証
  expect(screen.getByText("応答が無い")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
});
