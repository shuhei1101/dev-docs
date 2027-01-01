import {
  Link,
  Outlet,
  RouterProvider,
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { type ConfirmRequest, ConfirmDialogProvider } from "@/shared/components/confirm-dialog";
import { type LeaveTarget, useLeaveGuard } from "@/shared/hooks/use-leave-guard";
import { renderWithTheme } from "@tests/helpers/render";

const NAVIGATION: ConfirmRequest = {
  title: "入力した内容を破棄して移動しますか?",
  description: "配信元のダイアログに入力した内容は保存されていません。",
  confirmText: "破棄して移動",
  variant: "destructive",
};

type GuardOptions = {
  leaves?: (next: LeaveTarget) => boolean;
  onStay?: (from: Element | null) => void;
};

const renderGuard = (active: boolean, navigation?: ConfirmRequest, options: GuardOptions = {}) => {
  const Guarded = () => {
    useLeaveGuard(active, { navigation, ...options });
    return <Link to="/_settings">別の画面</Link>;
  };
  const rootRoute = createRootRoute({ component: () => <Outlet /> });
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/", component: Guarded }),
    createRoute({ getParentRoute: () => rootRoute, path: "/_settings", component: () => <p>別の画面です</p> }),
  ]);
  // タブを閉じる・再読み込みの警告（beforeunload）はブラウザの履歴だけが受ける
  window.history.replaceState({}, "", "/");
  const router = createRouter({ routeTree, history: createBrowserHistory() });
  renderWithTheme(
    <ConfirmDialogProvider>
      <RouterProvider router={router} />
    </ConfirmDialogProvider>,
  );
  return router;
};

const fireBeforeUnload = () => {
  const event = new Event("beforeunload", { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
};

// 有効な場合、ページを離れる前の確認を出す（正常系）
test("test_use_leave_guard_when_active", async () => {
  renderGuard(true);
  await screen.findByRole("link", { name: "別の画面" });

  expect(fireBeforeUnload().defaultPrevented).toBe(true);
});

// 無効な場合、ページを離れる場合も画面を移動する場合も確認を出さない（正常系）
test("test_use_leave_guard_when_inactive", async () => {
  const router = renderGuard(false, NAVIGATION);
  await screen.findByRole("link", { name: "別の画面" });

  expect(fireBeforeUnload().defaultPrevented).toBe(false);
  await userEvent.click(screen.getByRole("link", { name: "別の画面" }));

  await waitFor(() => expect(router.state.location.pathname).toBe("/_settings"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

// 画面の移動の確認を取り消すと、元の画面に留まる（正常系）
test("test_use_leave_guard_when_navigation_cancelled", async () => {
  const router = renderGuard(true, NAVIGATION);
  await userEvent.click(await screen.findByRole("link", { name: "別の画面" }));

  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent(NAVIGATION.title);
  expect(dialog).toHaveTextContent(String(NAVIGATION.description));
  await userEvent.click(screen.getByRole("button", { name: "キャンセル" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(router.state.location.pathname).toBe("/");
});

// 画面の移動の確認を確定すると、移動先の画面を開く（正常系）
test("test_use_leave_guard_when_navigation_confirmed", async () => {
  const router = renderGuard(true, NAVIGATION);
  await userEvent.click(await screen.findByRole("link", { name: "別の画面" }));

  await userEvent.click(await screen.findByRole("button", { name: "破棄して移動" }));

  await waitFor(() => expect(router.state.location.pathname).toBe("/_settings"));
});

// 離れる対象でないと判定した移動の場合、移動先の情報で判定し、確認せずに移動する（正常系）
test("test_use_leave_guard_when_not_leaving", async () => {
  const leaves = vi.fn<(next: LeaveTarget) => boolean>(() => false);
  const router = renderGuard(true, NAVIGATION, { leaves });
  await screen.findByRole("link", { name: "別の画面" });

  act(() => { router.history.push("/_settings?panel=comments"); });

  await waitFor(() => { expect(router.state.location.pathname).toBe("/_settings"); });
  expect(leaves).toHaveBeenCalledWith(expect.objectContaining({ search: { panel: "comments" } }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

// 移動を取り消すと、移動の前にフォーカスしていた要素を 1 回通知する（正常系）
test("test_use_leave_guard_when_stayed", async () => {
  const onStay = vi.fn<(from: Element | null) => void>();
  renderGuard(true, NAVIGATION, { onStay });
  const link = await screen.findByRole("link", { name: "別の画面" });

  await userEvent.click(link);
  await userEvent.click(await screen.findByRole("button", { name: "キャンセル" }));

  await waitFor(() => { expect(onStay).toHaveBeenCalledTimes(1); });
  expect(onStay).toHaveBeenCalledWith(link);
});
