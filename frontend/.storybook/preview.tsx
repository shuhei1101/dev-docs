import type { Decorator, Preview } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { mswLoader } from "msw-storybook-addon/csf3";

import { AppThemeProvider } from "../src/app/providers";
import { ConfirmDialogProvider } from "../src/shared/components/confirm-dialog";
import "@mantine/core/styles.layer.css";
import "@mantine/notifications/styles.layer.css";
import "../src/shared/styles/index.css";

type ColorScheme = "light" | "dark";

/**
 * Link を使用できるよう、メモリの履歴のルーターに story を配置する（`parameters.initialPath` で開く URL を選ぶ）。
 * 離脱の警告が確認のダイアログを開くため、確認のダイアログの Provider の中に置く
 */
const withRouter: Decorator = (Story, context) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const root = createRootRoute({ component: () => <Story /> });
  const routes = ["/", "/$source/", "/$source/_metadata", "/$source/$", "/_settings"].map((path) =>
    createRoute({ getParentRoute: () => root, path }),
  );
  const router = createRouter({
    routeTree: root.addChildren(routes),
    history: createMemoryHistory({
      initialEntries: [(context.parameters.initialPath as string | undefined) ?? "/sample/docs/a"],
    }),
  });
  return (
    <QueryClientProvider client={client}>
      <ConfirmDialogProvider>
        <RouterProvider router={router} />
      </ConfirmDialogProvider>
    </QueryClientProvider>
  );
};

/** ツールバーの明暗（`globals.theme`。story の `globals` でも選べる）で、Mantine の明暗を固定する */
const withColorScheme: Decorator = (Story, context) => (
  <AppThemeProvider forceColorScheme={(context.globals.theme as ColorScheme | undefined) ?? "light"}>
    <Story />
  </AppThemeProvider>
);

const preview: Preview = {
  loaders: [mswLoader()],
  decorators: [withRouter, withColorScheme],
  globalTypes: {
    theme: {
      description: "明暗",
      toolbar: {
        title: "明暗",
        icon: "mirror",
        items: [
          { value: "light", title: "ライト" },
          { value: "dark", title: "ダーク" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: "light" },
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
};

export default preview;
