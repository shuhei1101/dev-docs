import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test, vi } from "vitest";

import classes from "@/features/metadata/metadata/metadata-screen.module.css";
import { usePendingEditsStore } from "@/shared/stores/pending-edits-store";
import { defined } from "@tests/helpers/defined";
import {
  PROBLEM_HEADERS,
  metadataResponse,
  problem,
  refsResponse,
  settingsSource,
  settingsView,
} from "@tests/helpers/fixtures";
import { installFakeMdmarkElements, tableElement } from "@tests/helpers/mdmark-elements";
import { server } from "@tests/helpers/msw-server";
import { renderApp } from "@tests/helpers/render-app";

vi.mock("@/shared/adapters/mdmark", async (importOriginal) =>
  (await import("@tests/helpers/mdmark-elements")).fakeMdmarkAdapter(importOriginal),
);

installFakeMdmarkElements();

const LOCATED_MESSAGE = "タグ: n1 の行を表示しました";

const ADDRESS = "http://127.0.0.1:8786";

const useMetadata = (response: () => Response) =>
  server.use(
    http.get("/_api/settings/sources", () => HttpResponse.json(settingsView([settingsSource("sample")]))),
    http.get("/_api/sources/:source/refs", () => HttpResponse.json(refsResponse())),
    http.get("/_api/sources/sample/metadata", response),
  );

beforeEach(() => {
  usePendingEditsStore.setState({ bySource: {}, baseCommitBySource: {} });
});

// 画面を開くと、種類のタブを並べ、先頭の用語集を選んで行を出す（正常系）
test("test_metadata_screen", async () => {
  useMetadata(() => HttpResponse.json(metadataResponse()));

  renderApp("/sample/_metadata");

  const tablist = await screen.findByRole("tablist");
  expect(within(tablist).getAllByRole("tab")).toHaveLength(6);
  expect(screen.getByRole("tab", { name: /用語集/, selected: true })).toBeInTheDocument();
  expect(await screen.findByText("配信元")).toBeInTheDocument();
});

// レビュー中のパネルの変更を押すと、その種類のタブを選んで行へ移動し、移動したことを通知する。フォーカスはボタンに残す（正常系）
test("test_metadata_screen_when_locate", async () => {
  useMetadata(() => HttpResponse.json(metadataResponse()));
  usePendingEditsStore.setState({
    bySource: {
      sample: [
        {
          key: "tags:n1:update",
          kind: "tags",
          op: "update",
          docId: "n1",
          docKind: "note",
          expectedVersion: "v-n1",
          docPath: "notes/n1.yaml",
          values: { tags: ["topic:b"] },
          before: { tags: ["topic:a"] },
          label: "タグ: n1",
        },
      ],
    },
  });

  renderApp("/sample/_metadata?panel=edits");

  const button = await screen.findByRole("button", { name: "タグ: n1 の行へ移動" });
  await userEvent.click(button);

  expect(screen.getByRole("tab", { name: /タグ/, selected: true })).toBeInTheDocument();
  // Mantine の Tabs は選んでいないタブの中身も描いたまま隠すため、選んだタブの中の表で確かめる
  await waitFor(() => expect(tableElement(screen.getByRole("tabpanel")).focusRow).toHaveBeenCalledWith("n1"));
  expect(screen.getByText(LOCATED_MESSAGE).closest('[role="status"]')).not.toBeNull();
  expect(button).toHaveFocus();
});

/** タグの行の変更を 1 件持ち、レビュー中のパネルから変更の行へ移動した画面を開く */
const openLocated = async () => {
  usePendingEditsStore.setState({
    bySource: {
      sample: [
        {
          key: "tags:n1:update",
          kind: "tags",
          op: "update",
          docId: "n1",
          docKind: "note",
          expectedVersion: "v-n1",
          docPath: "notes/n1.yaml",
          values: { tags: ["topic:b"] },
          before: { tags: ["topic:a"] },
          label: "タグ: n1",
        },
      ],
    },
  });
  renderApp("/sample/_metadata?panel=edits");
  const button = await screen.findByRole("button", { name: "タグ: n1 の行へ移動" });
  await userEvent.click(button);
  const table = tableElement(screen.getByRole("tabpanel"));
  await waitFor(() => {
    expect(table.focusRow).toHaveBeenCalledTimes(1);
  });
  return { button, table };
};

const locatedRows = (table: ReturnType<typeof tableElement>) =>
  (table.valueOf("rows") as { className?: string }[]).filter((row) => row.className?.includes("is-located"));

// 同じ行へ続けて移動する（正常系）
test("test_metadata_screen_when_locate_again", async () => {
  // 準備
  useMetadata(() => HttpResponse.json(metadataResponse()));
  const { button, table } = await openLocated();
  const first = screen.getByText(LOCATED_MESSAGE);

  // 実行
  await userEvent.click(button);

  // 検証
  await waitFor(() => {
    expect(table.focusRow).toHaveBeenCalledTimes(2);
  });
  expect(screen.getByText(LOCATED_MESSAGE)).not.toBe(first);
});

// 移動先の行の表示を解除する（正常系）
test.each([
  [
    "別の種類のタブに切り替えて戻す",
    async () => {
      await userEvent.click(screen.getByRole("tab", { name: /用語集/ }));
      await userEvent.click(screen.getByRole("tab", { name: /タグ/ }));
    },
  ],
  [
    "変更を元に戻す",
    async () => {
      await userEvent.click(screen.getByRole("button", { name: "タグ: n1 を元に戻す" }));
    },
  ],
])("test_metadata_screen_when_locate_cleared(%s)", async (_, clear) => {
  // 準備
  useMetadata(() => HttpResponse.json(metadataResponse()));
  const { table } = await openLocated();
  const status = screen.getByText(LOCATED_MESSAGE).closest('[role="status"]');
  expect(locatedRows(table)).toHaveLength(1);

  // 実行
  await clear();

  // 検証
  await waitFor(() => {
    expect(locatedRows(table)).toHaveLength(0);
  });
  expect(status).toBeInTheDocument();
  expect(status).toBeEmptyDOMElement();
});

// レビュー中のパネルの本文の変更を押すと、パネルを開いたまま、その文書を変更した方式の編集で開く（正常系）
test.each([
  ["summary", "fields"],
  ["@file", "file"],
])("test_metadata_screen_when_locate_body(%s)", async (path, mode) => {
  useMetadata(() => HttpResponse.json(metadataResponse()));
  server.use(http.get("/_api/sources/sample/docs/*", () => HttpResponse.json({}, { status: 503 })));
  usePendingEditsStore.setState({
    bySource: {
      sample: [
        {
          key: `body:a:${path}`,
          kind: "body",
          op: "update",
          docId: "a",
          docKind: "rule",
          expectedVersion: "v-a",
          docPath: "docs/rule/a.yaml",
          values: { [path]: "修正後" },
          before: { [path]: "修正前" },
          label: "概要（docs/rule/a.yaml）",
        },
      ],
    },
  });

  const { router } = renderApp("/sample/_metadata?panel=edits");

  await userEvent.click(
    await screen.findByRole("button", { name: "概要（docs/rule/a.yaml） の行へ移動" }),
  );

  await waitFor(() => expect(router.state.location.pathname).toBe("/sample/docs/rule/a.yaml"));
  expect(router.state.location.search).toMatchObject({ edit: mode, panel: "edits" });
});

// 配信元が無い場合、URL を変えずに、見つからない画面を出す（異常系）
test("test_metadata_screen_when_not_found", async () => {
  useMetadata(() =>
    HttpResponse.json(problem(404, { title: "UnknownSourceError", missing: "source", value: "sample" }), {
      status: 404,
      headers: PROBLEM_HEADERS,
    }),
  );

  const { router } = renderApp("/sample/_metadata");

  expect(await screen.findByRole("heading", { name: "配信元 sample はありません" })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/sample/_metadata");
});

// project-index に接続できない場合、接続先・理由・再読み込みのボタンを出す（異常系）
test("test_metadata_screen_when_unreachable", async () => {
  useMetadata(() =>
    HttpResponse.json(
      problem(503, {
        title: "ProjectIndexUnreachableError",
        projectIndex: { address: ADDRESS, reason: "接続を拒否されました", kind: "unreachable" },
      }),
      { status: 503, headers: PROBLEM_HEADERS },
    ),
  );

  renderApp("/sample/_metadata");

  expect(await screen.findByText(ADDRESS)).toBeInTheDocument();
  expect(screen.getByText("接続を拒否されました")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "再読み込み" })).toBeInTheDocument();
});

// 編集中の変更がある場合、編集を始めた時点のコミットのメタデータを取得する（正常系）
test("test_metadata_screen_when_pending", async () => {
  const refs: (string | null)[] = [];
  useMetadata(() => HttpResponse.json(metadataResponse()));
  server.use(
    http.get("/_api/sources/sample/metadata", ({ request }) => {
      refs.push(new URL(request.url).searchParams.get("ref"));
      return HttpResponse.json(metadataResponse());
    }),
  );
  usePendingEditsStore.setState({
    bySource: {
      sample: [
        {
          key: "tags:n1:update",
          kind: "tags",
          op: "update",
          docId: "n1",
          docKind: "note",
          expectedVersion: "v-n1",
          docPath: "notes/n1.yaml",
          values: { tags: ["topic:b"] },
          before: { tags: ["topic:a"] },
          label: "タグ: n1",
        },
      ],
    },
    baseCommitBySource: { sample: "aaa1111" },
  });

  renderApp("/sample/_metadata");

  await screen.findByRole("tablist");
  expect(refs[0]).toBe("aaa1111");
});

// 編集中の変更が無い場合、リビジョンを指定せずにメタデータを取得する（正常系）
test("test_metadata_screen_when_not_pending", async () => {
  const refs: (string | null)[] = [];
  useMetadata(() => HttpResponse.json(metadataResponse()));
  server.use(
    http.get("/_api/sources/sample/metadata", ({ request }) => {
      refs.push(new URL(request.url).searchParams.get("ref"));
      return HttpResponse.json(metadataResponse());
    }),
  );

  renderApp("/sample/_metadata");

  await screen.findByRole("tablist");
  expect(refs[0]).toBeNull();
});

const fireBeforeUnload = () => {
  const event = new Event("beforeunload", { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
};

// URL の単語で行を絞り込み、書き換えた単語を、履歴を増やさずに URL へ反映する（正常系）
test("test_metadata_screen_when_query_in_url", async () => {
  useMetadata(() => HttpResponse.json(metadataResponse()));
  const { router } = renderApp("/sample/_metadata?q=%E9%85%8D%E4%BF%A1");
  const input = await screen.findByLabelText("絞り込み");

  expect(input).toHaveValue("配信");
  expect(await screen.findByText("配信元")).toBeInTheDocument();
  const length = window.history.length;
  await userEvent.clear(input);
  await userEvent.type(input, "term");

  await waitFor(() => expect(router.state.location.search).toMatchObject({ q: "term" }));
  expect(window.history.length).toBe(length);
});

// 検索をボタンと Ctrl+K で開き、ショートカットの一覧を「?」で開く（正常系）
test("test_metadata_screen_when_search", async () => {
  useMetadata(() => HttpResponse.json(metadataResponse()));
  renderApp("/sample/_metadata");
  await screen.findByRole("tablist");

  await userEvent.click(screen.getByRole("button", { name: "検索 Ctrl K" }));
  expect(await screen.findByPlaceholderText("文書を検索")).toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByPlaceholderText("文書を検索")).not.toBeInTheDocument());

  await userEvent.keyboard("{Control>}k{/Control}");
  expect(await screen.findByPlaceholderText("文書を検索")).toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByPlaceholderText("文書を検索")).not.toBeInTheDocument());

  // ショートカットの一覧のキーの定義は `Shift+/`
  await userEvent.keyboard("{Shift>}/{/Shift}");
  expect(await screen.findByRole("heading", { name: "キーボードのショートカット" })).toBeInTheDocument();
});

// 編集中の変更がある場合のみ、ページを離れる前の確認を出す（正常系）
test("test_metadata_screen_when_leave_guard", async () => {
  useMetadata(() => HttpResponse.json(metadataResponse()));
  renderApp("/sample/_metadata");
  await screen.findByText("配信元");

  expect(fireBeforeUnload().defaultPrevented).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: /を削除$/ }));

  expect(fireBeforeUnload().defaultPrevented).toBe(true);
});

/** 要素の左端・右端を差し替える（jsdom は配置を計算しないため） */
const rectOf = (left: number, right: number) => ({ left, right, top: 0, bottom: 0, width: right - left, height: 0 }) as DOMRect;

// 選んだタブが隠れている場合のみ、タブの並びを横にスクロールし、ページをスクロールしない（正常系）
test("test_metadata_screen_when_tab_selected", async () => {
  useMetadata(() => HttpResponse.json(metadataResponse()));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("role") === "tablist") return rectOf(0, 300);
    if (this.textContent?.startsWith("管理用の YAML")) return rectOf(400, 480);
    if (this.textContent?.startsWith("タグ")) return rectOf(100, 160);
    return rectOf(0, 0);
  });
  const scrollBy = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollBy", { value: scrollBy, configurable: true });
  const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
  const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});

  try {
    renderApp("/sample/_metadata?tab=files");
    const tablist = await screen.findByRole("tablist");

    await waitFor(() => expect(scrollBy).toHaveBeenCalledWith({ left: 180 }));
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy.mock.contexts[0]).toBe(tablist);
    // 開いたときの window.scrollTo はルーターのスクロールの復元が呼ぶため、押した後だけを確かめる
    scrollTo.mockClear();

    await userEvent.click(within(tablist).getByRole("tab", { name: /タグ/ }));

    expect(screen.getByRole("tab", { name: /タグ/, selected: true })).toBeInTheDocument();
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    Reflect.deleteProperty(HTMLElement.prototype, "scrollBy");
  }
});

// レビュー中のパネルを開いている間のみ、画面の要素にパネルを開いている属性を付ける（正常系）
test("test_metadata_screen_when_panel_open", async () => {
  useMetadata(() => HttpResponse.json(metadataResponse()));
  renderApp("/sample/_metadata?panel=edits");
  const panel = await screen.findByRole("dialog", { name: "レビュー中" });
  const root = document.querySelector(`.${classes["screen"] ?? ""}`);

  expect(root).toHaveAttribute("data-panel-open");

  await userEvent.click(within(panel).getByRole("button", { name: "閉じる" }));

  await waitFor(() => {
    expect(root).not.toHaveAttribute("data-panel-open");
  });
});

// サーバーから応答が無い（異常系）
test("test_metadata_screen_when_no_response", async () => {
  // 準備
  useMetadata(() => HttpResponse.error());

  // 実行
  renderApp("/sample/_metadata");

  // 検証
  const title = await screen.findByText("メタデータを取得できませんでした");
  const alert = within(defined(title.closest<HTMLElement>('[role="alert"]') ?? undefined));
  expect(alert.getByText("サーバーとの通信に失敗しました。")).toBeInTheDocument();
  expect(alert.getByRole("button", { name: "再読み込み" })).toBeInTheDocument();
});
