import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { type RenderHookOptions, type RenderOptions, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";

import { cssVariablesResolver, theme } from "@/shared/styles/theme";

/**
 * 画面と同じ Mantine のテーマと通知を与える。
 * `env="test"` で動きとポータルを止め、ダイアログ・選択肢を描いた直後から参照できるようにする
 */
const ThemeWrapper = ({ children }: { children: ReactNode }) => (
  <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} env="test">
    <Notifications />
    {children}
  </MantineProvider>
);

/** Mantine の部品を使用する部品を、画面と同じテーマで描く */
export const renderWithTheme = (ui: ReactNode, options?: Omit<RenderOptions, "wrapper">) =>
  render(ui, { wrapper: ThemeWrapper, ...options });

/** Mantine のフックを使用するフックを、画面と同じテーマで描く */
export const renderHookWithTheme = <Result, Props>(
  hook: (props: Props) => Result,
  options?: Omit<RenderHookOptions<Props>, "wrapper">,
) => renderHook(hook, { wrapper: ThemeWrapper, ...options });

export const createTestQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

/**
 * メモリの履歴のルーターに部品を配置する。画面のルートの構造（/$source/・/$source/$・/_settings）だけを持つ。
 * `browser` を true にすると、タブを閉じる・再読み込みの警告（beforeunload）を受けるブラウザの履歴にする
 */
export function renderInRouter(
  ui: ReactNode,
  path = "/s/a.md",
  queryClient = createTestQueryClient(),
  { browser = false }: { browser?: boolean } = {},
) {
  if (browser) window.history.replaceState({}, "", path);
  const rootRoute = createRootRoute({ component: () => <>{ui}</> });
  const sourceRoute = createRoute({ getParentRoute: () => rootRoute, path: "/$source/" });
  const docRoute = createRoute({ getParentRoute: () => rootRoute, path: "/$source/$" });
  const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/_settings" });
  const router = createRouter({
    routeTree: rootRoute.addChildren([sourceRoute, docRoute, settingsRoute]),
    history: browser ? createBrowserHistory() : createMemoryHistory({ initialEntries: [path] }),
  });
  const view = renderWithTheme(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, queryClient, ...view };
}
