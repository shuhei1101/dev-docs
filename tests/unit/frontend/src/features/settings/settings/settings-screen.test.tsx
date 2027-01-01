import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test, vi } from "vitest";

import { defined } from "@tests/helpers/defined";
import { settingsSource, settingsView } from "@tests/helpers/fixtures";
import { installFakeMdmarkElements, tableElement } from "@tests/helpers/mdmark-elements";
import { server } from "@tests/helpers/msw-server";
import { renderApp } from "@tests/helpers/render-app";
import { usePreferencesStore } from "@/shared/stores/preferences";

vi.mock("@/shared/adapters/mdmark", async (importOriginal) =>
  (await import("@tests/helpers/mdmark-elements")).fakeMdmarkAdapter(importOriginal),
);

installFakeMdmarkElements();

/** 配信元の表の要素の `rows` が代入されるまで待ってから要素を返却する */
const drawnTable = async () => {
  await waitFor(() => expect(tableElement().countOf("rows")).toBeGreaterThan(0));
  return tableElement();
};

const useSources = (sources: ReturnType<typeof settingsSource>[]) =>
  server.use(http.get("/_api/settings/sources", () => HttpResponse.json(settingsView(sources))));

beforeEach(() => {
  usePreferencesStore.setState({ singleKeyShortcuts: true });
});

// 設定画面を開くと、配信元の表と、追加のボタンを出す（正常系）
test("test_settings_screen", async () => {
  useSources([settingsSource("a"), settingsSource("b", { status: "disabled", enabled: false })]);

  renderApp("/_settings");

  const table = await drawnTable();
  expect(table).toHaveAttribute("aria-label", "配信元の表");
  expect(table.valueOf("rows")).toHaveLength(2);
  expect(screen.getByRole("button", { name: "配信元を追加" })).toBeInTheDocument();
});

// 配信元が無い場合、表の代わりに、配信元が無い旨を出す（正常系）
test("test_settings_screen_when_empty", async () => {
  useSources([]);

  renderApp("/_settings");

  expect(await screen.findByText("配信元はありません。")).toBeInTheDocument();
  expect(document.querySelector("mdmark-table")).toBeNull();
});

// 1 文字のショートカットを無効にした場合、「?」を押してもショートカットの一覧を開かない（正常系）
test("test_settings_screen_when_single_key_off", async () => {
  useSources([settingsSource("a")]);
  renderApp("/_settings");
  await drawnTable();

  await userEvent.click(screen.getByRole("switch", { name: "1 文字のショートカットを使用する" }));
  await userEvent.keyboard("?");

  expect(screen.queryByRole("dialog")).toBeNull();
});

// project-index が処理できない場合と応答しない場合、原因ごとの見出しを出し、起動の案内を出さない（異常系）
test("test_settings_screen_when_project_index_failed", async () => {
  const cases = [
    { status: 502, kind: "failed", title: "project-index が要求を処理できませんでした" },
    { status: 503, kind: "timeout", title: "project-index から応答がありませんでした" },
  ];
  for (const { status, kind, title } of cases) {
    server.use(
      http.get("/_api/settings/sources", () =>
        HttpResponse.json(
          {
            type: "about:blank",
            title: "ProjectIndexError",
            status,
            detail: title,
            nextSteps: [],
            projectIndex: { address: "http://127.0.0.1:8786", reason: "x", kind },
          },
          { status, headers: { "Content-Type": "application/problem+json" } },
        ),
      ),
    );

    const { unmount } = renderApp("/_settings");

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByText(/project-index を起動してから/)).toBeNull();
    unmount();
  }
});

// 一覧を取得できない（異常系）
test.each([
  [
    "500",
    () =>
      HttpResponse.json(
        { type: "about:blank", title: "InternalError", status: 500, detail: "内部のエラー", nextSteps: [] },
        { status: 500, headers: { "Content-Type": "application/problem+json" } },
      ),
    "内部のエラー",
  ],
  ["応答が無い", () => HttpResponse.error(), "サーバーとの通信に失敗しました。"],
])("test_settings_screen_when_fetch_failed: %s", async (_name, respond, reason) => {
  // 準備
  server.use(http.get("/_api/settings/sources", respond));

  // 実行
  renderApp("/_settings");

  // 検証
  const title = await screen.findByText("配信元の一覧を取得できませんでした");
  const alert = within(defined(title.closest<HTMLElement>('[role="alert"]') ?? undefined));
  expect(alert.getByText(reason)).toBeInTheDocument();
  const add = screen.getByRole("button", { name: "配信元を追加" });
  expect(add).toBeDisabled();
  expect(title).toHaveAttribute("id", add.getAttribute("aria-describedby"));

  // 実行（再読み込み）
  useSources([settingsSource("a")]);
  await userEvent.click(screen.getByRole("button", { name: "再読み込み" }));

  // 検証
  expect((await drawnTable()).valueOf("rows")).toHaveLength(1);
  expect(add).toBeEnabled();
});
