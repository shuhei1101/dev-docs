import { notifications, notificationsStore } from "@mantine/notifications";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import { AppThemeProvider } from "@/app/providers";
import { toast } from "@/shared/lib/toast";

const renderNotifications = () => render(<AppThemeProvider>{null}</AppThemeProvider>);

/** 異なる文のエラーを、同時に表示する件数の上限（5 件）まで出す */
const fillWithErrors = () => {
  for (const name of ["1", "2", "3", "4", "5"]) toast.error(`エラー ${name}`);
};

/** 通知が閉じる動きを終わらせる（偽の時計を使用するテスト用） */
const finishClosing = () => {
  act(() => {
    vi.advanceTimersByTime(1000);
  });
};

// 通知は画面の外に保持されるため、次のテストに残さない
afterEach(() => {
  vi.useRealTimers();
  act(() => {
    notifications.cleanQueue();
    notifications.clean();
  });
});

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

// エラーは閉じるまで残る（正常系）
test("test_toast_error", () => {
  // 準備
  vi.useFakeTimers();
  renderNotifications();
  act(() => {
    toast.success("保存しました。");
    toast.info("コメントを削除しました。");
    toast.error("保存できませんでした。");
  });

  // 実行
  act(() => {
    vi.advanceTimersByTime(10_000);
  });
  finishClosing();

  // 検証
  expect(screen.queryByText("保存しました。")).toBeNull();
  expect(screen.queryByText("コメントを削除しました。")).toBeNull();
  expect(screen.getByText("保存できませんでした。")).toBeInTheDocument();

  // 実行
  fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
  finishClosing();

  // 検証
  expect(screen.queryByText("保存できませんでした。")).toBeNull();
});

// エラーが上限まで残っていても案内を出す（正常系）
test("test_toast_when_errors_full", async () => {
  // 準備
  renderNotifications();
  act(fillWithErrors);

  // 実行
  act(() => {
    toast.info("コメントを削除しました。", { action: { label: "元に戻す", onClick: vi.fn() } });
  });

  // 検証
  const undo = await screen.findByRole("button", { name: "元に戻す" });
  expect(screen.getByText("コメントを削除しました。")).toBeInTheDocument();
  expect(undo.closest('[role="alert"]')).toHaveStyle({ order: "1" });
});

// 同じ文のエラーを 1 件にする（正常系）
test("test_hide_same_error", async () => {
  // 準備
  renderNotifications();

  // 実行
  act(() => {
    toast.error("保存できませんでした。");
    toast.error("保存できませんでした。");
    toast.error("保存できませんでした。");
    toast.error("取得できませんでした。");
  });

  // 検証
  expect(await screen.findAllByText("取得できませんでした。")).toHaveLength(1);
  await waitFor(() => { expect(screen.getAllByText("保存できませんでした。")).toHaveLength(1); });
});

// 表示待ちの同じ文も 1 件にする（正常系）
test("test_hide_same_error_when_queued", () => {
  // 準備
  renderNotifications();
  act(fillWithErrors);

  // 実行
  act(() => {
    toast.error("保存できませんでした。");
    toast.error("保存できませんでした。");
  });

  // 検証
  expect(notificationsStore.getState().queue.map((item) => item.message)).toEqual(["保存できませんでした。"]);
});
