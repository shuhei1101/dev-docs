import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page, Route } from "@playwright/test";

import { mockApi, problem } from "./support/api-mock";
import { backgroundOf, cursorAt } from "./support/cursor";
import { CLOSE_OPERATIONS, DISMISS_OPERATIONS, closeBy, discardConfirm, focusedBefore, settle } from "./support/dialog";
import { boxOf, viewportOf } from "./support/geometry";
import { columnWidths, expectLoadFailedAlert, expectLoadFailedPrinted, expectLoadTimedOut, failMdmarkFile, holdStylesheet } from "./support/mdmark-files";
import { closeMenuByEscape } from "./support/menu";
import { NO_RESPONSES, dropResponse, setScreenTimeouts } from "./support/no-response";
import { blankPdfPages, pdfLinks, pdfPageContents } from "./support/pdf";
import type { Handler, Operation } from "./support/api-mock";
import {
  TABLE_KEY,
  TWO_COMMENTS,
  documentResponse,
  seededComments,
  settingsSource,
  settingsView,
} from "./support/fixtures";
import type { SeedComment } from "./support/fixtures";
import type { AliasItem, DocumentEdit } from "@/shared/api/generated/model";
import { axeViolations, openStory } from "./support/storybook";
import { SETTINGS_WIDTHS, expectSettingsHiddenWhenClosed } from "./support/table-settings";
import { expect, test } from "./support/test";

type Overrides = Partial<Record<Operation, Handler>>;

const TABS_WITH_DOCS = [
  {
    title: "規約",
    active: true,
    items: [
      {
        kind: "group" as const,
        title: "設計",
        path: null,
        change: null,
        items: [
          { kind: "page" as const, title: "文書 1", path: "docs/doc-1", items: [], change: null },
          { kind: "page" as const, title: "文書 2", path: "docs/doc-2", items: [], change: null },
        ],
      },
    ],
  },
  {
    title: "補足",
    active: false,
    items: [{ kind: "page" as const, title: "補足 1", path: "notes/n-1", items: [], change: null }],
  },
  { title: "空", active: false, items: [] },
];

const DOC_1_PAGE = { kind: "page" as const, title: "文書 1", path: "docs/doc-1", items: [], change: null };
const TABS_SHARING_DOC = [
  { title: "mcp", active: true, items: [DOC_1_PAGE] },
  {
    title: "すべて",
    active: false,
    items: [
      DOC_1_PAGE,
      { kind: "page" as const, title: "文書 2", path: "docs/doc-2", items: [], change: null },
    ],
  },
];

const openDoc = async (
  page: Page,
  url = "/sample/docs/doc-1",
  overrides: Overrides = {},
) => {
  const api = await mockApi(page, overrides);
  await page.goto(url);
  await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
  return api;
};

const openRendered = async (
  page: Page,
  url = "/sample/docs/doc-1",
  overrides: Overrides = {},
) => {
  const api = await openDoc(page, url, overrides);
  await expect(page.getByRole("heading", { level: 2, name: "概要" })).toBeVisible();
  return api;
};

/** `nav` のどのタブにも無い文書（どのタブも active でない）を返却する */
const unlisted = (extra: Record<string, unknown> = {}): Overrides => ({
  document: ({ path }) => ({
    body: documentResponse({
      path,
      name: "メモ 1",
      kindTitle: "メモ",
      tabs: TABS_WITH_DOCS.map((tab) => ({ ...tab, active: false })),
      ...extra,
    }),
  }),
});
const UNLISTED_URL = "/sample/memo/m1";
const DECISION = { name: "D-1", kindTitle: null };

/** ID に `#` を含む文書 2 件をサイドバーに並べ、その 2 件以外のパスには 404 を返却する */
const HASH_DOCS = [
  { title: "ルール 0", path: "rules/rules.yaml#0" },
  { title: "ルール 1", path: "rules/rules.yaml#1" },
];
const withHashDocs: Overrides = {
  document: ({ path }) => {
    const doc = HASH_DOCS.find((item) => item.path === path);
    if (!doc) return problem(404, { missing: "doc", value: path });
    return {
      body: documentResponse({
        path,
        name: doc.title,
        tabs: [
          {
            title: "ルール索引",
            active: true,
            items: HASH_DOCS.map((item) => ({ kind: "page" as const, ...item, items: [], change: null })),
          },
        ],
      }),
    };
  },
};

const seed = async (page: Page, rows: SeedComment[]) => {
  await page.addInitScript((value) => {
    sessionStorage.setItem("dev-docs:v1:doc-view:comments", value);
  }, seededComments(rows));
};

/** 本文の文字列を選び、新規のコメントの入力欄を開く */
const openCommentInput = async (page: Page, text: string) => {
  // mdmark がコメントの部品を付け、選択の変化を受け始めるまで待つ
  await expect(page.locator("#mdmark-comment-hint")).toBeAttached();
  await page.getByText(text).selectText();
  await page.getByRole("button", { name: "コメント", exact: true }).click();
  return page.getByRole("dialog", { name: "コメント追加" });
};

const addComment = async (page: Page, text: string, body: string) => {
  const dialog = await openCommentInput(page, text);
  await dialog.getByRole("textbox").fill(body);
  await page.getByRole("button", { name: "コメントを保存" }).click();
};

const panel = (page: Page) => page.getByRole("dialog", { name: /^コメント/ });
/** 時間で進むアニメーション（パネルの開くアニメーション）の終わりを待つ */
const waitAnimations = (page: Page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .every((animation) => !(animation.timeline instanceof DocumentTimeline) || animation.playState !== "running"),
  );
/** コメントの一覧の操作のバーのコピーのボタン */
const copyButton = (page: Page) => panel(page).getByRole("button", { name: "コピー", exact: true });
/** `{選んだ文字列} のコメントを選ぶ` のチェックボックス */
const commentCheck = (page: Page, quote: string) => panel(page).getByRole("checkbox", { name: `${quote} のコメントを選ぶ` });
/** 文書ごとのまとまりの中の、`{見出し}、{選んだ文字列} のコメントの箇所へ移る` のボタン */
const placeButton = (page: Page, docTitle: string, location: string) =>
  panel(page).getByRole("group", { name: docTitle }).getByRole("button", { name: new RegExp(`^${location}、`) });

const withDiff: Handler = ({ path, query }) => {
  const base = query.get("diff");
  if (base === null && query.get("ref") === "7c0aa11") {
    return {
      body: documentResponse({
        path,
        ref: "7c0aa11",
        markdown: "# 文書 1\n\n## 概要\n\n変更前の本文\n\n## 関連\n\n同じ本文\n",
      }),
    };
  }
  return {
    body: documentResponse({
      path,
      markdown: "# 文書 1\n\n## 概要\n\n変更後の本文\n\n## 関連\n\n同じ本文\n",
      diff: base === null ? null : { base, change: "modified", changedItems: ["概要"] },
      tabs: [
        {
          title: "規約",
          active: true,
          items: [
            {
              kind: "group",
              title: "設計",
              path: null,
              change: null,
              items: [
                { kind: "page", title: "文書 1", path: "docs/doc-1", items: [], change: base === null ? null : "modified" },
                { kind: "page", title: "文書 3", path: "docs/doc-3", items: [], change: base === null ? null : "deleted" },
                { kind: "page", title: "文書 4", path: "docs/doc-4", items: [], change: base === null ? null : "added" },
              ],
            },
          ],
        },
      ],
    }),
  };
};

test.describe("ページのタイトル", () => {
  // 文書のタイトルを `{文書の名前} | {配信元の ID} | dev-docs` にする（正常系）
  test("page_title", async ({ page }) => {
    await openDoc(page);
    await expect(page).toHaveTitle("文書 1 | sample | dev-docs");
  });

  // 文書の無いタブを選んだときは `{タブ名} | {配信元の ID} | dev-docs` にする（正常系）
  test("page_title_when_empty_tab", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, tabs: TABS_WITH_DOCS }) }),
    });
    await page.getByRole("button", { name: "空" }).click();
    await expect(page).toHaveTitle("空 | sample | dev-docs");
  });

  // nav のどのタブにも無い文書は `{文書の名前} | {配信元の ID} | dev-docs` にする（正常系）
  test("page_title_when_unlisted", async ({ page }) => {
    await openDoc(page, UNLISTED_URL, unlisted());
    await expect(page).toHaveTitle("メモ 1 | sample | dev-docs");
  });
});

test.describe("本文へスキップ", () => {
  // キーボードでフォーカスしたときに見え、クリックで本文の領域へフォーカスを移す（正常系）
  test("skip_link", async ({ page }) => {
    // 準備
    await openDoc(page);
    const link = page.getByRole("link", { name: "本文へスキップ" });
    // 実行
    await page.keyboard.press("Tab");
    // 検証
    await expect(link).toBeFocused();
    await expect(link).toBeVisible();
    await link.click();
    await expect(page.locator("main#main")).toBeFocused();
  });
});

test.describe("トップバー", () => {
  // `sourceSelect` で選んだ配信元のトップを開く（正常系）
  test("topbar_source_select", async ({ page }) => {
    await openDoc(page);
    await page.getByRole("button", { name: /配信元を切り替える/ }).click();
    await page.getByRole("menuitem", { name: /knowledge/ }).click();
    await expect(page).toHaveURL(/\/knowledge$/);
  });

  // `refSelect` で rev を書き換えて同じ文書を再度開く（正常系）
  test("topbar_ref_select", async ({ page }) => {
    await openDoc(page);
    await page.getByRole("button", { name: /リビジョンを切り替える/ }).click();
    await page.getByRole("menuitem", { name: /v0\.1\.0/ }).click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1\?rev=v0\.1\.0$/);
  });

  // 開いているのが既定のリビジョンのとき、`compareStart` で最近の commit の 2 件目を base に入れる（正常系）
  test("topbar_compare_start_when_default_ref", async ({ page }) => {
    await openDoc(page);
    await page.getByRole("button", { name: /リビジョンを切り替える/ }).click();
    await page.getByRole("menuitem", { name: "別のリビジョンと比較" }).click();
    await expect(page).toHaveURL(/base=7c0aa11/);
  });

  // 開いているのが既定以外のリビジョンのとき、`compareStart` で既定のリビジョンを base に入れる（正常系）
  test("topbar_compare_start_when_other_ref", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1?rev=feat%2Ffrontend%2Freact-spa");
    await page.getByRole("button", { name: /リビジョンを切り替える/ }).click();
    await page.getByRole("menuitem", { name: "別のリビジョンと比較" }).click();
    await expect(page).toHaveURL(/base=develop/);
  });

  // `searchOpen` で検索のダイアログを開く（正常系）
  test("topbar_search_open", async ({ page }) => {
    await openDoc(page);
    await page.getByRole("button", { name: /^検索/ }).click();
    await expect(page.getByRole("dialog", { name: "文書を検索" })).toBeVisible();
  });

  // `commentPanelToggle` でコメントのパネルを開閉する（正常系）
  test("topbar_comment_panel_toggle", async ({ page }) => {
    await openDoc(page);
    const toggle = page.getByRole("button", { name: /^コメント \d+ 件$/ });
    await toggle.click();
    await expect(panel(page)).toBeVisible();
    await toggle.click();
    await expect(panel(page)).toHaveCount(0);
  });

  // 狭い幅で `sidebarOpen` が文書の一覧のドロワーを開く（正常系）
  test("topbar_sidebar_open", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDoc(page);
    await page.getByRole("button", { name: "文書の一覧を開く" }).click();
    await expect(page.getByRole("dialog", { name: "文書の一覧" })).toBeVisible();
  });

  // `colorSchemeToggle` で明暗を OS に従う → ライト → ダーク → OS に従うの順で切り替え、ブラウザに保存する（正常系）
  test("topbar_color_scheme_toggle", async ({ page }) => {
    // 準備（OS の明暗をダークにして、OS に従う状態とライト・ダークに固定した状態を区別する）
    await page.emulateMedia({ colorScheme: "dark" });
    await openDoc(page);
    const banner = page.getByRole("banner");
    const html = page.locator("html");
    const stored = () =>
      page.evaluate(() => localStorage.getItem("dev-docs:v1:shared:preferences"));
    await expect(html).toHaveAttribute("data-mantine-color-scheme", "dark");
    // 実行・検証
    await banner.getByRole("button", { name: "明暗: OS に従う（押すとライト）" }).click();
    await expect(html).toHaveAttribute("data-mantine-color-scheme", "light");
    expect(await stored()).toContain('"colorScheme":"light"');
    await banner.getByRole("button", { name: "明暗: ライト（押すとダーク）" }).click();
    await expect(html).toHaveAttribute("data-mantine-color-scheme", "dark");
    expect(await stored()).toContain('"colorScheme":"dark"');
    await banner.getByRole("button", { name: "明暗: ダーク（押すと OS に従う）" }).click();
    await expect(banner.getByRole("button", { name: "明暗: OS に従う（押すとライト）" })).toBeVisible();
    await expect(html).toHaveAttribute("data-mantine-color-scheme", "dark");
    expect(await stored()).toContain('"colorScheme":"auto"');
  });

  // 配信中の配信元だけをメニューに並べ、書き込み権限を添える（正常系）
  test("topbar_sources_from_settings", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", {
      settings: () => ({
        body: settingsView([
          settingsSource("sample"),
          settingsSource("knowledge", { scope: { read: ["/a/**"], write: ["/b/**"] } }),
          settingsSource("broken", { status: "not_served" }),
        ]),
      }),
    });
    await page.getByRole("button", { name: /配信元を切り替える/ }).click();
    await expect(page.getByRole("menuitem")).toHaveCount(2);
    await expect(page.getByRole("menuitem", { name: /sample/ })).toContainText("読み書き");
  });
});

test.describe("種類のタブ", () => {
  const withTabs: Overrides = {
    document: ({ path }) => ({ body: documentResponse({ path, tabs: TABS_WITH_DOCS }) }),
  };

  // 配信元の `nav` の並び順にタブを出し、開いている文書のタブを現在地にする（正常系）
  test("tabs_order_and_current", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", withTabs);
    const tabs = page.getByRole("navigation", { name: "文書の種類" });
    await expect(tabs.locator("a, button")).toHaveText(["規約", "補足", "空"]);
    await expect(tabs.getByRole("link", { name: "規約" })).toHaveAttribute("aria-current", "page");
  });

  // クリックでそのタブのサイドバーの一番上の文書を開く（正常系）
  test("tabs_click", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", withTabs);
    await page.getByRole("link", { name: "補足", exact: true }).click();
    await expect(page).toHaveURL(/\/sample\/notes\/n-1/);
  });

  // 1 つの文書が 2 つのタブに該当するとき、後のタブを押すとそのタブを現在地にしてサイドバーを替える（正常系）
  test("tabs_click_when_doc_in_two_tabs", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, tabs: TABS_SHARING_DOC }) }),
    });
    const tabs = page.getByRole("navigation", { name: "文書の種類" });
    await tabs.getByRole("link", { name: "すべて" }).click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1\?tab=1$/);
    await expect(tabs.getByRole("link", { name: "すべて" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link")).toHaveText([
      "文書 1",
      "文書 2",
    ]);
  });

  // 文書の無いタブは URL を変えず、文書が無いことの表示を出す（正常系）
  test("tabs_click_when_empty", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", withTabs);
    await page.getByRole("button", { name: "空" }).click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1$/);
    await expect(page.getByRole("heading", { level: 2, name: "空の文書はありません" })).toBeVisible();
  });

  // 文書の無いタブも、押せるカーソルにする（正常系）
  test("tabs_cursor_when_empty", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", withTabs);
    expect(await cursorAt(page.getByRole("button", { name: "空" }))).toBe("pointer");
  });

  // nav のどのタブにも無い文書では、どのタブも現在地にせず、サイドバーに一番左のタブの文書を並べる（正常系）
  test("tabs_current_when_unlisted", async ({ page }) => {
    await openDoc(page, UNLISTED_URL, unlisted());
    const tabs = page.getByRole("navigation", { name: "文書の種類" });
    await expect(tabs.locator("[aria-current]")).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "文書の一覧" }).getByRole("button", { name: "設計", exact: true })).toBeVisible();
  });

  // nav のどのタブにも無い文書で `tab` を指すと、そのタブの文書をサイドバーに並べ、現在地にはしない（正常系）
  test("tabs_sidebar_when_unlisted_with_tab", async ({ page }) => {
    await openDoc(page, `${UNLISTED_URL}?tab=1`, unlisted());
    await expect(page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link")).toHaveText(["補足 1"]);
    await expect(page.getByRole("navigation", { name: "文書の種類" }).locator("[aria-current]")).toHaveCount(0);
  });
});

test.describe("文書の一覧", () => {
  // group を見出し、page を文書の名前のリンクにして並べ、開いている文書を現在地にする（正常系）
  test("sidebar_groups_and_pages", async ({ page }) => {
    await openDoc(page);
    const list = page.getByRole("navigation", { name: "文書の一覧" });
    await expect(list.getByText("設計", { exact: true })).toBeVisible();
    await expect(list.getByRole("link")).toHaveText(["文書 1", "文書 2"]);
    await expect(list.getByRole("link", { name: "文書 1" })).toHaveAttribute("aria-current", "page");
  });

  // page のクリックで rev と base を保った文書を開く（正常系）
  test("sidebar_click_keeps_rev_and_base", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1?rev=develop&base=7c0aa11");
    await page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: "文書 2" }).click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-2\?rev=develop&base=7c0aa11$/);
  });

  // page のクリックで、ID に `#` を含む文書を開く（正常系）
  test("sidebar_click_when_path_has_hash", async ({ page }) => {
    // 準備
    const api = await openDoc(page, "/sample/rules/rules.yaml%230", withHashDocs);
    // 実行
    await page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: "ルール 1" }).click();
    // 検証
    await expect(page).toHaveURL(/\/sample\/rules\/rules\.yaml%231$/);
    await expect(page.getByRole("main").getByRole("heading", { level: 1, name: "ルール 1" })).toBeVisible();
    expect(api.callsOf("document").at(-1)?.request.path).toBe("rules/rules.yaml#1");
  });

  // ID に `#` を含む文書の URL を直接開くと、その文書を出して現在地にする（正常系）
  test("open_url_when_path_has_hash", async ({ page }) => {
    // 実行
    const api = await openDoc(page, "/sample/rules/rules.yaml%230", withHashDocs);
    // 検証
    await expect(page.getByRole("main").getByRole("heading", { level: 1, name: "ルール 0" })).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: "ルール 0" }),
    ).toHaveAttribute("aria-current", "page");
    expect(api.callsOf("document")[0]?.request.path).toBe("rules/rules.yaml#0");
  });

  // 削除された page は rev を base にして base を解除した文書を開く（正常系）
  test("sidebar_click_when_deleted", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1?rev=develop&base=7c0aa11", { document: withDiff });
    await page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: /文書 3/ }).click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-3\?rev=7c0aa11$/);
  });

  // 画面幅が 48rem 未満のときは出さない（正常系）
  test("sidebar_hidden_when_narrow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDoc(page);
    await expect(page.getByRole("navigation", { name: "文書の一覧" })).toBeHidden();
  });
});

test.describe("文書の変化のマーカー", () => {
  // base があるとき、追加・変更・削除をアイコンで出し、削除の page に取り消し線を付ける（正常系）
  test("change_markers", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1?base=7c0aa11", { document: withDiff });
    const list = page.getByRole("navigation", { name: "文書の一覧" });
    await expect(list.getByRole("img", { name: "変更" })).toHaveCount(1);
    await expect(list.getByRole("img", { name: "追加" })).toHaveCount(1);
    await expect(list.getByRole("img", { name: "削除" })).toHaveCount(1);
    await expect(list.getByText("文書 3")).toHaveCSS("text-decoration-line", "line-through");
  });

  // base が無いときは出さない（正常系）
  test("change_markers_without_base", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", { document: withDiff });
    await expect(page.getByRole("navigation", { name: "文書の一覧" }).getByRole("img")).toHaveCount(0);
  });
});

test.describe("文書の一覧のドロワー", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // 文書を開くと閉じる（正常系）
  test("drawer_closes_on_navigate", async ({ page }) => {
    await openDoc(page);
    await page.getByRole("button", { name: "文書の一覧を開く" }).click();
    await page.getByRole("dialog", { name: "文書の一覧" }).getByRole("link", { name: "文書 2" }).click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-2/);
    await expect(page.getByRole("dialog", { name: "文書の一覧" })).toHaveCount(0);
  });

  // Esc で閉じ、開いたボタンへフォーカスを戻す（正常系）
  test("drawer_closes_on_escape", async ({ page }) => {
    await openDoc(page);
    const opener = page.getByRole("button", { name: "文書の一覧を開く" });
    await opener.click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "文書の一覧" })).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
});

type NavPage = { kind: "page"; title: string; path: string; items: never[]; change: "added" | "modified" | "deleted" | null };
type NavGroup = { kind: "group"; title: string; path: null; change: null; items: (NavPage | NavGroup)[] };

const navPage = (title: string, path: string, change: NavPage["change"] = null): NavPage => ({ kind: "page", title, path, items: [], change });
const navGroup = (title: string, items: NavGroup["items"]): NavGroup => ({ kind: "group", title, path: null, change: null, items });

/** group A（文書 1）・B（文書 5。base があれば変更）と 4 階層の入れ子（深い文書）を持つ文書の取得 */
const withGroups: Handler = ({ path, query }) => ({
  body: documentResponse({
    path,
    tabs: [
      {
        title: "規約",
        active: true,
        items: [
          navGroup("A", [navPage("文書 1", "docs/doc-1"), navPage("文書 2", "docs/doc-2")]),
          navGroup("B", [navPage("文書 5", "docs/doc-5", query.get("diff") === null ? null : "modified")]),
          navGroup("L1", [navGroup("L2", [navGroup("L3", [navGroup("L4", [navPage("深い文書", "docs/deep")])])])]),
        ],
      },
    ],
  }),
});

const navList = (page: Page) => page.getByRole("navigation", { name: "文書の一覧" });
const groupButton = (page: Page, name: string) => navList(page).getByRole("button", { name, exact: true });

test.describe("group の開閉ボタン", () => {
  // 開いている文書を含む group を開き、ほかの group を閉じて始める。山形のアイコンは読み上げから除外する（正常系）
  test("group_toggle_initial", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", { document: withGroups });
    await expect(groupButton(page, "A")).toHaveAttribute("aria-expanded", "true");
    await expect(groupButton(page, "B")).toHaveAttribute("aria-expanded", "false");
    await expect(navList(page).getByRole("link", { name: "文書 5" })).toHaveCount(0);
    await expect(groupButton(page, "A").locator("svg")).toHaveAttribute("aria-hidden", "true");
  });

  // クリックで配下を折りたたむ・開き、URL は変えない（正常系）
  test("group_toggle_click", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", { document: withGroups });
    const url = page.url();

    await groupButton(page, "B").click();

    await expect(groupButton(page, "B")).toHaveAttribute("aria-expanded", "true");
    await expect(navList(page).getByRole("link", { name: "文書 5" })).toBeVisible();
    await groupButton(page, "A").click();
    await expect(groupButton(page, "A")).toHaveAttribute("aria-expanded", "false");
    await expect(navList(page).getByRole("link", { name: "文書 1" })).toHaveCount(0);
    expect(page.url()).toBe(url);
  });

  // Enter・Space で配下を折りたたむ・開く（正常系）
  test("group_toggle_keyboard", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", { document: withGroups });
    await groupButton(page, "B").focus();

    await page.keyboard.press("Enter");
    await expect(groupButton(page, "B")).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Space");
    await expect(groupButton(page, "B")).toHaveAttribute("aria-expanded", "false");
  });

  // 開いている文書が変わったら、利用者が閉じた group でもその文書を含む group を開く（正常系）
  test("group_opens_when_current_changed", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", { document: withGroups });
    await groupButton(page, "B").click();
    await navList(page).getByRole("link", { name: "文書 5" }).click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-5/);
    await groupButton(page, "A").click();
    await expect(groupButton(page, "A")).toHaveAttribute("aria-expanded", "false");

    await page.goBack();

    await expect(page).toHaveURL(/\/sample\/docs\/doc-1/);
    await expect(groupButton(page, "A")).toHaveAttribute("aria-expanded", "true");
    await expect(navList(page).getByRole("link", { name: "文書 1" })).toHaveAttribute("aria-current", "page");
  });

  // 差分の表示を始めて変化のマーカーが配下に現れたら、その group を開く（正常系）
  test("group_opens_when_change_appeared", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", { document: withGroups });
    await expect(groupButton(page, "B")).toHaveAttribute("aria-expanded", "false");

    await page.getByRole("button", { name: /リビジョンを切り替える/ }).click();
    await page.getByRole("menuitem", { name: "別のリビジョンと比較" }).click();

    await expect(page).toHaveURL(/base=7c0aa11/);
    await expect(groupButton(page, "B")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("navigation", { name: "文書の一覧" }).getByRole("img", { name: "変更" })).toBeVisible();
  });

  // それ以外では、利用者が閉じた group を閉じたままにする（正常系）
  test("group_keeps_closed", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1?base=7c0aa11", { document: withGroups });
    await expect(groupButton(page, "B")).toHaveAttribute("aria-expanded", "true");
    await groupButton(page, "B").click();

    await navList(page).getByRole("link", { name: "文書 2" }).click();

    await expect(page).toHaveURL(/\/sample\/docs\/doc-2/);
    await expect(groupButton(page, "B")).toHaveAttribute("aria-expanded", "false");
  });

  // 入れ子の階層の数を制限せず、階層ごとに字下げする（正常系）
  test("group_nested", async ({ page }) => {
    await openDoc(page, "/sample/docs/deep", { document: withGroups });
    for (const name of ["L1", "L2", "L3", "L4"]) {
      await expect(groupButton(page, name)).toHaveAttribute("aria-expanded", "true");
    }
    const deep = navList(page).getByRole("link", { name: "深い文書" });
    await expect(deep).toHaveAttribute("aria-current", "page");
    const l1 = await boxOf(groupButton(page, "L1"));
    const l4 = await boxOf(groupButton(page, "L4"));
    expect(l4.x).toBeGreaterThan(l1.x);
    expect((await boxOf(deep)).x).toBeGreaterThan(l4.x);
  });

  // 画面幅が 48rem 未満のドロワーの文書の一覧でも、group を折りたたむ・開く。ドロワーは境目と閉じるボタンを持たない（正常系）
  test("group_toggle_in_drawer", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDoc(page, "/sample/docs/doc-1", { document: withGroups });
    await page.getByRole("button", { name: "文書の一覧を開く" }).click();
    const drawer = page.getByRole("dialog", { name: "文書の一覧" });
    const b = drawer.getByRole("button", { name: "B", exact: true });
    await expect(b).toHaveAttribute("aria-expanded", "false");

    await b.click();

    await expect(b).toHaveAttribute("aria-expanded", "true");
    await expect(drawer.getByRole("link", { name: "文書 5" })).toBeVisible();
    await expect(drawer.getByRole("separator", { name: "サイドバーの幅" })).toHaveCount(0);
    await expect(drawer.getByRole("button", { name: "サイドバーを閉じる" })).toHaveCount(0);
  });
});

const sidebar = (page: Page) => page.locator("#doc-sidebar");
const separator = (page: Page) => page.getByRole("separator", { name: "サイドバーの幅" });
const titleX = async (page: Page) => (await boxOf(page.getByRole("main").getByRole("heading", { level: 1 }))).x;

test.describe("サイドバーを閉じるボタン", () => {
  // サイドバーを開いているとき、読み上げ名とツールチップ `サイドバーを閉じる` のボタンを出す（正常系）
  test("sidebar_close_button", async ({ page }) => {
    await openDoc(page);
    const button = page.getByRole("button", { name: "サイドバーを閉じる" });
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(button).toHaveAttribute("aria-controls", "doc-sidebar");

    await button.hover();

    await expect(page.getByText("サイドバーを閉じる", { exact: true })).toBeVisible();
  });

  // クリックでサイドバーと境目を非表示にして本文を広げ、閉じた状態をブラウザに保存する（正常系）
  test("sidebar_close", async ({ page }) => {
    await openDoc(page);
    const before = await titleX(page);

    await page.getByRole("button", { name: "サイドバーを閉じる" }).click();

    await expect(page.getByRole("navigation", { name: "文書の一覧" })).toBeHidden();
    await expect(separator(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "サイドバーを開く" })).toBeVisible();
    expect(await titleX(page)).toBeLessThan(before);
    await page.reload();
    await expect(page.getByRole("button", { name: "サイドバーを開く" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "文書の一覧" })).toBeHidden();
  });

  // 画面幅が 48rem 未満のときは出さない（正常系）
  test("sidebar_close_hidden_when_narrow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDoc(page);
    await expect(page.getByRole("button", { name: "サイドバーを閉じる" })).toBeHidden();
    await expect(separator(page)).toBeHidden();
  });
});

test.describe("サイドバーを開くボタン", () => {
  // 閉じているとき、読み上げ名 `サイドバーを開く`・`aria-expanded="false"` のボタンを出し、クリックで閉じる前の幅で開いて保存する（正常系）
  test("sidebar_open_restores_width", async ({ page }) => {
    await openDoc(page);
    await separator(page).focus();
    await page.keyboard.press("End");
    await expect(separator(page)).toHaveAttribute("aria-valuenow", "480");
    await page.getByRole("button", { name: "サイドバーを閉じる" }).click();
    const button = page.getByRole("button", { name: "サイドバーを開く" });
    await expect(button).toHaveAttribute("aria-expanded", "false");

    await button.click();

    await expect(page.getByRole("navigation", { name: "文書の一覧" })).toBeVisible();
    expect((await boxOf(sidebar(page))).width).toBe(480);
    await page.reload();
    await expect(page.getByRole("navigation", { name: "文書の一覧" })).toBeVisible();
    expect((await boxOf(sidebar(page))).width).toBe(480);
  });
});

test.describe("サイドバーの境目", () => {
  // 既定の幅 240 で始め、読み上げ名と値の範囲を持つ（正常系）
  test("separator_initial", async ({ page }) => {
    await openDoc(page);
    await expect(separator(page)).toHaveAttribute("aria-valuenow", "240");
    await expect(separator(page)).toHaveAttribute("aria-valuemin", "192");
    await expect(separator(page)).toHaveAttribute("aria-valuemax", "480");
    expect((await boxOf(sidebar(page))).width).toBe(240);
  });

  // ドラッグで幅を変え、本文の左端をその分だけ動かし、変えた幅をブラウザに保存する（正常系）
  test("separator_drag", async ({ page }) => {
    await openDoc(page);
    const before = await titleX(page);
    const box = await boxOf(separator(page));
    const y = box.y + 40;

    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 80, y, { steps: 5 });
    await page.mouse.up();

    await expect(separator(page)).toHaveAttribute("aria-valuenow", "320");
    expect((await boxOf(sidebar(page))).width).toBe(320);
    expect(await titleX(page)).toBeCloseTo(before + 80, 0);
    await page.reload();
    await expect(separator(page)).toHaveAttribute("aria-valuenow", "320");
  });

  // ドラッグで最小・最大を超えない（正常系）
  test("separator_drag_range", async ({ page }) => {
    await openDoc(page);
    const box = await boxOf(separator(page));
    const x = box.x + box.width / 2;
    const y = box.y + 40;

    await page.mouse.move(x, y);
    await page.mouse.down();
    // 画面の中で、最小（192）より 48px 以上狭くなる位置へ動かす
    await page.mouse.move(x - 100, y, { steps: 5 });
    await expect(separator(page)).toHaveAttribute("aria-valuenow", "192");
    await page.mouse.move(x + 600, y, { steps: 5 });
    await page.mouse.up();

    await expect(separator(page)).toHaveAttribute("aria-valuenow", "480");
  });

  // ←→ で 16px、Home で最小、End で最大にする（正常系）
  test("separator_keyboard", async ({ page }) => {
    await openDoc(page);
    await separator(page).focus();

    await page.keyboard.press("ArrowRight");
    await expect(separator(page)).toHaveAttribute("aria-valuenow", "256");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(separator(page)).toHaveAttribute("aria-valuenow", "224");
    await page.keyboard.press("Home");
    await expect(separator(page)).toHaveAttribute("aria-valuenow", "192");
    await page.keyboard.press("End");
    await expect(separator(page)).toHaveAttribute("aria-valuenow", "480");
  });

  // ダブルクリックで既定の幅（240）に戻す（正常系）
  test("separator_double_click", async ({ page }) => {
    await openDoc(page);
    await separator(page).focus();
    await page.keyboard.press("End");

    await separator(page).dblclick();

    await expect(separator(page)).toHaveAttribute("aria-valuenow", "240");
  });
});

test.describe("パンくず", () => {
  // `{配信元の ID}` / `{タブ名}` / `{group}` / `{文書の名前}` を出し、配信元とタブだけをリンクにする（正常系）
  test("breadcrumb", async ({ page }) => {
    await openDoc(page);
    const crumb = page.getByRole("navigation", { name: "パンくず" });
    await expect(crumb.locator(".mantine-Breadcrumbs-breadcrumb")).toHaveText(["sample", "規約", "設計", "文書 1"]);
    await expect(crumb.getByRole("link")).toHaveText(["sample", "規約"]);
    await expect(crumb.getByText("文書 1")).toHaveAttribute("aria-current", "page");
  });

  // 配信元の ID のクリックで配信元のトップを開く（正常系）
  test("breadcrumb_source_link", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-2");
    await page.getByRole("navigation", { name: "パンくず" }).getByRole("link", { name: "sample" }).click();
    await expect(page).toHaveURL(/\/sample$/);
  });

  // タブ名のクリックでそのタブの一番上の文書を開く（正常系）
  test("breadcrumb_tab_link", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-2");
    await page.getByRole("navigation", { name: "パンくず" }).getByRole("link", { name: "規約" }).click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1/);
  });

  // 入れ子の group の中の文書では、外側から内側までの group を全て並べ、group はリンクにしない（正常系）
  test("breadcrumb_when_nested_group", async ({ page }) => {
    await openDoc(page, "/sample/docs/deep", { document: withGroups });
    const crumb = page.getByRole("navigation", { name: "パンくず" });
    await expect(crumb.locator(".mantine-Breadcrumbs-breadcrumb")).toHaveText(["sample", "規約", "L1", "L2", "L3", "L4", "深い文書"]);
    await expect(crumb.getByRole("link")).toHaveText(["sample", "規約"]);
    await expect(crumb.getByText("深い文書")).toHaveAttribute("aria-current", "page");
  });

  // 文書の無いタブでは `{配信元の ID}` / `{タブ名}` だけを出し、タブ名をリンクにしない（正常系）
  test("breadcrumb_when_empty_tab", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, tabs: TABS_WITH_DOCS }) }),
    });
    await page.getByRole("button", { name: "空" }).click();
    const crumb = page.getByRole("navigation", { name: "パンくず" });
    await expect(crumb.locator(".mantine-Breadcrumbs-breadcrumb")).toHaveText(["sample", "空"]);
    await expect(crumb.getByRole("link")).toHaveText(["sample"]);
    await expect(crumb.getByText("空")).toHaveAttribute("aria-current", "page");
  });

  // nav のどのタブにも無い文書は `{配信元の ID}` / `{文書の行の title}` / `{文書の名前}` を出し、配信元だけをリンクにする（正常系）
  test("breadcrumb_when_unlisted", async ({ page }) => {
    await openDoc(page, UNLISTED_URL, unlisted());
    const crumb = page.getByRole("navigation", { name: "パンくず" });
    await expect(crumb.locator(".mantine-Breadcrumbs-breadcrumb")).toHaveText(["sample", "メモ", "メモ 1"]);
    await expect(crumb.getByRole("link")).toHaveText(["sample"]);
    await expect(crumb.getByText("メモ 1")).toHaveAttribute("aria-current", "page");
  });

  // 文書の行を持たない検討事項の文書（kindTitle が null）は `{配信元の ID}` / `{文書の名前}` を出す（正常系）
  test("breadcrumb_when_no_kind_title", async ({ page }) => {
    await openDoc(page, "/sample/_decisions/D-1", unlisted(DECISION));
    const crumb = page.getByRole("navigation", { name: "パンくず" });
    await expect(crumb.locator(".mantine-Breadcrumbs-breadcrumb")).toHaveText(["sample", "D-1"]);
    await expect(crumb.getByText("D-1")).toHaveAttribute("aria-current", "page");
  });
});

test.describe("文書のタイトル", () => {
  // 文書の名前を見出し 1 に出す（正常系）
  test("doc_title", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-2");
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText("文書 2");
  });

  // 文書のタイトルを mdmark の見出し 1 と同じ大きさ・太さで出し、下に区切り線を表示する（正常系）
  test("doc_title_matches_mdmark_h1", async ({ page }) => {
    // 準備
    await openRendered(page);
    // 実行
    const title = await page.getByRole("main").getByRole("heading", { level: 1 }).evaluate((h1) => {
      const body = document.querySelector(".mdmark");
      const s = getComputedStyle(h1);
      // 区切り線は、タイトルと編集のボタンを並べる行の下に引く
      const row = h1.parentElement === null ? s : getComputedStyle(h1.parentElement);
      return {
        fontSize: parseFloat(s.fontSize),
        bodyFontSize: body === null ? 0 : parseFloat(getComputedStyle(body).fontSize),
        fontWeight: s.fontWeight,
        borderBottomWidth: row.borderBottomWidth,
        borderBottomStyle: row.borderBottomStyle,
      };
    });
    // 検証
    expect(title.fontSize).toBeCloseTo(title.bodyFontSize * 1.9, 1);
    expect(title.fontWeight).toBe("700");
    expect(title.borderBottomWidth).toBe("1px");
    expect(title.borderBottomStyle).toBe("solid");
  });

  // nav のどのタブにも無い文書は、文書の取得の name を見出し 1 に出す（正常系）
  test("doc_title_when_unlisted", async ({ page }) => {
    await openDoc(page, UNLISTED_URL, unlisted());
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText("メモ 1");
  });
});

test.describe("文書の情報", () => {
  // 種類のバッジ・文書のパス(等幅)・`更新 MM/DD HH:mm JST` を出し、time に ISO 8601 を持つ（正常系）
  test("doc_info", async ({ page }) => {
    await openDoc(page);
    const main = page.getByRole("main");
    await expect(main.locator("header").getByText("規約", { exact: true })).toBeVisible();
    await expect(main.locator("header code")).toHaveText("docs/doc-1");
    await expect(main.locator("header code")).toHaveCSS("font-family", /monospace/);
    const time = main.locator("time");
    await expect(time).toHaveText("更新 10/26 14:40 JST");
    await expect(time).toHaveAttribute("datetime", "2026-10-26T05:40:00Z");
  });

  // nav のどのタブにも無い文書は、種類のバッジに文書の行の title を出す（正常系）
  test("doc_info_when_unlisted", async ({ page }) => {
    await openDoc(page, UNLISTED_URL, unlisted());
    const header = page.getByRole("main").locator("header");
    await expect(header.getByText("メモ", { exact: true })).toBeVisible();
    await expect(header.getByText("規約", { exact: true })).toHaveCount(0);
  });

  // kindTitle が null の文書は、種類のバッジを出さない（正常系）
  test("doc_info_when_no_kind_title", async ({ page }) => {
    await openDoc(page, "/sample/_decisions/D-1", unlisted(DECISION));
    const header = page.getByRole("main").locator("header");
    await expect(header.locator("code")).toHaveText("_decisions/D-1");
    await expect(header.getByText("規約", { exact: true })).toHaveCount(0);
  });
});

test.describe("読み込み中の表示", () => {
  // 取得が 1 秒を超えたときだけ、タイトル・情報・本文のスケルトンを出す（正常系）
  test("loading_skeleton", async ({ page }) => {
    // 準備
    await mockApi(page, {
      document: ({ path }) => ({ body: documentResponse({ path }), delayMs: 2500 }),
    });
    // 実行
    await page.goto("/sample/docs/doc-1");
    // 検証
    const skeleton = page.getByLabel("文書を読み込んでいます");
    await expect(skeleton).toHaveCount(0);
    await expect(skeleton).toBeVisible();
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
  });

  // 前の文書があれば、取得の間も前の文書を出したままにする（正常系）
  test("loading_keeps_previous_doc", async ({ page }) => {
    // 準備
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({
        body: documentResponse({ path }),
        delayMs: path === "docs/doc-2" ? 2000 : 0,
      }),
    });
    // 実行
    await page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: "文書 2" }).click();
    // 検証
    await page.waitForTimeout(1500);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText("文書 1");
    await expect(page.getByLabel("文書を読み込んでいます")).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText("文書 2");
  });
});

test.describe("差分の案内", () => {
  // base があり Git の配信元のとき、比較元と比較先の選択と解除のボタンを出す（正常系）
  test("diff_banner_visible", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1?base=7c0aa11", { document: withDiff });
    const banner = page.getByRole("region", { name: "差分" });
    await expect(banner.getByRole("combobox", { name: "比較元" })).toHaveValue(/7c0aa11/);
    await expect(banner.getByRole("combobox", { name: "比較先" })).toHaveValue(/develop/);
    await expect(banner.getByRole("button", { name: "差分の強調を解除" })).toBeVisible();
  });

  // base が無いときは出さない（正常系）
  test("diff_banner_hidden_without_base", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", { document: withDiff });
    await expect(page.getByRole("region", { name: "差分" })).toHaveCount(0);
  });

  // Git 管理外の配信元では出さない（正常系）
  test("diff_banner_hidden_when_non_git", async ({ page }) => {
    await openDoc(page, "/notes/docs/doc-1?base=7c0aa11", {
      document: ({ source, path }) => ({
        body: documentResponse({ source, path, ref: null, diff: null }),
      }),
      refs: () => ({ body: { git: false, defaultRef: "", branches: [], tags: [], commits: [] } }),
    });
    await expect(page.getByRole("region", { name: "差分" })).toHaveCount(0);
  });
});

test.describe("比較元の選択", () => {
  // 選択肢はリビジョンのメニューと同じ並びで、一覧に無い base は先頭に追加する。再選択すると base を書き換える（正常系）
  test("base_select", async ({ page }) => {
    // 準備
    await openDoc(page, "/sample/docs/doc-1?base=zzz9999", { document: withDiff });
    const select = page.getByRole("combobox", { name: "比較元" });
    // 実行
    await select.click();
    // 検証
    await expect(page.getByRole("option")).toHaveText([
      "zzz9999",
      "develop",
      "feat/frontend/react-spa",
      "v0.1.0",
      "8b1d4e0",
      "7c0aa11",
    ]);
    await page.getByRole("option", { name: "v0.1.0" }).click();
    await expect(page).toHaveURL(/base=v0\.1\.0/);
  });
});

test.describe("比較先の選択", () => {
  // 開いているリビジョンを初期値にし、再選択すると rev を書き換える（正常系）
  test("head_select", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1?base=7c0aa11", { document: withDiff });
    const select = page.getByRole("combobox", { name: "比較先" });
    await expect(select).toHaveValue(/develop/);
    await select.click();
    await page.getByRole("option", { name: "v0.1.0" }).click();
    await expect(page).toHaveURL(/rev=v0\.1\.0/);
  });
});

test.describe("差分の強調を解除", () => {
  // クリックで base を解除した同じ文書を開き、マーカーを削除する（正常系）
  test("diff_clear", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1?base=7c0aa11", { document: withDiff });
    await page.getByRole("button", { name: "差分の強調を解除" }).click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1$/);
    await expect(page.getByRole("region", { name: "差分" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "文書の一覧" }).getByRole("img")).toHaveCount(0);
  });

  // base を解除したら、本文の差分の強調を解除する（正常系）
  test("diff_clear_body", async ({ page }) => {
    await openRendered(page, "/sample/docs/doc-1?base=7c0aa11", { document: withDiff });
    await expect(page.locator(".mdmark-diff-block")).not.toHaveCount(0);
    await page.getByRole("button", { name: "差分の強調を解除" }).click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1$/);
    await expect(page.locator(".mdmark-diff-block")).toHaveCount(0);
    await expect(page.getByText("変更後の本文")).toBeVisible();
  });
});

test.describe("文書の本文の差分", () => {
  const block = (page: Page, kind: "add" | "del") =>
    page.locator(`.mdmark-diff-block[data-kind="${kind}"]`);

  // base があるときは比較元の本文と比べ、変わったブロックを本文の中で強調する（正常系）
  test("body_diff_highlight", async ({ page }) => {
    await openRendered(page, "/sample/docs/doc-1?base=7c0aa11", { document: withDiff });
    await expect(block(page, "add")).toContainText("変更後の本文");
    await expect(page.locator(".mdmark-diff-block").filter({ hasText: "同じ本文" })).toHaveCount(0);
  });

  // 比較元にだけあるブロックを、削除したブロックとして本文の中で強調する（正常系）
  test("body_diff_highlight_when_block_deleted", async ({ page }) => {
    await openRendered(page, "/sample/docs/doc-1?base=7c0aa11", {
      document: ({ path, query }) => {
        const before = query.get("diff") === null && query.get("ref") === "7c0aa11";
        return {
          body: documentResponse({
            path,
            ref: before ? "7c0aa11" : "develop",
            markdown: `# 文書 1\n\n## 概要\n\n同じ本文\n\n${before ? "削除した本文\n\n" : ""}## 関連\n\n末尾の本文\n`,
            diff: before ? null : { base: "7c0aa11", change: "modified", changedItems: ["概要"] },
          }),
        };
      },
    });
    await expect(block(page, "del")).toContainText("削除した本文");
    await expect(page.locator(".mdmark-diff-block").filter({ hasText: "同じ本文" })).toHaveCount(0);
  });

  /** 比較元（7c0aa11）と比較先（8b1d4e0）で、本文と `linkRef` の異なる文書を返却する */
  const revisions = (markdown: (ref: string, isBase: boolean) => string): Handler =>
    ({ path, query }) => {
      const isBase = query.get("diff") === null && query.get("ref") === "7c0aa11";
      const linkRef = isBase ? "7c0aa11" : "8b1d4e0";
      return {
        body: documentResponse({
          path,
          ref: isBase ? "7c0aa11" : "develop",
          linkRef,
          tableKeys: [],
          markdown: markdown(linkRef, isBase),
          diff: isBase ? null : { base: "7c0aa11", change: "modified", changedItems: ["概要"] },
        }),
      };
    };
  /** 変換が作成する、本文の画像と GitHub へのリンク */
  const linked = (ref: string) =>
    `![構成図](/_api/sources/sample/files/docs/a.png?ref=${ref}) と [設定](https://github.com/o/r/blob/${ref}/conf.yaml)`;
  const mockImage = (page: Page) =>
    page.route("**/_api/sources/sample/files/**", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>',
      }),
    );
  const changedMarks = (page: Page) => page.locator(".mdmark-side-toc-changed");

  // URL のリビジョンのみが異なる画像とリンクは、段落・表のセル・埋め込みの値のどれも強調せず、内容が変わったブロックのみを強調する（正常系）
  test("body_diff_highlight_when_only_link_ref_changed", async ({ page }) => {
    const document = revisions((ref, isBase) =>
      [
        "# 文書 1",
        "## 概要",
        `段落の ${linked(ref)}`,
        "## 一覧",
        `| 名前 | 参照 |\n| --- | --- |\n| 表のセル | ${linked(ref)} |`,
        "## 埋め込み",
        `- 埋め込みの値の ${linked(ref)}`,
        "## 関連",
        isBase ? "変更前の本文" : "変更後の本文",
        "",
      ].join("\n\n"),
    );
    await mockApi(page, { document });
    await mockImage(page);
    await page.goto("/sample/docs/doc-1?base=7c0aa11");

    await expect(block(page, "add")).toHaveCount(1);
    await expect(block(page, "add")).toContainText("変更後の本文");
    await expect(changedMarks(page)).toHaveCount(1);
    await expect(page.locator(".mdmark-diff-block").filter({ hasText: "設定" })).toHaveCount(0);
    await expect(page.getByRole("img", { name: "構成図" })).toHaveCount(3);
  });

  // URL のリビジョンに加えて周りの内容も異なる段落・表のセル・埋め込みの値は、それぞれ強調する（正常系）
  test("body_diff_highlight_when_linked_content_changed", async ({ page }) => {
    const document = revisions((ref, isBase) => {
      const change = isBase ? "変更前" : "変更後";
      return [
        "# 文書 1",
        "## 概要",
        `${change}の段落の ${linked(ref)}`,
        "## 一覧",
        `| 名前 | 参照 |\n| --- | --- |\n| 同じ行 | ${linked(ref)} |\n| ${change}の行 | ${linked(ref)} |`,
        "## 埋め込み",
        `- 同じ項目の ${linked(ref)}\n- ${change}の項目の ${linked(ref)}`,
        "",
      ].join("\n\n");
    });
    await mockApi(page, { document });
    await mockImage(page);
    await page.goto("/sample/docs/doc-1?base=7c0aa11");

    await expect(block(page, "add")).toHaveCount(3);
    await expect(block(page, "add").filter({ hasText: "変更後の段落" })).toHaveCount(1);
    await expect(page.locator('tr.mdmark-diff-block[data-kind="add"]')).toContainText("変更後の行");
    await expect(page.locator('li.mdmark-diff-block[data-kind="add"]')).toContainText("変更後の項目");
    await expect(changedMarks(page)).toHaveCount(3);
  });

  // 文書に直接記載された GitHub の URL の commit が変わったときは、内容の変更として強調する（正常系）
  test("body_diff_highlight_when_direct_url_changed", async ({ page }) => {
    await openRendered(page, "/sample/docs/doc-1?base=7c0aa11", {
      document: revisions(
        (_, isBase) =>
          `# 文書 1\n\n## 概要\n\n[実装](https://github.com/o/r/blob/${isBase ? "1111111" : "2222222"}/a.py)\n`,
      ),
    });
    await expect(block(page, "add")).toHaveCount(1);
    await expect(block(page, "add")).toContainText("実装");
    await expect(changedMarks(page)).toHaveCount(1);
  });

  // 比較元にのみある画像は、比較元のリビジョンの URL のまま、削除したブロックとして出す（正常系）
  test("body_diff_highlight_when_image_deleted", async ({ page }) => {
    await mockApi(page, {
      document: revisions(
        (ref, isBase) =>
          `# 文書 1\n\n## 概要\n\n同じ本文\n\n${isBase ? `削除した ${linked(ref)}\n\n` : ""}## 関連\n\n末尾の本文\n`,
      ),
    });
    await mockImage(page);
    await page.goto("/sample/docs/doc-1?base=7c0aa11");

    await expect(block(page, "del")).toHaveCount(1);
    await expect(block(page, "del").getByRole("img", { name: "構成図" })).toHaveAttribute(
      "src",
      "/_api/sources/sample/files/docs/a.png?ref=7c0aa11",
    );
  });

  // base が無いときは強調しない（正常系）
  test("body_diff_highlight_without_base", async ({ page }) => {
    await openRendered(page, "/sample/docs/doc-1", { document: withDiff });
    await expect(page.getByText("変更後の本文")).toBeVisible();
    await expect(page.locator(".mdmark-diff-block")).toHaveCount(0);
  });
});

test.describe("変換の失敗", () => {
  const failed = (error: Record<string, unknown>): Overrides => ({
    document: ({ path }) => ({
      body: documentResponse({ path, markdown: null, tableKeys: [], conversionError: error as never }),
    }),
  });

  // 制限時間の超過のとき、見出し・説明・種類/スクリプト/原因の一覧を出し、本文を描かない（正常系）
  test("conversion_error_when_timeout", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", failed({
      reason: "timeout",
      kind: "custom",
      script: "scripts/convert.py",
      detail: "1 秒を超えました",
    }));
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("本文を変換できませんでした");
    await expect(alert).toContainText("配信元の変換のスクリプトが制限時間を超えたため、止めました。スクリプトを修正してから、再読み込みしてください。");
    await expect(alert.locator("dt")).toHaveText(["種類", "スクリプト", "原因"]);
    await expect(alert.locator("dd")).toHaveText(["custom", "scripts/convert.py", "1 秒を超えました"]);
    await expect(page.getByRole("heading", { level: 2, name: "概要" })).toHaveCount(0);
  });

  // YAML を読み込めないとき、ファイル/場所/原因の一覧を出す（正常系）
  test("conversion_error_when_invalid_yaml", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", failed({
      reason: "invalid_yaml",
      kind: "sample",
      file: "docs/doc-1.yaml",
      line: 3,
      column: 5,
      detail: "mapping values are not allowed here",
    }));
    const alert = page.getByRole("alert");
    await expect(alert.locator("dt")).toHaveText(["ファイル", "場所", "原因"]);
    await expect(alert.locator("dd").nth(1)).toHaveText("3 行 5 列");
  });
});

test.describe("再読み込み", () => {
  // クリックで同じ条件の文書の取得を再度呼び出す（正常系）
  test("reload_button", async ({ page }) => {
    // 準備
    const api = await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({
        body: documentResponse({
          path,
          markdown: null,
          conversionError: { reason: "exit", kind: "custom", script: "s.py", detail: "失敗" },
        }),
      }),
    });
    const before = api.callsOf("document").length;
    // 実行
    await page.getByRole("button", { name: "再読み込み" }).click();
    // 検証
    await expect.poll(() => api.callsOf("document").length).toBeGreaterThan(before);
  });
});

test.describe("文書が無いことの表示", () => {
  const withTabs: Overrides = {
    document: ({ path }) => ({ body: documentResponse({ path, tabs: TABS_WITH_DOCS }) }),
  };

  // 見出し `{タブ名}の文書はありません` と、リビジョンつきの説明を出す（正常系）
  test("empty_tab_message", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", withTabs);
    await page.getByRole("button", { name: "空" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "空の文書はありません" })).toBeVisible();
    await expect(
      page.getByText("このタブの nav.tabs[2].paths に当たる文書が、リビジョン develop にありません。"),
    ).toBeVisible();
  });

  // Git 管理外の配信元ではリビジョンを省く（正常系）
  test("empty_tab_message_when_non_git", async ({ page }) => {
    await openDoc(page, "/notes/docs/doc-1", {
      document: ({ source, path }) => ({
        body: documentResponse({ source, path, ref: null, tabs: TABS_WITH_DOCS }),
      }),
    });
    await page.getByRole("button", { name: "空" }).click();
    await expect(
      page.getByText("このタブの nav.tabs[2].paths に当たる文書が にありません。"),
    ).toBeVisible();
  });
});

test.describe("本文", () => {
  // 最初の見出し 1 を除いて描く(見出し 1 は文書のタイトルだけ)（正常系）
  test("body_without_first_h1", async ({ page }) => {
    await openRendered(page);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveCount(1);
  });

  for (const width of [1920, 2880]) {
    // 本文の幅は画面の幅から左右の余白・サイドバー・間隔を除いた幅で、広い画面でも上限を持たない（正常系）
    test(`body_width_without_upper_limit_${width}`, async ({ page }) => {
      // 準備
      await page.setViewportSize({ width, height: 1080 });
      await openRendered(page);

      // 実行
      const box = await boxOf(page.getByRole("main"));
      const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);

      // 検証（左右の余白 16px ずつ・サイドバー 240px・間隔 24px）
      expect(box.width).toBeCloseTo(clientWidth - 296, 0);
    });
  }

  for (const [width, height] of [[390, 844], [768, 1024], [1280, 800]] as const) {
    // 本文の表の横スクロールの範囲の右端は、mdmark がコメントの余白の列を描かない狭い幅では本文の右端に、
    // 描く広い幅では mdmark の本文の列の右端にそろい、列の合計が超える表は表の中で横にスクロールする（正常系）
    test(`body_table_right_edge_${width}`, async ({ page }) => {
      // 準備（余白のマーカーを出すコメント 1 件と、横にはみ出す 12 列の表）
      await seed(page, [TWO_COMMENTS[0]]);
      const columns = Array.from({ length: 12 }, (_, i) => `列 ${i + 1}`);
      const markdown = [
        "# 文書 1",
        "",
        "## 概要",
        "",
        "一覧のページングは先頭から数えます。",
        "",
        '<!-- table: {"kind": "data"} -->',
        "",
        `| ${columns.join(" | ")} |`,
        `| ${columns.map(() => "---").join(" | ")} |`,
        `| ${columns.map((name) => `${name} の長い値です`).join(" | ")} |`,
        "",
        "<!-- /table -->",
        "",
      ].join("\n");
      await page.setViewportSize({ width, height });

      // 実行
      await openRendered(page, "/sample/docs/doc-1", {
        document: ({ path }) => ({ body: documentResponse({ path, markdown }) }),
      });
      await expect(page.getByRole("columnheader", { name: /^列 1 / })).toBeVisible();
      await expect(page.locator(".mdmark-comment-mark")).toHaveCount(1);
      const tableScroll = page.locator(".mdmark .mdmark-table-scroll").first();
      const margin = await page.locator(".mdmark-comment-margin").evaluate((element) => element.getBoundingClientRect().width);
      const marginDrawn = margin > 0;
      const reference = await boxOf(marginDrawn ? page.locator(".mdmark-content") : page.getByRole("main"));

      // 検証（390px では余白の列を描かない）
      if (width === 390) expect(marginDrawn).toBe(false);
      // 検証（1280px では余白の列を描く）
      if (width === 1280) expect(marginDrawn).toBe(true);
      // 検証（表の横スクロールの範囲の右端が基準の右端にそろう）
      const scrollBox = await boxOf(tableScroll);
      expect(scrollBox.x + scrollBox.width).toBeCloseTo(reference.x + reference.width, 0);
      // 検証（表は表の中で横にスクロールし、画面全体は横にスクロールしない）
      expect(await tableScroll.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      ).toBe(true);
    });
  }

  for (const [width, height] of [[390, 844], [768, 1024], [1280, 800]] as const) {
    // 表のメニューのボタンを持つ表がはみ出す場合は、横スクロールの範囲の右にボタンの場所を取り、
    // ボタンの右端を、mdmark がコメントの余白の列を描かない狭い幅では本文の右端に、描く広い幅では mdmark の本文の列の右端にそろえる（正常系）
    test(`body_table_menu_button_right_edge_${String(width)}`, async ({ page }) => {
      // 準備（余白のマーカーを出すコメント 1 件と、表のメニューのボタンを持ち横にはみ出す 12 列の表）
      await seed(page, [TWO_COMMENTS[0]]);
      const columns = Array.from({ length: 12 }, (_, i) => `列 ${String(i + 1)}`);
      const markdown = [
        "# 文書 1",
        "",
        "## 概要",
        "",
        "一覧のページングは先頭から数えます。",
        "",
        '<!-- table: {"kind": "data", "features": {"columns": {}}} -->',
        "",
        `| ${columns.join(" | ")} |`,
        `| ${columns.map(() => "---").join(" | ")} |`,
        `| ${columns.map((name) => `${name} の長い値です`).join(" | ")} |`,
        "",
        "<!-- /table -->",
        "",
      ].join("\n");
      await page.setViewportSize({ width, height });

      // 実行
      await openRendered(page, "/sample/docs/doc-1", {
        document: ({ path }) => ({ body: documentResponse({ path, markdown }) }),
      });
      const menuButton = page.getByTitle("表のメニュー", { exact: true });
      await expect(menuButton).toBeVisible();
      await expect(page.locator(".mdmark-comment-mark")).toHaveCount(1);
      const tableScroll = page.locator(".mdmark .mdmark-table-scroll").first();
      const margin = await page.locator(".mdmark-comment-margin").evaluate((element) => element.getBoundingClientRect().width);
      const reference = await boxOf(margin > 0 ? page.locator(".mdmark-content") : page.getByRole("main"));

      // 検証（ボタンの右端が基準の右端にそろう）
      const buttonBox = await boxOf(menuButton);
      expect(buttonBox.x + buttonBox.width).toBeCloseTo(reference.x + reference.width, 0);
      // 検証（ボタンは横スクロールの範囲の右にあり、見出しに重ならない）
      const scrollBox = await boxOf(tableScroll);
      expect(scrollBox.x + scrollBox.width).toBeLessThanOrEqual(buttonBox.x + 0.5);
      // 検証（表は表の中で横にスクロールし、画面全体は横にスクロールしない）
      expect(await tableScroll.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      ).toBe(true);
    });
  }

  // 本文には画面の基本のスタイル（Tailwind の Preflight）を当てず、単独の mdmark と同じ見た目で描く（正常系）
  test("body_without_preflight", async ({ page }) => {
    // 準備
    const markdown = [
      "# 文書 1",
      "",
      "## 概要",
      "",
      "- 項目 1",
      "- 項目 2",
      "",
      "#### 見出し 4",
      "",
      "```bash",
      "dev-docs serve",
      "```",
      "",
      '<!-- map: {"title": "フロー"} -->',
      "",
      "```mermaid",
      "sequenceDiagram",
      "  participant A as 画面",
      "  participant B as サーバー",
      "  A->>B: 要求",
      "  B-->>A: 応答",
      "```",
      "",
      "<!-- /map -->",
      "",
    ].join("\n");
    await openRendered(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, markdown }) }),
    });
    // map の図は見出しより後に描き終わるため、閉じた凡例が描かれるまで待つ
    await expect(page.locator(".mdmark .mdmark-diagram-legend[hidden]")).toBeAttached();
    // 実行
    const styles = await page.locator(".mdmark").evaluate((body) => {
      const style = (selector: string, pseudo: string | null = null) => {
        const element = body.querySelector(selector);
        return element === null ? null : getComputedStyle(element, pseudo);
      };
      return {
        listStyle: style("ul:not([class]) > li")?.listStyleType,
        h4Weight: style("h4")?.fontWeight,
        h4MarginBottom: style("h4")?.marginBottom,
        preFont: style("pre")?.fontFamily,
        boxSizing: style("p, li")?.boxSizing,
        beforeBoxSizing: style("h2", "::before")?.boxSizing,
        nodeBoxSizing: style(".mdmark-diagram-node")?.boxSizing,
        buttonBoxSizing: style(".mdmark-code-copy")?.boxSizing,
        hiddenLegend: style(".mdmark-diagram-legend[hidden]")?.display,
      };
    });
    // 検証
    expect(styles.listStyle).toBe("disc");
    expect(styles.h4Weight).toBe("700");
    expect(styles.h4MarginBottom).not.toBe("0px");
    expect(styles.preFont).toBe("monospace");
    expect(styles.boxSizing).toBe("content-box");
    expect(styles.beforeBoxSizing).toBe("content-box");
    // mdmark が box-sizing を指定する要素は mdmark の値、指定しないボタンはブラウザの既定の値で描く
    expect(styles.nodeBoxSizing).toBe("border-box");
    expect(styles.buttonBoxSizing).toBe("border-box");
    // シーケンス図の参加者のノードは、隣のノードと重ならない
    const nodes = page.locator(".mdmark .mdmark-diagram-node");
    await expect(nodes).toHaveCount(2);
    const left = await boxOf(nodes.filter({ hasText: "画面" }));
    const right = await boxOf(nodes.filter({ hasText: "サーバー" }));
    expect(left.x + left.width).toBeLessThanOrEqual(right.x);
    // mdmark が hidden を付けて表示する要素は、mdmark の値で描く（Preflight の [hidden] の !important を当てない）
    expect(styles.hiddenLegend).toBe("flex");
  });

  // 本文の外（文書の一覧）には画面の基本のスタイルを当てたままにする（正常系）
  test("frame_keeps_preflight", async ({ page }) => {
    // 準備
    await openRendered(page);
    // 実行
    const sidebarList = await page
      .getByRole("navigation", { name: "文書の一覧" })
      .locator("ul")
      .first()
      .evaluate((ul) => ({ listStyle: getComputedStyle(ul).listStyleType, boxSizing: getComputedStyle(ul).boxSizing }));
    const hiddenDisplay = await page.getByRole("navigation", { name: "文書の一覧" }).evaluate((nav) => {
      const hidden = document.createElement("ul");
      hidden.className = "mdmark-diagram-legend";
      hidden.hidden = true;
      nav.append(hidden);
      return getComputedStyle(hidden).display;
    });
    // 検証
    expect(sidebarList).toEqual({ listStyle: "none", boxSizing: "border-box" });
    expect(hiddenDisplay).toBe("none");
  });

  // 本文の左端をパンくず・文書のタイトルと同じ位置にし、本文の左右と上に余白を置かない（正常系）
  test("body_left_aligned_with_title", async ({ page }) => {
    // 準備
    await openRendered(page);
    // 実行
    const title = await boxOf(page.getByRole("main").getByRole("heading", { level: 1 }));
    const paragraph = await boxOf(page.locator(".mdmark p").first());
    const padding = await page.locator(".mdmark").evaluate((body) => {
      const s = getComputedStyle(body);
      return [s.paddingTop, s.paddingLeft, s.paddingRight];
    });
    // 検証
    expect(Math.round(paragraph.x)).toBe(Math.round(title.x));
    expect(padding).toEqual(["0px", "0px", "0px"]);
  });

  // 同じ配信元の文書へのリンクは、画面を再読み込みせず rev を保って開く（正常系）
  test("body_internal_link", async ({ page }) => {
    // 準備
    await openRendered(page, "/sample/docs/doc-1?rev=develop");
    await page.evaluate(() => {
      (window as unknown as { __spa: boolean }).__spa = true;
    });
    // 実行
    await page.getByRole("link", { name: "文書 2", exact: true }).last().click();
    // 検証
    await expect(page).toHaveURL(/\/sample\/docs\/doc-2\?rev=develop$/);
    expect(await page.evaluate(() => (window as unknown as { __spa?: boolean }).__spa)).toBe(true);
  });

  // 別の配信元の文書へのリンクは、画面を再読み込みせず、rev と base を引き継がずにその配信元の文書を開く（正常系）
  test("body_foreign_link", async ({ page }) => {
    // 準備
    const markdown = ["# 文書 1", "", "## 概要", "", "[plain の文書](/plain/docs/p1.yaml)", ""].join("\n");
    const api = await openRendered(page, "/sample/docs/doc-1?rev=develop&base=old", {
      document: ({ source, path }) => ({
        body: documentResponse({
          source,
          path,
          ...(source === "plain" ? { name: "plain の文書 1" } : { markdown }),
        }),
      }),
    });
    await page.evaluate(() => {
      (window as unknown as { __spa: boolean }).__spa = true;
    });
    // 実行
    await page.getByRole("link", { name: "plain の文書", exact: true }).click();
    // 検証
    await expect(page).toHaveURL(/\/plain\/docs\/p1\.yaml$/);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText("plain の文書 1");
    const requested = api.callsOf("document").at(-1)?.request;
    expect(requested?.source).toBe("plain");
    expect(requested?.query.get("ref")).toBeNull();
    expect(requested?.query.get("diff")).toBeNull();
    expect(await page.evaluate(() => (window as unknown as { __spa?: boolean }).__spa)).toBe(true);
  });

  // 画面の API（/_api/）を指す本文のリンクでは、画面を移らない（正常系）
  test("body_api_link", async ({ page }) => {
    // 準備
    const markdown = ["# 文書 1", "", "## 概要", "", "[画像](/_api/sources/sample/files/docs/a.png)", ""].join("\n");
    await openRendered(page, "/sample/docs/doc-1?rev=develop", {
      document: ({ source, path }) => ({ body: documentResponse({ source, path, markdown }) }),
    });
    // 実行
    await page.getByRole("link", { name: "画像", exact: true }).click();
    // 検証
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1\?rev=develop$/);
    await expect(page.getByRole("heading", { level: 2, name: "概要" })).toBeVisible();
  });

  // 外の URL は別のタブで開く（正常系）
  test("body_external_link", async ({ page, context }) => {
    // 準備
    await context.route("https://example.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<title>example</title>" }),
    );
    await openRendered(page);
    // 実行
    const popup = page.waitForEvent("popup");
    await page.getByRole("link", { name: "公式" }).click();
    // 検証
    expect((await popup).url()).toBe("https://example.com/");
  });

  // 文書の取得が GitHub の URL に書き換えた、配信していない先への相対リンクは別のタブで開き、文書の画面はそのままにする（正常系）
  test("body_unserved_link", async ({ page, context }) => {
    // 準備
    const url = "https://github.com/shuhei1101/dev-docs/blob/0123456789abcdef0123456789abcdef01234567/project-index.yaml";
    await context.route("https://github.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<title>github</title>" }),
    );
    const markdown = ["# 文書 1", "", "## 概要", "", `[配信元の設定ファイル](${url})`, ""].join("\n");
    await openRendered(page, "/sample/docs/doc-1?rev=develop", {
      document: ({ source, path }) => ({ body: documentResponse({ source, path, markdown }) }),
    });
    // 実行
    const popup = page.waitForEvent("popup");
    await page.getByRole("main").getByRole("link", { name: "配信元の設定ファイル" }).click();
    // 検証
    expect((await popup).url()).toBe(url);
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1\?rev=develop$/);
    await expect(page.getByRole("heading", { level: 2, name: "概要" })).toBeVisible();
  });

  // mdmark が Mermaid の図の click のノードをリンクにしたものも、本文のリンクと同じく rev を保って開く（正常系）
  test("body_mermaid_click_link", async ({ page }) => {
    // 準備
    const markdown = [
      "# 文書 1",
      "",
      "## 概要",
      "",
      "```mermaid",
      "classDiagram",
      "  class 受付",
      '  click 受付 href "./doc-2"',
      "```",
      "",
    ].join("\n");
    await openRendered(page, "/sample/docs/doc-1?rev=develop", {
      document: ({ path }) => ({ body: documentResponse({ path, markdown }) }),
    });
    const node = page.locator('.mdmark a[href="./doc-2"]:visible');
    await expect(node).toHaveCount(1);
    // 実行
    await node.click();
    // 検証
    await expect(page).toHaveURL(/\/sample\/docs\/doc-2\?rev=develop$/);
  });

  // 本文の中の存在しない文書へのリンクは見つからない画面を出す（異常系）
  test("body_internal_link_when_missing", async ({ page }) => {
    // 準備
    await openRendered(page, "/sample/docs/doc-1", {
      document: ({ path }) =>
        path === "docs/doc-2"
          ? problem(404, { missing: "doc", value: "docs/doc-2" })
          : { body: documentResponse({ path }) },
    });
    // 実行
    await page.getByRole("link", { name: "文書 2", exact: true }).last().click();
    // 検証
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("文書が見つかりません");
  });

  // `table.pin_default` を指定せず、横にはみ出す表も描いた直後はどの列も留めない（正常系）
  test("body_table_no_pinned_column_initially", async ({ page }) => {
    // 準備
    const columns = Array.from({ length: 12 }, (_, i) => `列 ${i + 1}`);
    const markdown = [
      "# 文書 1",
      "",
      "## 概要",
      "",
      '<!-- table: {"kind": "data"} -->',
      "",
      `| ${columns.join(" | ")} |`,
      `| ${columns.map(() => "---").join(" | ")} |`,
      ...Array.from({ length: 3 }, (_, row) => `| ${columns.map((name) => `${name} の ${row + 1} 行目の長い値です`).join(" | ")} |`),
      "",
      "<!-- /table -->",
      "",
    ].join("\n");
    await page.setViewportSize({ width: 1280, height: 800 });
    // 実行
    await openRendered(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, markdown }) }),
    });
    await expect(page.getByRole("columnheader", { name: /^列 1 / })).toBeVisible();
    // 検証（表が横にはみ出している）
    const table = page.locator(".mdmark table").first();
    await expect
      .poll(() => table.evaluate((element) => element.scrollWidth > (element.parentElement?.clientWidth ?? 0)))
      .toBe(true);
    // 検証（ピン止めの機能を持つ表で、どの列も留めていない）
    await expect(page.locator(".mdmark .mdmark-pin")).not.toHaveCount(0);
    await expect(page.locator(".mdmark .is-pinned-col")).toHaveCount(0);
    await expect(page.locator('.mdmark .mdmark-pin[aria-pressed="true"]')).toHaveCount(0);
  });
});

const FILLER = "段落の本文。\n\n".repeat(60);
const DOC_2_URL = "/sample/docs/doc-2";

/**
 * 項目の見出しへの移動を確認する文書 2 件。
 * 文書 2 は変換スクリプトの文書で、分類の見出し `詳細の手順` と項目 `detail-01` の見出しが同じ文字になる
 */
const withItemHeadings: Overrides = {
  document: ({ path, query }) => ({
    body:
      path === "docs/doc-2"
        ? documentResponse({
            path,
            ref: query.get("ref") ?? "develop",
            name: "文書 2",
            markdown: [
              "# 文書 2",
              "",
              "## 詳細の手順",
              "",
              "### 準備",
              "",
              "[同じ文書の項目](./doc-2#detail-01)",
              "",
              FILLER,
              "[同じ文書の無い項目](./doc-2#none)",
              "",
              "### 詳細の手順",
              "",
              FILLER,
              "## 閉じた節",
              '<!-- section: {"open": false} -->',
              "",
              "### 閉じた項目",
              "",
              "閉じた項目の本文",
              "",
              FILLER,
            ].join("\n"),
            itemAnchors: {
              "prepare-01": "準備",
              "detail-01": "詳細の手順-1",
              "closed-01": "閉じた項目",
            },
          })
        : documentResponse({
            path,
            ref: query.get("ref") ?? "develop",
            markdown: [
              "# 文書 1",
              "",
              "## 概要",
              "",
              FILLER,
              "[別の文書の項目](./doc-2#detail-01)",
              "",
              `[別の文書の見出し](./doc-2#${encodeURIComponent("詳細の手順-1")})`,
              "",
              "[別の文書の無い項目](./doc-2#none)",
              "",
            ].join("\n"),
          }),
  }),
};

const bodyArea = (page: Page) => page.locator('[data-scroll-restoration-id="doc-body"]');
const bodyTop = (page: Page) => bodyArea(page).evaluate((element) => element.scrollTop);
/** 見出しの ID で本文の見出しを引く */
const headingOf = (page: Page, id: string) => page.locator(`.mdmark [id="${id}"]`);
/** URL の `#` 以降（デコードした値） */
const hashOf = (page: Page) => decodeURIComponent(new URL(page.url()).hash.slice(1));
const historyLength = (page: Page) => page.evaluate(() => window.history.length);

test.describe("本文の見出しへの移動", () => {
  // 項目を指すリンクで別の文書を開くと、rev を保ち、履歴を 1 件だけ増やして、その項目の見出しへ移る（正常系）
  test("body_item_link", async ({ page }) => {
    // 準備
    await openRendered(page, "/sample/docs/doc-1?rev=develop", withItemHeadings);
    const before = await historyLength(page);
    // 実行
    await page.getByRole("link", { name: "別の文書の項目", exact: true }).click();
    // 検証
    await expect.poll(() => hashOf(page)).toBe("詳細の手順-1");
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(`${DOC_2_URL}?rev=develop`);
    await expect(headingOf(page, "詳細の手順-1")).toBeInViewport();
    await expect(headingOf(page, "詳細の手順")).not.toBeInViewport();
    expect(await historyLength(page)).toBe(before + 1);
  });

  // 見出しの ID を指すリンクで別の文書を開くと、`#` 以降を保ってその見出しへ移る（正常系）
  test("body_heading_link", async ({ page }) => {
    // 準備
    await openRendered(page, "/sample/docs/doc-1", withItemHeadings);
    // 実行
    await page.getByRole("link", { name: "別の文書の見出し", exact: true }).click();
    // 検証
    await expect(headingOf(page, "詳細の手順-1")).toBeInViewport();
    await expect(headingOf(page, "詳細の手順")).not.toBeInViewport();
    expect(new URL(page.url()).pathname).toBe(DOC_2_URL);
    expect(hashOf(page)).toBe("詳細の手順-1");
  });

  // 開いている文書の別の項目を指すリンクでも、その項目の見出しへ移る（正常系）
  test("body_item_link_when_same_doc", async ({ page }) => {
    // 準備
    await openDoc(page, DOC_2_URL, withItemHeadings);
    await expect(headingOf(page, "準備")).toBeInViewport();
    await expect(headingOf(page, "詳細の手順-1")).not.toBeInViewport();
    // 実行
    await page.getByRole("link", { name: "同じ文書の項目", exact: true }).click();
    // 検証
    await expect.poll(() => hashOf(page)).toBe("詳細の手順-1");
    await expect(headingOf(page, "詳細の手順-1")).toBeInViewport();
    await expect(headingOf(page, "準備")).not.toBeInViewport();
  });

  // 項目を指す URL を直接開くと、履歴を増やさずに、囲む閉じた節を開いてその項目の見出しへ移る（正常系）
  test("open_url_when_item_in_closed_section", async ({ page }) => {
    // 準備
    await openRendered(page, "/sample/docs/doc-1", withItemHeadings);
    const before = await historyLength(page);
    // 実行
    await page.goto(`${DOC_2_URL}#closed-01`);
    // 検証
    await expect.poll(() => hashOf(page)).toBe("閉じた項目");
    await expect(headingOf(page, "閉じた項目")).toBeInViewport();
    await expect(page.getByText("閉じた項目の本文", { exact: true })).toBeVisible();
    expect(await historyLength(page)).toBe(before + 1);
  });

  // 指す見出しが無いリンクで別の文書を開くと、その文書の先頭を出す（正常系）
  test("body_item_link_when_missing", async ({ page }) => {
    // 準備
    await openRendered(page, "/sample/docs/doc-1", withItemHeadings);
    const link = page.getByRole("link", { name: "別の文書の無い項目", exact: true });
    await link.scrollIntoViewIfNeeded();
    expect(await bodyTop(page)).toBeGreaterThan(0);
    // 実行
    await link.click();
    // 検証
    await expect(headingOf(page, "準備")).toBeInViewport();
    await expect.poll(() => bodyTop(page)).toBe(0);
    expect(new URL(page.url()).pathname).toBe(DOC_2_URL);
    expect(hashOf(page)).toBe("none");
  });

  // 開いている文書の無い見出しを指すリンクでは、位置を変えない（正常系）
  test("body_item_link_when_missing_in_same_doc", async ({ page }) => {
    // 準備
    await openDoc(page, DOC_2_URL, withItemHeadings);
    const link = page.getByRole("link", { name: "同じ文書の無い項目", exact: true });
    await link.scrollIntoViewIfNeeded();
    const before = await bodyTop(page);
    expect(before).toBeGreaterThan(0);
    // 実行
    await link.click();
    // 検証
    await expect.poll(() => hashOf(page)).toBe("none");
    await expect(link).toBeInViewport();
    expect(await bodyTop(page)).toBe(before);
  });
});

test.describe("列の表示のメニュー", () => {
  /** 列の表示・非表示の機能を持つ表の、見出し行の右上の表のメニューのボタン（`index` は出る順） */
  const tableMenu = (page: Page, index = 0) => page.getByRole("button", { name: /^表のメニュー/ }).nth(index);

  /** 表のメニューを開き、`テーブル設定` の項目でパネルを開く */
  const openTableSettings = async (page: Page, index = 0) => {
    await tableMenu(page, index).click();
    await page.getByRole("button", { name: "テーブル設定", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "テーブル設定" })).toBeVisible();
  };

  // 列の表示・非表示の機能を持つ表に表のメニューのボタンを出し、メニューに `テーブル設定` の項目を並べる（正常系）
  test("columns_menu_visible", async ({ page }) => {
    await openRendered(page);
    await expect(page.getByRole("button", { name: "表のメニュー", exact: true })).toBeVisible();
    await tableMenu(page).click();
    await expect(page.getByRole("button", { name: "テーブル設定", exact: true })).toBeVisible();
  });

  for (const width of SETTINGS_WIDTHS) {
    // 開く前と閉じた後のどちらも、テーブル設定のパネルを表示しない（正常系）
    test(`table_settings_hidden_when_closed_${String(width)}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await openRendered(page);
      await expectSettingsHiddenWhenClosed(page, page.getByRole("main"));
    });
  }

  // 先頭の列は隠せない（正常系）
  test("columns_menu_first_column_locked", async ({ page }) => {
    await openRendered(page);
    await openTableSettings(page);
    const dialog = page.getByRole("dialog", { name: "テーブル設定" });
    await expect(dialog.getByRole("button", { name: "「キー」を隠す" })).toBeDisabled();
    await expect(dialog.getByText("先頭の列は隠せません")).toBeVisible();
  });

  // 隠した列を表から除き、件数を表のメニューのボタンのスクリーンリーダー向けの名前に添える（正常系）
  test("columns_menu_hidden_columns", async ({ page }) => {
    await openRendered(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({
        body: documentResponse({ path, columns: { [TABLE_KEY]: ["備考"] } }),
      }),
    });
    await expect(page.locator("th:visible")).toHaveText(["キー", "名称"]);
    await expect(page.getByRole("button", { name: "表のメニュー・1 列を非表示", exact: true })).toBeVisible();
  });

  // 列の出し入れのたびに、その表の隠した列を保存する（正常系）
  test("columns_menu_save", async ({ page }) => {
    // 準備
    const api = await openRendered(page);
    await openTableSettings(page);
    // 実行
    await page.getByRole("dialog", { name: "テーブル設定" }).getByRole("button", { name: "「備考」を隠す" }).click();
    // 検証
    await expect.poll(() => api.callsOf("putColumns").length).toBe(1);
    expect(api.callsOf("putColumns")[0]?.request.body).toEqual({
      table: TABLE_KEY,
      hidden: ["備考"],
    });
    await expect(page.locator("th:visible")).toHaveText(["キー", "名称"]);
  });

  // 保存に失敗したら通知を出し、表は切り替えたままにする（異常系）
  test("columns_menu_save_failure", async ({ page }) => {
    // 準備
    await openRendered(page, "/sample/docs/doc-1", {
      putColumns: () => problem(500),
    });
    await openTableSettings(page);
    // 実行
    await page.getByRole("dialog", { name: "テーブル設定" }).getByRole("button", { name: "「備考」を隠す" }).click();
    // 検証
    await expect(page.getByText("列の表示を保存できませんでした。")).toBeVisible();
    await expect(page.locator("th:visible")).toHaveText(["キー", "名称"]);
  });

  // 表の列の設定の保存の応答が無いと、切り替えた列を残し、理由を付けずに保存できなかったことの通知を出す（異常系）
  test("columns_menu_save_no_response", async ({ page }) => {
    // 準備
    await mockApi(page);
    await dropResponse(page, { path: /\/_api\/sources\/sample\/columns$/, method: "PUT", how: "disconnected" });
    await page.goto("/sample/docs/doc-1");
    await openTableSettings(page);
    // 実行
    await page.getByRole("dialog", { name: "テーブル設定" }).getByRole("button", { name: "「備考」を隠す" }).click();
    // 検証
    await expect(page.getByText("列の表示を保存できませんでした。", { exact: true })).toBeVisible();
    await expect(page.getByText("サーバーとの通信に失敗しました。")).toHaveCount(0);
    await expect(page.locator("th:visible")).toHaveText(["キー", "名称"]);
  });

  // 列の表示・非表示の機能を持たない表を挟んでも、onColumnsChange の表の番号を機能を持つ表のキーにして保存する（正常系）
  test("columns_menu_save_when_tables_mixed", async ({ page }) => {
    // 準備（1 つ目は列の表示・非表示の機能を持たない表、2・3 つ目が機能を持つ表）
    const table = (marker: string, head: string) =>
      [marker, "", `| ${head} | 名称 | 備考 |`, "| --- | --- | --- |", "| k1 | 名称 1 | 備考 1 |", "", "<!-- /table -->", ""].join("\n");
    const markdown = [
      "# 文書 1",
      "",
      "## 概要",
      "",
      table('<!-- table: {"kind": "data"} -->', "固定"),
      table('<!-- table: {"kind": "data", "features": {"columns": {}}} -->', "表 A"),
      table('<!-- table: {"kind": "data", "features": {"columns": {}}} -->', "表 B"),
    ].join("\n");
    const api = await openRendered(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({
        body: documentResponse({ path, markdown, tableKeys: ["sample:fixed", "sample:a", "sample:b"] }),
      }),
    });
    // 実行（3 つ目の表の表のメニューの `テーブル設定` で備考を隠す）
    await openTableSettings(page, 1);
    await page.getByRole("dialog", { name: "テーブル設定" }).getByRole("button", { name: "「備考」を隠す" }).click();
    // 検証
    await expect.poll(() => api.callsOf("putColumns").length).toBe(1);
    expect(api.callsOf("putColumns")[0]?.request.body).toEqual({
      table: "sample:b",
      hidden: ["備考"],
    });
  });

  // JSON のマーカーの表: 保存した隠す列でマーカーの隠す列を置き換え、複数行のマーカーの表も表の番号に数える（正常系）
  test("columns_menu_json_marker", async ({ page }) => {
    // 準備（1 つ目は備考を最初から隠す JSON のマーカー、2 つ目は列の表示の機能を持つ複数行の JSON のマーカー）
    const table = (marker: string, head: string) =>
      [marker, "", `| ${head} | 名称 | 備考 |`, "| --- | --- | --- |", "| k1 | 名称 1 | 備考 1 |", "", "<!-- /table -->", ""].join("\n");
    const markdown = [
      "# 文書 1",
      "",
      "## 概要",
      "",
      table('<!-- table: {"kind": "data", "columns": {"備考": {"hidden": true}}} -->', "表 A"),
      table('<!-- table: {\n  "kind": "data",\n  "features": {"columns": {}}\n} -->', "表 B"),
    ].join("\n");
    const api = await openRendered(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({
        body: documentResponse({ path, markdown, tableKeys: ["sample:a", "sample:b"], columns: { "sample:a": [] } }),
      }),
    });
    // 検証（保存した隠す列が空の表 A は、マーカーで隠した備考も表示する）
    await expect(page.locator("th:visible")).toHaveText(["表 A", "名称", "備考", "表 B", "名称", "備考"]);
    // 実行（2 つ目の表の表のメニューの `テーブル設定` で備考を隠す）
    await openTableSettings(page, 1);
    await page.getByRole("dialog", { name: "テーブル設定" }).getByRole("button", { name: "「備考」を隠す" }).click();
    // 検証
    await expect.poll(() => api.callsOf("putColumns").length).toBe(1);
    expect(api.callsOf("putColumns")[0]?.request.body).toEqual({
      table: "sample:b",
      hidden: ["備考"],
    });
  });
});

test.describe("目次", () => {
  /** mdmark が本文に描く右側の目次のブロック */
  const sideToc = (page: Page) => page.getByRole("navigation", { name: "右側の目次", includeHidden: true });

  /** 右側の目次を出す（既定の hover の出し方で、右端の線を指す） */
  const openSideToc = async (page: Page) => {
    await page.locator(".mdmark-side-toc-rail").hover();
    await expect(sideToc(page)).toBeVisible();
  };

  // mdmark の右側の目次だけを出し、本文の右の列に別の目次を配置しない。線を指すと本文の見出しが並ぶ（正常系）
  test("toc_items", async ({ page }) => {
    await openRendered(page);
    await expect(sideToc(page)).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "目次", exact: true, includeHidden: true })).toHaveCount(0);
    await openSideToc(page);
    await expect(sideToc(page).getByRole("link")).toHaveText(["概要", "項目", "項目の表", "関連"]);
  });

  // 比較中は、比較元から変わったセクションの項目にだけ変更のマーカーを出す（正常系）
  test("toc_change_marker", async ({ page }) => {
    await openRendered(page, "/sample/docs/doc-1?base=7c0aa11", { document: withDiff });
    await openSideToc(page);
    await expect(sideToc(page).getByRole("link", { name: "概要（変更）" })).toHaveCount(1);
    await expect(sideToc(page).getByRole("link", { name: "関連", exact: true })).toHaveCount(1);
  });

  // 画面の中で別の文書へ移ると、移った先の文書の見出しで目次を再描画する（正常系）
  test("toc_after_doc_changed", async ({ page }) => {
    // 準備
    await openRendered(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({
        body: documentResponse({
          path,
          markdown:
            path === "docs/doc-2"
              ? "# 文書 2\n\n## 別の概要\n\n## 別の関連\n"
              : "# 文書 1\n\n## 概要\n\n## 関連\n",
        }),
      }),
    });
    await expect(sideToc(page).getByRole("link", { includeHidden: true })).toHaveText(["概要", "関連"]);
    // 実行
    await page
      .getByRole("navigation", { name: "文書の一覧" })
      .getByRole("link", { name: "文書 2" })
      .click();
    // 検証
    await expect(page.getByRole("heading", { level: 2, name: "別の概要" })).toBeVisible();
    await expect(sideToc(page).getByRole("link", { includeHidden: true })).toHaveText(["別の概要", "別の関連"]);
  });

  // 本文に見出し 1〜3 が無いときは出さない（正常系）
  test("toc_hidden_without_headings", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({
        body: documentResponse({ path, markdown: "# 文書 1\n\n見出しの無い本文です。\n" }),
      }),
    });
    await expect(page.getByText("見出しの無い本文です。")).toBeVisible();
    await expect(sideToc(page)).toHaveCount(0);
  });

  // 目次の見出しのクリックでその見出しへ移る（正常系）
  test("toc_click", async ({ page }) => {
    await openRendered(page);
    await openSideToc(page);
    await sideToc(page).getByRole("link", { name: "関連" }).click();
    await expect(page).toHaveURL(/#関連$|#%E9%96%A2%E9%80%A3$/);
  });

  /** 画面を下へスクロールできる長さの本文 */
  const LONG_MARKDOWN = `# 文書 1\n\n${Array.from(
    { length: 30 },
    (_, index) => `## セクション ${index + 1}\n\n${"長い本文の段落です。".repeat(40)}\n`,
  ).join("\n")}`;

  /** 長い本文を開き、下へ 1400px スクロールする */
  const openScrolled = async (page: Page) => {
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, markdown: LONG_MARKDOWN }) }),
    });
    await expect(page.getByRole("heading", { level: 2, name: /^セクション 1 / })).toBeVisible();
    await page.locator("#doc-scroll").hover();
    await page.mouse.wheel(0, 1400);
    await expect
      .poll(() => page.locator("#doc-scroll").evaluate((element) => element.scrollTop))
      .toBeGreaterThanOrEqual(1400);
  };

  /** 種類のタブの下端（画面の上端からの px） */
  const tabsBottom = async (page: Page) => {
    const box = await boxOf(page.getByRole("navigation", { name: "文書の種類" }));
    return box.y + box.height;
  };

  // スクロールしても、右端の線と目次の枠を本文の領域の上端（トップバーと種類のタブの下）に固定する（正常系）
  test("toc_below_tabs_when_scrolled", async ({ page }) => {
    // 準備
    await openScrolled(page);
    const bottom = await tabsBottom(page);
    const rail = await boxOf(page.locator(".mdmark-side-toc-rail"));
    // 実行（開いた目次の枠が右端の線に重なるため、線の位置へポインターを移して出す）
    await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height / 2);
    await expect(sideToc(page)).toBeVisible();
    // 検証
    expect(rail.y).toBeGreaterThanOrEqual(bottom);
    expect((await boxOf(sideToc(page))).y).toBeGreaterThanOrEqual(bottom);
  });

  /** 画面を下へスクロールできる長さの、本文の行の多い表を持つ本文 */
  const LONG_TABLE_MARKDOWN = `# 文書 1\n\n## 概要\n\n${"表の前の段落です。".repeat(80)}\n\n| 名前 | 値 |\n| --- | --- |\n${Array.from(
    { length: 60 },
    (_, index) => `| 行 ${index + 1} | 値 ${index + 1} |`,
  ).join("\n")}\n\n${"表の後の段落です。".repeat(200)}\n`;

  /** iPad Pro 11 の縦の画面幅で、本文の行の多い表を持つ文書を開く。`withoutTimeline` のときはスクロール連動のアニメーションを持たないブラウザとして開く */
  const openLongTable = async (page: Page, { withoutTimeline }: { withoutTimeline: boolean }) => {
    if (withoutTimeline) {
      await page.addInitScript(() => {
        const supports = CSS.supports.bind(CSS);
        CSS.supports = (...args: Parameters<typeof CSS.supports>) =>
          String(args[0]).includes("animation-timeline") ? false : supports(...args);
      });
    }
    await page.setViewportSize({ width: 834, height: 1194 });
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, markdown: LONG_TABLE_MARKDOWN }) }),
    });
    await expect(page.getByRole("columnheader", { name: "名前" })).toBeVisible();
  };

  /** 本文の領域（スクロールの容器）の上端（画面の上端からの px） */
  const scrollTop = async (page: Page) => (await boxOf(page.locator("#doc-scroll"))).y;

  /** 留める前の表の見出し行の上端（本文の領域の内容の上端からの px） */
  const headOffset = (page: Page) =>
    page.getByRole("columnheader", { name: "名前" }).evaluate((head) => {
      const container = document.getElementById("doc-scroll") as HTMLElement;
      return head.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    });

  /** 本文の領域を指定の位置までスクロールする */
  const scrollBodyTo = (page: Page, y: number) =>
    page.locator("#doc-scroll").evaluate((element, top) => element.scrollTo(0, top), y);

  /** 表の見出し行の上端（画面の上端からの px） */
  const headTop = async (page: Page) => (await boxOf(page.getByRole("columnheader", { name: "名前" }))).y;

  /** mdmark が見出し行を留める位置（本文の領域の上端からの px）。`--mdmark-sticky-top` の計算値 */
  const stickyTop = (page: Page) =>
    page.locator(".mdmark").first().evaluate((body) => Number.parseFloat(getComputedStyle(body).getPropertyValue("--mdmark-sticky-top")));

  for (const withoutTimeline of [false, true]) {
    const suffix = withoutTimeline ? "_without_timeline" : "";
    // 表の上端が本文の領域の上端（トップバーと種類のタブの下）に達するまでは見出し行を表の中に置き、達した後はその上端に留める（正常系）
    test(`table_head_below_tabs_when_scrolled${suffix}`, async ({ page }) => {
      // 準備
      await openLongTable(page, { withoutTimeline });
      const sticky = await stickyTop(page);
      expect(sticky).toBe(0);
      const expected = (await scrollTop(page)) + sticky;
      expect(expected).toBeGreaterThanOrEqual(await tabsBottom(page));
      const top = await headOffset(page);
      // 実行（見出し行を留める位置より 300px 下に置く）
      await scrollBodyTo(page, top - sticky - 300);
      // 検証
      await expect.poll(async () => Math.abs((await headTop(page)) - expected - 300)).toBeLessThanOrEqual(1);
      // 実行（見出し行を留める位置より 400px 上へ過ぎさせる）
      await scrollBodyTo(page, top - sticky + 400);
      // 検証
      await expect.poll(async () => Math.abs((await headTop(page)) - expected)).toBeLessThanOrEqual(1);
    });
  }

  // 画面幅が 48rem 未満でも、スクロールした右側の目次をトップバーと種類のタブの下に固定する（正常系）
  test("toc_below_tabs_when_scrolled_narrow", async ({ page }) => {
    // 準備
    await page.setViewportSize({ width: 390, height: 844 });
    // 実行
    await openScrolled(page);
    // 検証
    const bottom = await tabsBottom(page);
    expect((await boxOf(page.locator(".mdmark-side-toc"))).y).toBeGreaterThanOrEqual(bottom);
  });

  /** 本文の最初に置くブロック */
  const FIRST_BLOCKS = {
    heading: "## 導入",
    paragraph: "文書の画面から本文を編集する決まりを定め、本文を編集するときに参照する。編集のボタンは見出しの右に並べます。",
    table: "| 項目 | 本文を編集するときに確認する人 |\n| --- | --- |\n| 変更履歴 | planner |",
  } as const;

  /** 要素の中の文字の矩形（文字のノードごとの `Range.getClientRects()`） */
  const textRectsOf = (locator: Locator) =>
    locator.evaluate((element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const rects: { x: number; y: number; width: number; height: number }[] = [];
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node.textContent?.trim() === "") continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (rect.width > 0 && rect.height > 0) rects.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
        }
      }
      return rects;
    });

  for (const [kind, first] of Object.entries(FIRST_BLOCKS)) {
    // 画面幅が 48rem 未満では、本文の最初のブロックが見出し・段落・表のどれでも、目次を出すボタンを本文の文字に重ねない（正常系）
    test(`toc_toggle_not_over_text_when_narrow_${kind}`, async ({ page }) => {
      // 準備
      await page.setViewportSize({ width: 390, height: 844 });
      // 実行
      await openDoc(page, "/sample/docs/doc-1", {
        document: ({ path }) => ({ body: documentResponse({ path, markdown: `${first}\n\n## 概要\n\n文書 1 の本文です。\n` }) }),
      });
      await expect(page.getByRole("heading", { level: 2, name: "概要" })).toBeVisible();
      // 検証
      const toggle = await boxOf(page.locator(".mdmark-side-toc-toggle"));
      const rects = await textRectsOf(page.locator(".mdmark > .mdmark-content > :first-child").first());
      expect(rects.length).toBeGreaterThan(0);
      const overlapped = rects.filter(
        (rect) =>
          rect.x < toggle.x + toggle.width &&
          toggle.x < rect.x + rect.width &&
          rect.y < toggle.y + toggle.height &&
          toggle.y < rect.y + rect.height,
      );
      expect(overlapped).toEqual([]);
    });
  }
});

test.describe("コメントの追加", () => {
  // 本文の文字列を選んで保存すると、コメントを溜め、パネルを開いて一覧とトップバーの件数を再描画する（正常系）
  test("comment_add", async ({ page }) => {
    // 準備
    await openRendered(page);
    // 実行
    await addComment(page, "文書 1 の本文です。", "ここを直したい");
    // 検証
    await expect(panel(page)).toBeVisible();
    await expect(panel(page).getByText("ここを直したい")).toBeVisible();
    await expect(page.getByRole("button", { name: "コメント 1 件" })).toBeVisible();
  });
});

test.describe("コメントのパネル", () => {
  // 見出し `コメント` と `{件数} 件` を出す（正常系）
  test("panel_heading", async ({ page }) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await expect(panel(page)).toContainText("コメント");
    await expect(panel(page)).toContainText("2 件");
  });

  // 他の文書のコメントも並べる（正常系）
  test("panel_lists_other_docs", async ({ page }) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await expect(panel(page).getByRole("listitem")).toHaveCount(2);
  });
});

test.describe("コメントのパネルの位置", () => {
  // 画面幅が 48rem 以上では本文の右に、トップバーを隠さずに出す（正常系）
  test("panel_position_on_the_right", async ({ page }) => {
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    const box = await boxOf(panel(page));
    expect(box.x + box.width).toBeGreaterThanOrEqual(1279);
    expect(box.y).toBeGreaterThanOrEqual(48);
  });

  // 画面幅が 48rem 未満では画面の下から出す（正常系）
  test("panel_position_when_narrow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    const box = await boxOf(panel(page));
    expect(box.y + box.height).toBeGreaterThanOrEqual(843);
    expect(box.width).toBeGreaterThanOrEqual(389);
    expect(box.y).toBeGreaterThan(200);
  });

  for (const [width, height] of [
    [390, 844],
    [360, 640],
    [390, 307],
  ] as const) {
    // 画面幅が 48rem 未満では画面の高さの 75% 以内で、見出しとフッターを残して一覧をスクロールする（正常系）
    test(`panel_height_when_narrow_${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await seed(page, TWO_COMMENTS);
      await openDoc(page);
      await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
      await expect(panel(page).getByRole("listitem")).toHaveCount(2);
      await waitAnimations(page);
      const box = await boxOf(panel(page));
      expect(box.height).toBeLessThanOrEqual(height * 0.75 + 1);
      for (const kept of [
        panel(page).getByRole("button", { name: "閉じる" }),
        copyButton(page),
      ]) {
        const keptBox = await boxOf(kept);
        expect(keptBox.y).toBeGreaterThanOrEqual(box.y - 1);
        expect(keptBox.y + keptBox.height).toBeLessThanOrEqual(box.y + box.height + 1);
      }
      expect(await panel(page).evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    });
  }

  // 見出しとフッターを残すと一覧にコメント 1 件分を残せない高さでは、パネル全体をスクロールしてフッターのボタンへ届く（正常系）
  test("panel_height_below_switch", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 305 });
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await expect(panel(page).getByRole("listitem")).toHaveCount(2);
    expect(await panel(page).evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
    const copy = copyButton(page);
    await copy.scrollIntoViewIfNeeded();
    await expect(copy).toBeInViewport();
  });
});

test.describe("コメントのパネルを閉じる", () => {
  // クリックでパネルを閉じ、トップバーのコメントのボタンへフォーカスを戻す（正常系）
  test("panel_close_button", async ({ page }) => {
    await openDoc(page);
    const toggle = page.getByRole("button", { name: /^コメント \d+ 件$/ });
    await toggle.click();
    await panel(page).getByRole("button", { name: "閉じる" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });

  // Esc でパネルを閉じ、トップバーのコメントのボタンへフォーカスを戻す（正常系）
  test("panel_close_by_escape", async ({ page }) => {
    await openDoc(page);
    const toggle = page.getByRole("button", { name: /^コメント \d+ 件$/ });
    await toggle.click();
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });

  // ポインターを乗せたボタンのツールチップが出ていても、Esc 1 回でパネルを閉じる（正常系）
  test("panel_close_by_escape_with_hover_tooltip", async ({ page }) => {
    await openDoc(page);
    const toggle = page.getByRole("button", { name: /^コメント \d+ 件$/ });
    await toggle.click();
    await expect(panel(page)).toBeVisible();
    await expect(page.getByRole("tooltip", { name: "コメント" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });

  // キーボードで開き、フォーカスによるツールチップが出ていても、Esc 1 回でパネルを閉じる（正常系）
  test("panel_close_by_escape_with_focus_tooltip", async ({ page }) => {
    await openDoc(page);
    const toggle = page.getByRole("button", { name: /^コメント \d+ 件$/ });
    // キーボードの操作の後のフォーカスにする（ツールチップは :focus-visible のときに出る）
    await page.keyboard.press("Tab");
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(panel(page)).toBeVisible();
    await expect(page.getByRole("tooltip", { name: "コメント" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });

  // フォーカスがパネルの中にあり、ボタンのツールチップが出ていても、Esc 1 回でパネルを閉じる（正常系）
  test("panel_close_by_escape_in_panel_with_tooltip", async ({ page }) => {
    await openDoc(page);
    const toggle = page.getByRole("button", { name: /^コメント \d+ 件$/ });
    await toggle.click();
    await panel(page).getByRole("button", { name: "閉じる" }).focus();
    // ボタンからフォーカスが外れるとツールチップが閉じるため、ポインターを乗せ直して出す
    await page.mouse.move(0, 0);
    await toggle.hover();
    await expect(page.getByRole("tooltip", { name: "コメント" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });
});

test.describe("すべて選択", () => {
  const openPanel = async (page: Page, rows: SeedComment[]) => {
    await seed(page, rows);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
  };

  // 全て選んでいればオン、一部なら途中の状態にする（正常系）
  test("select_all_state", async ({ page }) => {
    await openPanel(page, TWO_COMMENTS);
    const all = panel(page).getByRole("checkbox", { name: "すべて選択" });
    await expect(all).toBeChecked();
    await commentCheck(page, "文書 2 の冒頭").uncheck();
    await expect(all).toBeChecked({ indeterminate: true });
  });

  // 切り替えで全てのコメントの選択をそろえる（正常系）
  test("select_all_toggle", async ({ page }) => {
    await openPanel(page, TWO_COMMENTS);
    const all = panel(page).getByRole("checkbox", { name: "すべて選択" });
    await all.uncheck();
    await expect(commentCheck(page, "一覧のページングは先頭から数えます")).not.toBeChecked();
    await expect(commentCheck(page, "文書 2 の冒頭")).not.toBeChecked();
    await all.check();
    await expect(commentCheck(page, "一覧のページングは先頭から数えます")).toBeChecked();
  });

  // 溜めたコメントが無いときは出さない（正常系）
  test("select_all_hidden_when_empty", async ({ page }) => {
    await openPanel(page, []);
    await expect(panel(page).getByRole("checkbox")).toHaveCount(0);
  });
});

test.describe("コメントの選択", () => {
  // 追加したときはオンで、切り替えでそのコメントの選択を変える（正常系）
  test("comment_select", async ({ page }) => {
    await openRendered(page);
    await addComment(page, "文書 1 の本文です。", "選択の確認");
    const box = commentCheck(page, "文書 1 の本文です。一覧のページングは先頭から数えます。");
    await expect(box).toBeChecked();
    await box.uncheck();
    await expect(box).not.toBeChecked();
  });
});

test.describe("コメントの場所", () => {
  const openPanel = async (page: Page) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
  };

  // 文書の名前を文書ごとのまとまりの見出しに出し、`{見出し}` を出す。見出しが無いときは `冒頭` を出す（正常系）
  test("place_text", async ({ page }) => {
    await openPanel(page);
    await expect(panel(page).getByRole("heading", { name: /^文書 1/, level: 3 })).toBeVisible();
    await expect(placeButton(page, "文書 1", "概要").locator(".mdmark-comment-list-location")).toHaveText("概要");
    await expect(placeButton(page, "文書 2", "冒頭").locator(".mdmark-comment-list-location")).toHaveText("冒頭");
  });

  // 他の文書のコメントは、コメントしたリビジョンのその文書を開いてから移る（正常系）
  test("place_click_other_doc", async ({ page }) => {
    await openPanel(page);
    await placeButton(page, "文書 2", "冒頭").click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-2\?rev=develop$/);
  });
});

test.describe("コメントの場所への移動", () => {
  const LONG_DOC = (title: string, last: string) =>
    `# ${title}\n\n## 概要\n\n${"本文です。\n\n".repeat(80)}## 関連\n\n${last}\n`;
  const document: Handler = ({ path }) => ({
    body: documentResponse({
      path,
      markdown: LONG_DOC(path === "docs/doc-2" ? "文書 2" : "文書 1", path === "docs/doc-2" ? "文書 2 の末尾の文" : "文書 1 の末尾の文"),
    }),
  });
  const mark = (page: Page, text: string) =>
    page.locator(".mdmark-comment-mark").filter({ hasText: text });

  // 同じ文書のコメントは、本文のそのマーカーが画面に入るまでスクロールして強調する（正常系）
  test("place_scroll_same_doc", async ({ page }) => {
    // 準備
    await seed(page, [
      { id: "c1", path: "docs/doc-1", docTitle: "文書 1", headings: ["関連"], quote: "文書 1 の末尾の文", body: "末尾の確認" },
    ]);
    await openRendered(page, "/sample/docs/doc-1", { document });
    await expect(mark(page, "文書 1 の末尾の文")).not.toBeInViewport();
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    // 実行
    await placeButton(page, "文書 1", "関連").click();
    // 検証
    await expect(mark(page, "文書 1 の末尾の文")).toBeInViewport();
    await expect(mark(page, "文書 1 の末尾の文")).toHaveAttribute("data-focused");
  });

  // マーカーが見つからないまま別の文書へ移ったら、後で元の文書を再度開いて同じ文字列のマーカーが付いてもスクロールしない（正常系）
  test("place_scroll_cleared_when_doc_left", async ({ page }) => {
    // 準備（同じ文字列が 2 か所あり、前後の文字列が合わないため、場所を選んだ時点ではマーカーが付かない）
    const twice = `# 文書 2\n\n## 概要\n\n${"本文です。\n\n".repeat(40)}中ほどの文\n\n${"本文です。\n\n".repeat(40)}中ほどの文\n\n${"本文です。\n\n".repeat(40)}`;
    await seed(page, [
      { id: "c2", path: "docs/doc-2", docTitle: "文書 2", headings: ["概要"], quote: "中ほどの文", prefix: "前の文字列", suffix: "後の文字列", body: "見つからない確認" },
    ]);
    await openRendered(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({
        body: documentResponse({ path, markdown: path === "docs/doc-2" ? twice : LONG_DOC("文書 1", "文書 1 の末尾の文") }),
      }),
    });
    const sidebar = page.getByRole("navigation", { name: "文書の一覧" });
    const heading = page.getByRole("main").getByRole("heading", { level: 1 });
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await placeButton(page, "文書 2", "概要").click();
    await expect(heading).toHaveText("文書 2");
    await expect(page.locator(".mdmark-comment-mark")).toHaveCount(0);
    // 実行（文書 1 へ移り、文書 2 を再度開いて、1 つ目の「中ほどの文」を画面の上端に配置してコメントを付ける）
    await sidebar.getByRole("link", { name: "文書 1" }).click();
    await expect(heading).toHaveText("文書 1");
    await sidebar.getByRole("link", { name: "文書 2" }).click();
    await expect(heading).toHaveText("文書 2");
    const target = page.getByText("中ほどの文").first();
    await target.evaluate((element) => element.scrollIntoView({ block: "start" }));
    const bodyScroll = () => page.locator("#doc-scroll").evaluate((element) => element.scrollTop);
    const before = await bodyScroll();
    await expect(page.locator("#mdmark-comment-hint")).toBeAttached();
    await target.selectText();
    await page.getByRole("button", { name: "コメント", exact: true }).click();
    await page.getByRole("dialog", { name: "コメント追加" }).getByRole("textbox").fill("開き直した後の確認");
    await page.getByRole("button", { name: "コメントを保存" }).click();
    // 検証
    await expect(mark(page, "中ほどの文")).toHaveCount(1);
    await page.waitForTimeout(500);
    expect(Math.abs((await bodyScroll()) - before)).toBeLessThan(5);
  });

  // 他の文書のコメントは、その文書を開いた後に本文のマーカーが画面に入るまでスクロールして強調する（正常系）
  test("place_scroll_other_doc", async ({ page }) => {
    // 準備
    await seed(page, [
      { id: "c2", path: "docs/doc-2", docTitle: "文書 2", headings: ["関連"], quote: "文書 2 の末尾の文", body: "別の文書の確認" },
    ]);
    await openRendered(page, "/sample/docs/doc-1", { document });
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    // 実行
    await placeButton(page, "文書 2", "関連").click();
    // 検証
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText("文書 2");
    await expect(mark(page, "文書 2 の末尾の文")).toBeInViewport();
    await expect(mark(page, "文書 2 の末尾の文")).toHaveAttribute("data-focused");
  });
});

test.describe("コメントの引用", () => {
  // 選んだ文字列を出し、長いときは 2 行で切る（正常系）
  test("quote_text", async ({ page }) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    const quote = panel(page).locator(".mdmark-comment-quote").first();
    await expect(quote).toHaveText("一覧のページングは先頭から数えます");
    expect(await quote.evaluate((element) => getComputedStyle(element).webkitLineClamp)).toBe("2");
  });
});

test.describe("コメントの本文", () => {
  // 記載したコメントを出す（正常系）
  test("comment_body", async ({ page }) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await expect(panel(page).getByText("ページングの数え方を確認したい")).toBeVisible();
  });
});

test.describe("コメントの修正", () => {
  const openPanel = async (page: Page) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
  };

  // 鉛筆のボタンで本文をコメントの修正欄に替える（正常系）
  test("edit_button", async ({ page }) => {
    await openPanel(page);
    await panel(page).getByRole("button", { name: "修正" }).first().click();
    await expect(panel(page).getByRole("textbox", { name: "コメント" })).toHaveValue("ページングの数え方を確認したい");
    await expect(panel(page).getByRole("listitem").first().getByRole("paragraph")).toHaveCount(0);
  });

  // 修正欄は初期フォーカスを持つ（正常系）
  test("edit_field_focus", async ({ page }) => {
    await openPanel(page);
    await panel(page).getByRole("button", { name: "修正" }).first().click();
    await expect(panel(page).getByRole("textbox", { name: "コメント" })).toBeFocused();
  });

  // 保存で本文を書き込む（正常系）
  test("edit_save", async ({ page }) => {
    await openPanel(page);
    await panel(page).getByRole("button", { name: "修正" }).first().click();
    await panel(page).getByRole("textbox", { name: "コメント" }).fill("直した本文");
    await panel(page).getByRole("button", { name: "保存" }).click();
    await expect(panel(page).getByText("直した本文")).toBeVisible();
    await expect(panel(page).getByRole("textbox")).toHaveCount(0);
  });

  // 保存しても、本文のマーカーが消えない（正常系）
  test("edit_save_redraws_mark", async ({ page }) => {
    await seed(page, TWO_COMMENTS);
    await openRendered(page);
    const mark = page.locator(".mdmark-comment-mark").filter({ hasText: "一覧のページングは先頭から数えます" });
    await expect(mark).toHaveCount(1);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await panel(page).getByRole("button", { name: "修正" }).first().click();
    await panel(page).getByRole("textbox", { name: "コメント" }).fill("修正した本文");
    await panel(page).getByRole("button", { name: "保存" }).click();
    await expect(panel(page).getByText("修正した本文")).toBeVisible();
    await expect(mark).toHaveCount(1);
  });

  // 変更が無ければ、キャンセルで確認なしに元の本文に戻す（正常系）
  test("edit_cancel", async ({ page }) => {
    await openPanel(page);
    await panel(page).getByRole("button", { name: "修正" }).first().click();
    await panel(page).getByRole("button", { name: "キャンセル" }).click();
    await expect(panel(page).getByText("ページングの数え方を確認したい")).toBeVisible();
    await expect(panel(page).getByRole("textbox")).toHaveCount(0);
    await settle(page);
    await expect(page.getByRole("dialog", { name: "修正した内容を破棄しますか?" })).toHaveCount(0);
  });

  // Esc で元の本文に戻す（正常系）
  test("edit_cancel_by_escape", async ({ page }) => {
    await openPanel(page);
    await panel(page).getByRole("button", { name: "修正" }).first().click();
    await expect(panel(page).getByRole("textbox", { name: "コメント" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel(page).getByRole("textbox")).toHaveCount(0);
    await expect(panel(page)).toBeVisible();
  });

  // 空白だけの本文は保存できず、修正欄の下にエラーを出す（異常系）
  test("edit_save_when_blank", async ({ page }) => {
    await openPanel(page);
    await panel(page).getByRole("button", { name: "修正" }).first().click();
    await panel(page).getByRole("textbox", { name: "コメント" }).fill("   ");
    await panel(page).getByRole("button", { name: "保存" }).click();
    await expect(panel(page).getByText("コメントを入力してください。")).toBeVisible();
    await expect(panel(page).getByRole("textbox")).toHaveCount(1);
  });
});

test.describe("コメントの削除", () => {
  // クリックでそのコメントを削除し、一覧と件数を再描画する（正常系）
  test("delete_button", async ({ page }) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await panel(page).getByRole("button", { name: "削除" }).first().click();
    await expect(panel(page).getByRole("listitem")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "コメント 1 件" })).toBeVisible();
  });

  // 削除したコメントの本文のマーカーを、mdmark の reloadComments で再描画して削除する（正常系）
  test("delete_button_redraws_mark", async ({ page }) => {
    await seed(page, TWO_COMMENTS);
    await openRendered(page);
    await expect(page.locator(".mdmark-comment-mark")).toHaveCount(1);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await panel(page).getByRole("listitem").filter({ hasText: "ページングの数え方を確認したい" }).getByRole("button", { name: "削除" }).click();
    await expect(panel(page).getByRole("listitem")).toHaveCount(1);
    await expect(page.locator(".mdmark-comment-mark")).toHaveCount(0);
  });
});

test.describe("選択をコピー", () => {
  const openPanel = async (page: Page) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
  };

  // `選択 {件数} 件をコピー` を出し、選んだコメントをまとめてコピーして通知を出す（正常系）
  test("copy_button", async ({ page }) => {
    // 準備
    await openPanel(page);
    // 実行
    await copyButton(page).click();
    // 検証
    await expect(page.getByText("選択 2 件をクリップボードにコピーしました。")).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain("### 文書 1 › 概要");
    expect(text).toContain("sample @ develop : docs/doc-1");
    expect(text).toContain("> 一覧のページングは先頭から数えます");
    expect(text).toContain("ページングの数え方を確認したい");
    expect(text.indexOf("文書 1 › 概要")).toBeLessThan(text.indexOf("文書 2 › 冒頭"));
  });

  // 選んだコメントが 0 件のとき押せない（正常系）
  test("copy_button_disabled_when_none_selected", async ({ page }) => {
    await openPanel(page);
    await panel(page).getByRole("checkbox", { name: "すべて選択" }).uncheck();
    await expect(copyButton(page)).toBeDisabled();
    await expect(panel(page).getByText("0 件選択中")).toBeVisible();
  });

  // クリップボードに書き込めないとき、失敗の通知を出す（異常系）
  test("copy_button_when_clipboard_denied", async ({ page }) => {
    await openPanel(page);
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, "writeText", {
        value: () => Promise.reject(new Error("denied")),
      });
    });
    await copyButton(page).click();
    await expect(page.getByText("クリップボードにコピーできませんでした。")).toBeVisible();
  });
});

test.describe("Issue を作成", () => {
  const openPanel = async (page: Page, rows: SeedComment[] = TWO_COMMENTS) => {
    await seed(page, rows);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
  };

  // github があるとき、全文をコピーしてから Issue の作成画面を別のタブに開く（正常系）
  test("issue_button", async ({ page, context }) => {
    // 準備
    await context.route("https://github.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<title>new issue</title>" }),
    );
    await openPanel(page);
    // 実行
    const popup = page.waitForEvent("popup");
    await panel(page).getByRole("button", { name: "Issue を作成" }).click();
    // 検証
    const url = new URL((await popup).url());
    expect(url.origin + url.pathname).toBe("https://github.com/shuhei1101/dev-docs/issues/new");
    expect(url.searchParams.get("labels")).toBe("docs");
    expect(url.searchParams.get("body")).toContain("### 文書 1 › 概要");
    await expect(page.getByText("Issue の作成画面を別のタブで開きました。")).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain("ページングの数え方を確認したい");
  });

  // github が無い配信元では出さない（正常系）
  test("issue_button_hidden_without_github", async ({ page }) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, github: null }) }),
    });
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await expect(panel(page).getByRole("button", { name: "Issue を作成" })).toHaveCount(0);
  });

  // 選んだコメントが 0 件のとき押せない（正常系）
  test("issue_button_disabled_when_none_selected", async ({ page }) => {
    await openPanel(page);
    await panel(page).getByRole("checkbox", { name: "すべて選択" }).uncheck();
    await expect(panel(page).getByRole("button", { name: "Issue を作成" })).toBeDisabled();
  });

  // URL が上限を超えるとき、本文の末尾を切り詰めて開き、全文はクリップボードに残す（正常系）
  test("issue_button_when_url_too_long", async ({ page, context }) => {
    // 準備
    await context.route("https://github.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<title>new issue</title>" }),
    );
    await openPanel(page, [
      { ...TWO_COMMENTS[0], body: "長い本文。".repeat(3000) },
    ]);
    // 実行
    const popup = page.waitForEvent("popup");
    await panel(page).getByRole("button", { name: "Issue を作成" }).click();
    // 検証
    const opened = await popup;
    expect(opened.url().length).toBeLessThanOrEqual(7200);
    expect(new URL(opened.url()).searchParams.get("body")).toContain(
      "…（長さの上限を超えたため、本文の末尾を切り詰めました。全文はクリップボードにコピーしています）",
    );
    await expect(
      page.getByText("本文が長いため末尾を切り詰め、全文をクリップボードにコピーしました。"),
    ).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text.length).toBeGreaterThan(15000);
  });
});

test.describe("コメントが無いことの表示", () => {
  // 溜めたコメントが無いとき、追加の仕方を出す（正常系）
  test("comment_empty_message", async ({ page }) => {
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await expect(panel(page).getByText("コメントはありません。本文の文字列を選ぶと追加できます。")).toBeVisible();
  });
});

test.describe("通知", () => {
  const COPIED = "選択 2 件をクリップボードにコピーしました。";
  const COPY_FAILED = "クリップボードにコピーできませんでした。";
  const REFS_FAILED = "リビジョンの一覧を取得できませんでした。";

  /** エラーの通知 1 件。画面の中の警告と分けるため、通知の文で絞る */
  const toastOf = (page: Page, text: string) => page.getByRole("alert").filter({ hasText: text });

  /** 成功か案内の通知 1 件（閉じるボタンを含む通知の全体） */
  const statusOf = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

  /** 通知の閉じるボタン */
  const closeButton = (toast: Locator) => toast.getByRole("button", { name: "閉じる", exact: true });

  /** クリップボードへの書き込みを、拒否するか、受け付ける */
  const setClipboard = (page: Page, denied: boolean) =>
    page.evaluate((deny) => {
      Object.defineProperty(navigator.clipboard, "writeText", {
        configurable: true,
        value: () => (deny ? Promise.reject(new Error("denied")) : Promise.resolve()),
      });
    }, denied);

  /** コメント 2 件のパネルを開く */
  const openComments = async (page: Page, overrides: Overrides = {}) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, tabs: TABS_WITH_DOCS }) }),
      ...overrides,
    });
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await expect(copyButton(page)).toBeEnabled();
  };

  // 画面に重なるパネルが無いとき、画面の右下に通知を出す（正常系）
  test("toast_position", async ({ page }) => {
    // 準備・実行
    await openDoc(page, "/sample/docs/doc-1", { refs: () => problem(500, { detail: REFS_FAILED }) });
    const toast = toastOf(page, REFS_FAILED);
    await expect(toast).toBeVisible();
    // 検証（通知の開くアニメーションが終わるまで待つ）
    const size = viewportOf(page);
    await expect(async () => {
      const box = await boxOf(toast);
      expect(box.x + box.width).toBeGreaterThan(size.width - 40);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      expect(box.y + box.height).toBeGreaterThan(size.height - 40);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height);
    }).toPass();
  });

  // 幅 48rem 以上でコメントのパネルを開いている間は、パネルの左に通知を出し、パネルの操作を隠さない（正常系）
  test("toast_beside_panel_wide", async ({ page }) => {
    // 準備
    await openComments(page);
    // 実行
    await copyButton(page).click();
    // 検証（通知とパネルの開くアニメーションが終わるまで待つ）
    const toast = statusOf(page, COPIED);
    await expect(toast).toBeVisible();
    await expect(async () => {
      const box = await boxOf(toast);
      expect(box.x + box.width).toBeLessThanOrEqual((await boxOf(panel(page))).x + 1);
    }).toPass();
    await copyButton(page).click({ trial: true });
  });

  // 成功の文を、`role="status"` の通知の中で読み上げの対象に加える（正常系）
  test("toast_status_announced", async ({ page }) => {
    // 準備
    await openComments(page);
    // 実行
    await copyButton(page).click();
    // 検証（読み上げの対象の内容のみを比べるため、文が隠れたままなら一致しない）
    await expect(statusOf(page, COPIED)).toMatchAriaSnapshot(`
      - status:
        - text: ${COPIED}
        - button "閉じる"
    `);
  });

  // 幅 48rem 未満でコメントのパネルを開いている間は、パネルの上に通知を出し、パネルの操作を隠さない（正常系）
  test("toast_above_panel_narrow", async ({ page }) => {
    // 準備・実行（ストーリーの play が、パネルを開いたまま上限の件数のエラーを出す）
    await page.setViewportSize({ width: 390, height: 844 });
    await openStory(page, "docs-docviewscreen--comment-panel-narrow-many-toasts");
    // 検証（通知とパネルの開くアニメーションが終わるまで待つ）
    const latest = toastOf(page, "配信元 sample-5 の一覧を取得できませんでした。");
    await expect(latest).toBeVisible();
    await expect(async () => {
      const box = await boxOf(latest);
      expect(box.y + box.height).toBeLessThanOrEqual((await boxOf(panel(page))).y + 1);
    }).toPass();
    await copyButton(page).click({ trial: true });
  });

  // 領域に収まらない通知は、初めに最新の通知を出し、スクロールで最も古い通知も閉じられる（正常系）
  test("toast_overflow_scroll", async ({ page }) => {
    // 準備（ストーリーの play が、パネルを開いたまま上限の件数のエラーを出す）
    await page.setViewportSize({ width: 390, height: 844 });
    await openStory(page, "docs-docviewscreen--comment-panel-narrow-many-toasts");
    const oldest = toastOf(page, "配信元 sample-1 の一覧を取得できませんでした。");
    const latest = toastOf(page, "配信元 sample-5 の一覧を取得できませんでした。");
    await expect(latest).toBeInViewport({ ratio: 1 });
    await expect(oldest).not.toBeInViewport({ ratio: 1 });
    // 実行
    await closeButton(oldest).click();
    // 検証
    await expect(oldest).toHaveCount(0);
    await expect(latest).toHaveCount(1);
  });

  // 成功は 4 秒で閉じ、エラーは再試行に成功した後も閉じるまで残す（正常系）
  test("toast_auto_close", async ({ page }) => {
    // 準備
    await page.clock.install();
    await openComments(page);
    await setClipboard(page, true);
    await copyButton(page).click();
    await expect(toastOf(page, COPY_FAILED)).toBeVisible();
    await setClipboard(page, false);
    await copyButton(page).click();
    await expect(page.getByText(COPIED)).toBeVisible();
    // 実行
    await page.clock.fastForward(5_000);
    // 検証
    await expect(page.getByText(COPIED)).toHaveCount(0);
    await page.clock.fastForward(60_000);
    await settle(page);
    await expect(toastOf(page, COPY_FAILED)).toBeVisible();
  });

  // 別の文書へ移った後もエラーを残し、閉じるボタンで閉じる（正常系）
  test("toast_error_kept_on_navigation", async ({ page }) => {
    // 準備
    await openComments(page);
    await setClipboard(page, true);
    await copyButton(page).click();
    const toast = toastOf(page, COPY_FAILED);
    await expect(toast).toBeVisible();
    // 実行（画面の移動）
    await page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: "文書 2" }).click();
    // 検証（画面の移動）
    await expect(page).toHaveURL(/\/sample\/docs\/doc-2/);
    await expect(toast).toBeVisible();
    // 実行（閉じる）
    await closeButton(toast).click();
    // 検証（閉じる）
    await expect(toast).toHaveCount(0);
  });

  // 同じ文のエラーは新しい 1 件に置き換え、異なる文のエラーは並べる（正常系）
  test("toast_same_error_replaced", async ({ page }) => {
    // 準備
    await openComments(page, { refs: () => problem(500, { detail: REFS_FAILED }) });
    await setClipboard(page, true);
    await copyButton(page).click();
    await expect(toastOf(page, COPY_FAILED)).toHaveCount(1);
    const first = await toastOf(page, COPY_FAILED).elementHandle();
    // 実行
    await copyButton(page).click();
    // 検証（前の通知が閉じ、新しい通知のみが残る）
    await expect.poll(() => first.evaluate((element) => element.isConnected)).toBe(false);
    await expect(toastOf(page, COPY_FAILED)).toHaveCount(1);
    await expect(toastOf(page, REFS_FAILED)).toHaveCount(1);
  });

  // 同時に 5 件まで出し、超えた分は、表示中の通知を閉じた後に出す（正常系）
  test("toast_limit", async ({ page }) => {
    // 準備（ストーリーの play が、文の異なるエラーを 7 件出す）
    await openStory(page, "shared-toast--over-limit");
    const waiting = toastOf(page, "配信元 sample-6 の一覧を取得できませんでした。");
    await expect(page.getByRole("alert")).toHaveCount(5);
    await expect(waiting).toHaveCount(0);
    // 実行
    await closeButton(toastOf(page, "配信元 sample-1 の一覧を取得できませんでした。")).click();
    // 検証
    await expect(waiting).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(5);
  });

  // エラーが 5 件残っていても、コメントの削除の案内を一番下に出し、`元に戻す` を押せる（正常系）
  test("toast_info_over_errors", async ({ page }) => {
    // 準備（ストーリーの play が、エラーを 5 件出してからコメントを 1 件削除する）
    await page.setViewportSize({ width: 390, height: 844 });
    await openStory(page, "docs-docviewscreen--comment-panel-narrow-undo-over-errors");
    const info = statusOf(page, "コメントを削除しました。");
    await expect(info).toBeInViewport({ ratio: 1 });
    // 表示の上限の 5 件のうち 1 件を案内が使用し、超えたエラー 1 件は、閉じるアニメーションの後に消える
    const errors = toastOf(page, "の一覧を取得できませんでした。");
    await expect(errors).toHaveCount(4);
    const remaining = panel(page).getByRole("listitem");
    await expect(remaining).toHaveCount(2);
    // 実行・検証（案内が閉じる前に、位置を確認してから押す）
    expect((await boxOf(info)).y).toBeGreaterThan((await boxOf(errors.last())).y);
    await page.getByRole("button", { name: "元に戻す", exact: true }).click();
    await expect(remaining).toHaveCount(3);
  });

  // 全ての通知の閉じるボタンに `閉じる` の名前を付け、axe の違反を出さない（正常系）
  test("toast_close_button_name", async ({ page }) => {
    // 準備・実行（ストーリーの play が、文の異なるエラーを 3 件出す）
    await openStory(page, "shared-toast--different-errors");
    // 検証
    await expect(page.getByRole("alert")).toHaveCount(3);
    await expect(closeButton(page.getByRole("alert"))).toHaveCount(3);
    expect(await axeViolations(page)).toEqual([]);
  });

  // 通知の周りの余白の下にある要素を操作できる（正常系）
  test("toast_margin_click_through", async ({ page }) => {
    // 準備・実行
    await openDoc(page, "/sample/docs/doc-1", { refs: () => problem(500, { detail: REFS_FAILED }) });
    const toast = toastOf(page, REFS_FAILED);
    await expect(toast).toBeVisible();
    // 検証（通知の右の余白で一番手前にある要素が、通知の領域の外にある。アニメーションが終わるまで待つ）
    await expect(async () => {
      const box = await boxOf(toast);
      const point = { x: box.x + box.width + 6, y: box.y + box.height / 2 };
      expect(point.x).toBeLessThan(viewportOf(page).width);
      const inRegion = await page.evaluate(
        ({ x, y }) => document.querySelector('.mantine-Notifications-root[data-position="bottom-right"]')?.contains(document.elementFromPoint(x, y)),
        point,
      );
      expect(inRegion).toBe(false);
    }).toPass();
  });
});

test.describe("検索のダイアログ", () => {
  // 検索を開き、結果の選択で rev を保ったその文書を開く（正常系）
  test("search_dialog_result_select", async ({ page }) => {
    // 準備
    const api = await openDoc(page, "/sample/docs/doc-1?rev=develop");
    // 実行
    await page.getByRole("button", { name: /^検索/ }).click();
    await page.getByPlaceholder("文書を検索").fill("ページング");
    await page.getByRole("option", { name: /文書 2/ }).click();
    // 検証
    await expect(page).toHaveURL(/\/sample\/docs\/doc-2\?rev=develop$/);
    expect(api.callsOf("search")[0]?.request.query.get("ref")).toBe("develop");
  });
});

test.describe("ショートカットの一覧", () => {
  // `?` を押すと文書の画面のキーを出す（正常系）
  test("shortcut_dialog", async ({ page }) => {
    await openDoc(page);
    await page.keyboard.press("Shift+/");
    const dialog = page.getByRole("dialog", { name: "キーボードのショートカット" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("検索を開く")).toBeVisible();
  });
});

test.describe("キーボードのショートカット", () => {
  // Ctrl+K で検索のダイアログを開く（正常系）
  test("shortcut_ctrl_k", async ({ page }) => {
    await openDoc(page);
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog", { name: "文書を検索" })).toBeVisible();
  });

  // `/` で検索のダイアログを開く（正常系）
  test("shortcut_slash", async ({ page }) => {
    await openDoc(page);
    await page.keyboard.press("/");
    await expect(page.getByRole("dialog", { name: "文書を検索" })).toBeVisible();
  });

  // 入力欄にフォーカスがあるときは 1 文字のキーを受けない（正常系）
  test("shortcut_ignored_in_input", async ({ page }) => {
    // 準備
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await panel(page).getByRole("button", { name: "修正" }).first().click();
    await expect(panel(page).getByRole("textbox", { name: "コメント" })).toBeFocused();
    // 実行
    await page.keyboard.type("/?");
    // 検証
    await expect(page.getByRole("dialog", { name: "文書を検索" })).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "キーボードのショートカット" })).toHaveCount(0);
  });

  // ダイアログを開いているときは 1 文字のキーを受けない（正常系）
  test("shortcut_ignored_in_dialog", async ({ page }) => {
    await openDoc(page);
    await page.keyboard.press("Shift+/");
    await page.keyboard.press("/");
    await expect(page.getByRole("dialog", { name: "文書を検索" })).toHaveCount(0);
  });

  // 1 文字のショートカットを切ったとき、`/`・`?` を受けず Ctrl+K は受ける（正常系）
  test("shortcut_single_key_off", async ({ page }) => {
    // 準備
    await page.addInitScript(() => {
      localStorage.setItem(
        "dev-docs:v1:shared:preferences",
        JSON.stringify({ state: { colorScheme: "system", singleKeyShortcuts: false }, version: 1 }),
      );
    });
    await openDoc(page);
    // 実行
    await page.keyboard.press("/");
    await page.keyboard.press("Shift+/");
    // 検証
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog", { name: "文書を検索" })).toBeVisible();
  });
});

test.describe("ランドマーク", () => {
  // 1280 幅の本文を表示した状態で、ランドマークの名前の重複を出さない（正常系）
  test("landmarks_unique", async ({ page }) => {
    await openRendered(page);
    const result = await new AxeBuilder({ page }).withRules(["landmark-unique"]).analyze();
    expect(result.violations.map((violation) => violation.id)).toEqual([]);
  });
});

const TERM_MARKDOWN =
  "# 文書 1\n\n## 概要\n\n作業範囲の中だけを書き換える。\n\n## 関連\n\n値は settings を見る。\n";
const ALIASES: AliasItem[] = [
  {
    id: "scope",
    name: "作業範囲",
    aliases: ["scope", "担当範囲"],
    description: "触ってよい範囲",
    aliasType: "term",
    avoid: ["担当領域"],
  },
  {
    id: "settings",
    name: "設定のリファレンス",
    aliases: ["settings"],
    description: "設定のキーの一覧",
    aliasType: "doc",
  },
];

const withAliases =
  (aliases: AliasItem[]): Handler =>
  ({ path }) => ({ body: documentResponse({ path, markdown: TERM_MARKDOWN, aliases }) });

test.describe("本文の用語のツールチップ", () => {
  // 本文の用語の単語にポインターを合わせると、用語の名前と意味のツールチップを出す（正常系）
  test("term_tooltip", async ({ page }) => {
    // 準備
    await openRendered(page, "/sample/docs/doc-1", { document: withAliases(ALIASES) });
    const term = page.getByRole("main").getByText("作業範囲", { exact: true });
    // 実行
    await term.hover();
    // 検証
    const tooltip = page.getByRole("tooltip");
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText("用語");
    await expect(tooltip).toContainText("触ってよい範囲");
  });

  // 文書の別名の単語にポインターを合わせると、関連文書のツールチップを出す（正常系）
  test("term_tooltip_when_doc_alias", async ({ page }) => {
    // 準備
    await openRendered(page, "/sample/docs/doc-1", { document: withAliases(ALIASES) });
    const alias = page.getByRole("main").getByText("settings", { exact: true });
    // 実行
    await alias.hover();
    // 検証
    const tooltip = page.getByRole("group", { name: "「settings」の関連文書" });
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText("設定のリファレンス");
  });

  // aliases が空のときは本文の単語にツールチップを付けない（正常系）
  test("term_tooltip_when_no_aliases", async ({ page }) => {
    // 準備
    await openRendered(page, "/sample/docs/doc-1", { document: withAliases([]) });
    // 実行
    await page.getByRole("main").getByText("作業範囲の中だけを書き換える。").hover();
    // 検証
    await expect(page.getByRole("tooltip")).toHaveCount(0);
  });
});

test.describe("project-index から文書を受け取れないときの表示", () => {
  // 文書の取得が 503 のとき、接続先と理由を画面全体のアラートに出し、再読み込みで取得を再度呼び出す（異常系）
  test("project_index_unreachable_alert", async ({ page }) => {
    // 準備
    const api = await mockApi(page, {
      document: () =>
        problem(503, {
          detail: "project-index（http://127.0.0.1:8786）に接続できませんでした。接続を拒否されました（Connection refused）",
          projectIndex: {
            address: "http://127.0.0.1:8786",
            reason: "接続を拒否されました（Connection refused）",
          },
        }),
    });
    // 実行
    await page.goto("/sample/docs/doc-1");
    const alert = page.getByRole("alert").filter({ hasText: "project-index に接続できませんでした" });
    await expect(alert).toBeVisible();
    const before = api.callsOf("document").length;
    await alert.getByRole("button", { name: "再読み込み" }).click();
    // 検証
    await expect(alert).toContainText("project-index を起動してから、再読み込みしてください。");
    await expect(alert.locator("dd")).toHaveText([
      "http://127.0.0.1:8786",
      "接続を拒否されました（Connection refused）",
    ]);
    await expect.poll(() => api.callsOf("document").length).toBeGreaterThan(before);
  });

  // 文書の取得が 503 の timeout のとき、応答が無かった見出しと説明を出す（異常系）
  test("project_index_timeout_alert", async ({ page }) => {
    // 準備
    await mockApi(page, {
      document: () =>
        problem(503, {
          detail: "project-index（http://127.0.0.1:8786）から応答がありませんでした。待つ上限の 60 秒を超えました。上限は、端末の設定の timeouts.document.fetch_sec で変更できます。",
          projectIndex: {
            address: "http://127.0.0.1:8786",
            reason: "待つ上限の 60 秒を超えました。上限は、端末の設定の timeouts.document.fetch_sec で変更できます。",
            kind: "timeout",
          },
        }),
    });
    // 実行
    await page.goto("/sample/docs/doc-1");
    // 検証
    const alert = page.getByRole("alert").filter({ hasText: "project-index から応答がありませんでした" });
    await expect(alert).toContainText(
      "project-index が配信元を初めて読み込む間は、時間がかかることがあります。しばらく待ってから、再読み込みしてください。",
    );
    await expect(alert.locator("dd")).toHaveText([
      "http://127.0.0.1:8786",
      "待つ上限の 60 秒を超えました。上限は、端末の設定の timeouts.document.fetch_sec で変更できます。",
    ]);
  });

  // 文書の取得が 503 の loading のとき、読み込み中の見出しと説明を出し、起動の案内を出さず、スマホ幅で多数の配信元の理由を折り返す（異常系）
  test("project_index_loading_alert", async ({ page }) => {
    // 準備
    const sources = Array.from({ length: 20 }, (_, index) => `source-with-long-name-${String(index + 1)}`).join("・");
    const reason = `配信元 ${sources} を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）`;
    await page.setViewportSize({ width: 390, height: 844 });
    await mockApi(page, {
      document: () =>
        problem(503, {
          detail: "project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。",
          projectIndex: { address: "http://127.0.0.1:8786", reason, kind: "loading" },
        }),
    });
    // 実行
    await page.goto("/sample/docs/doc-1");
    // 検証
    const alert = page.getByRole("alert").filter({ hasText: "project-index が配信元を読み込み中です" });
    await expect(alert).toContainText(
      "読み込みが終わると表示できます。しばらく待ってから、再読み込みしてください。",
    );
    await expect(alert).not.toContainText("project-index を起動してから");
    await expect(alert.locator("dd")).toHaveText(["http://127.0.0.1:8786", reason]);
    await expect(alert.getByRole("button", { name: "再読み込み" })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
  });

  // 文書の取得が 502 のとき、処理に失敗した見出しと説明と project-index の理由を出し、スマホ幅で長い理由を折り返す（異常系）
  test("project_index_failed_alert", async ({ page }) => {
    // 準備
    const reason = `git archive --format=tar ${"0123456789abcdef".repeat(5)}: 20 秒を超えたため止めました`;
    await page.setViewportSize({ width: 390, height: 844 });
    await mockApi(page, {
      document: () =>
        problem(502, {
          detail: `project-index（http://127.0.0.1:8786）が要求を処理できませんでした。${reason}`,
          projectIndex: { address: "http://127.0.0.1:8786", reason, kind: "failed" },
        }),
    });
    // 実行
    await page.goto("/sample/docs/doc-1");
    // 検証
    const alert = page.getByRole("alert").filter({ hasText: "project-index が要求を処理できませんでした" });
    await expect(alert).toContainText(
      "時間をおいて再読み込みすると、開けることがあります。続くときは、project-index のログで原因を確認してください。",
    );
    await expect(alert.locator("dd")).toHaveText(["http://127.0.0.1:8786", reason]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
  });
});

test.describe("サーバーから応答が無い場合の表示", () => {
  for (const { name, reason } of NO_RESPONSES) {
    // 文書の取得の応答が無いと、画面全体に見出しと理由を出し、再読み込みで文書を出す（異常系）
    test(`no_response_alert_${name}`, async ({ page }) => {
      // 準備
      await mockApi(page);
      const server = await dropResponse(page, { path: /\/_api\/sources\/sample\/docs/, method: "GET", how: name });
      // 実行
      await page.goto("/sample/docs/doc-1");
      // 検証
      const alert = page.getByRole("alert").filter({ has: page.getByRole("heading", { name: "画面を表示できませんでした。" }) });
      await expect(alert).toContainText(reason);
      await expect(page.getByRole("banner")).toHaveCount(0);
      // 実行（再読み込み）
      server.recover();
      await alert.getByRole("button", { name: "再読み込み" }).click();
      // 検証（再読み込み）
      await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText("文書 1");
      await expect(alert).toHaveCount(0);
    });
  }

  // `/` を開いたときの端末の設定の取得の応答が無くても、同じ見出しと理由を出す（異常系）
  test("no_response_alert_on_root", async ({ page }) => {
    // 準備
    await mockApi(page);
    await dropResponse(page, { path: /\/_api\/settings\/sources$/, method: "GET", how: "disconnected" });
    // 実行
    await page.goto("/");
    // 検証
    const alert = page.getByRole("alert").filter({ has: page.getByRole("heading", { name: "画面を表示できませんでした。" }) });
    await expect(alert).toContainText("サーバーとの通信に失敗しました。");
  });

  // スマホ幅でも、長い理由が横にはみ出さない（異常系）
  test("no_response_alert_when_narrow", async ({ page }) => {
    // 準備
    await page.setViewportSize({ width: 320, height: 844 });
    await mockApi(page);
    await dropResponse(page, { path: /\/_api\/sources\/sample\/docs/, method: "GET", how: "timeout" });
    // 実行
    await page.goto("/sample/docs/doc-1");
    // 検証
    await expect(page.getByText("timeouts.screen.api_sec")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    ).toBe(true);
  });
});

test.describe("画面の API の応答が無い場合の通知", () => {
  // リビジョンの一覧の取得の応答が無いと、理由を画面の右下の通知に出す（異常系）
  test("refs_no_response_toast", async ({ page }) => {
    // 準備
    await mockApi(page);
    await dropResponse(page, { path: /\/_api\/sources\/sample\/refs$/, method: "GET", how: "timeout" });
    // 実行
    await page.goto("/sample/docs/doc-1");
    // 検証
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: NO_RESPONSES[0].reason }).first()).toBeVisible();
  });

  // 画面の検索の応答が無いと、件数の文言の場所に理由を出す（異常系）
  test("search_no_response", async ({ page }) => {
    // 準備
    await mockApi(page);
    await dropResponse(page, { path: /\/_api\/sources\/sample\/search$/, method: "GET", how: "timeout" });
    await page.goto("/sample/docs/doc-1");
    // 実行
    await page.getByRole("button", { name: /^検索/ }).click();
    await page.getByPlaceholder("文書を検索").fill("ページング");
    // 検証
    await expect(page.getByRole("dialog").getByRole("status")).toHaveText(NO_RESPONSES[0].reason);
  });
});

test.describe("レビュー中のボタン", () => {
  // トップバーのレビュー中のボタンで、この画面のレビュー中のパネルを開閉する（正常系）
  test("open_pending_panel", async ({ page }) => {
    await openDoc(page);
    const button = page.getByRole("button", { name: /^レビュー中( \d+ 件)?$/ });
    await button.click();
    // レビュー中のパネルの開閉は URL の `panel` に保つ
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1\?panel=edits$/);
    const panel = page.getByRole("dialog", { name: "レビュー中" }).or(page.getByRole("complementary", { name: "レビュー中" }));
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });

  // ツールチップが CSS で非表示の画面幅でも、ツールチップの遅延の後の Esc 1 回でパネルを閉じる（正常系）
  test("open_pending_panel_with_hidden_tooltip", async ({ page }) => {
    await openDoc(page);
    const button = page.getByRole("button", { name: /^レビュー中( \d+ 件)?$/ });
    await button.click();
    const panel = page.getByRole("dialog", { name: "レビュー中" });
    await expect(panel).toBeVisible();
    const tooltip = page.getByRole("tooltip", { includeHidden: true });
    await expect(tooltip).toHaveCount(1);
    await expect(tooltip).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  // ツールチップが表示される画面幅でも、Esc 1 回でパネルを閉じる（正常系）
  test("open_pending_panel_with_tooltip", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await openDoc(page);
    const button = page.getByRole("button", { name: /^レビュー中( \d+ 件)?$/ });
    await button.click();
    const panel = page.getByRole("dialog", { name: "レビュー中" });
    await expect(panel).toBeVisible();
    await expect(page.getByRole("tooltip", { name: "レビュー中" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(button).toBeFocused();
  });
});

test.describe("その他の操作のメニュー", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const overflowButton = (page: Page) => page.getByRole("banner").getByRole("button", { name: /^その他の操作/ });
  const pendingPanel = (page: Page) => page.getByRole("dialog", { name: "レビュー中" });
  /** メニューを開いて項目を押す */
  const chooseItem = async (page: Page, name: string | RegExp) => {
    await overflowButton(page).click();
    await page.getByRole("menuitem", { name }).click();
  };

  // 狭い幅では、メタデータ・レビュー中・設定・明暗をメニューへまとめ、検索・コメント・文書の一覧のボタンを残す（正常系）
  test("overflow_menu_items", async ({ page }) => {
    // 準備
    await openDoc(page);
    const banner = page.getByRole("banner");
    // 実行
    await overflowButton(page).click();
    // 検証
    await expect(page.getByRole("menuitem")).toHaveText([
      "メタデータ",
      "レビュー中",
      "設定",
      "明暗: OS に従う（押すとライト）",
    ]);
    await closeMenuByEscape(page);
    await expect(banner.getByRole("button", { name: "文書の一覧を開く" })).toBeVisible();
    await expect(banner.getByRole("button", { name: /^検索/ })).toBeVisible();
    await expect(banner.getByRole("button", { name: /^コメント/ })).toBeVisible();
    await expect(banner.getByRole("button", { name: /^明暗: / })).toHaveCount(0);
  });

  for (const [item, name, url] of [
    ["メタデータ", "metadata", /\/sample\/_metadata/],
    ["設定", "settings", /\/_settings$/],
  ] as const) {
    // メニューの項目で、同じ名前のボタンと同じ画面を開く（正常系）
    test(`overflow_menu_open_${name}`, async ({ page }) => {
      // 準備
      await openDoc(page);
      // 実行
      await chooseItem(page, item);
      // 検証
      await expect(page).toHaveURL(url);
    });
  }

  // 幅 320px でも、キーボードのみで明暗を OS に従う → ライト → ダーク → OS に従うの順で切り替え、ブラウザに保存する。メニューは閉じない（正常系）
  test("overflow_menu_color_scheme", async ({ page }) => {
    // 準備（OS の明暗をダークにして、OS に従う状態とライト・ダークに固定した状態を区別する）
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ colorScheme: "dark" });
    await openDoc(page);
    const html = page.locator("html");
    const stored = () => page.evaluate(() => localStorage.getItem("dev-docs:v1:shared:preferences"));
    await expect(overflowButton(page)).toBeInViewport({ ratio: 1 });
    await overflowButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "メタデータ" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(page.getByRole("menuitem", { name: /^明暗: / })).toBeFocused();
    // 実行・検証
    for (const [after, scheme, saved] of [
      ["明暗: ライト（押すとダーク）", "light", "light"],
      ["明暗: ダーク（押すと OS に従う）", "dark", "dark"],
      ["明暗: OS に従う（押すとライト）", "dark", "auto"],
    ] as const) {
      await page.keyboard.press("Enter");
      await expect(page.getByRole("menuitem", { name: after })).toBeFocused();
      await expect(html).toHaveAttribute("data-mantine-color-scheme", scheme);
      expect(await stored()).toContain(`"colorScheme":"${saved}"`);
    }
  });

  for (const close of ["button", "escape"] as const) {
    // `レビュー中` の項目でパネルを開き、閉じるボタンか Esc で閉じると、「その他の操作」のボタンへフォーカスを戻す（正常系）
    test(`overflow_menu_pending_panel_closed_by_${close}`, async ({ page }) => {
      // 準備
      await openDoc(page);
      // 実行
      await chooseItem(page, "レビュー中");
      // 検証
      await expect(pendingPanel(page)).toBeVisible();
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(page).toHaveURL(/\/sample\/docs\/doc-1\?panel=edits$/);
      // 実行
      if (close === "button") await pendingPanel(page).getByRole("button", { name: "閉じる" }).click();
      else await page.keyboard.press("Escape");
      // 検証
      await expect(pendingPanel(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/sample\/docs\/doc-1$/);
      await expect(overflowButton(page)).toBeFocused();
    });
  }

  // 項目を再度押すと、開いているレビュー中のパネルを閉じる（正常系）
  test("overflow_menu_pending_panel_toggle", async ({ page }) => {
    // 準備
    await openDoc(page);
    await chooseItem(page, "レビュー中");
    await expect(pendingPanel(page)).toBeVisible();
    // 実行
    await chooseItem(page, "レビュー中");
    // 検証
    await expect(pendingPanel(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1$/);
  });

  for (const [name, restore] of [
    ["reload", (page: Page) => page.reload()],
    [
      "back",
      async (page: Page) => {
        await page.getByRole("button", { name: "文書の一覧を開く" }).click();
        await page.getByRole("dialog", { name: "文書の一覧" }).getByRole("link", { name: "文書 2" }).click();
        await expect(page).toHaveURL(/\/sample\/docs\/doc-2/);
        await page.goBack();
      },
    ],
  ] as const) {
    // レビュー中のパネルを開いた状態が、再読み込みと戻るで戻る（正常系）
    test(`pending_panel_restored_on_${name}`, async ({ page }) => {
      // 準備
      await openDoc(page);
      await chooseItem(page, "レビュー中");
      await expect(pendingPanel(page)).toBeVisible();
      // 実行
      await restore(page);
      // 検証
      await expect(page).toHaveURL(/\/sample\/docs\/doc-1\?panel=edits$/);
      await expect(pendingPanel(page)).toBeVisible();
    });
  }

  // `panel=edits` を持つ URL を開くと、レビュー中のパネルを開いて始める（正常系）
  test("pending_panel_restored_on_url", async ({ page }) => {
    // 準備・実行
    await openDoc(page, "/sample/docs/doc-1?panel=edits");
    // 検証
    await expect(pendingPanel(page)).toBeVisible();
    await expect(pendingPanel(page)).toContainText("編集中の変更はありません。");
  });
});

test.describe("検索から除外のマーカー", () => {
  const withExcluded: Handler = ({ path }) => ({
    body: documentResponse({
      path,
      tabs: [
        {
          title: "規約",
          active: true,
          items: [
            { kind: "page", title: "文書 1", path: "docs/doc-1", items: [], change: null, excluded: false },
            { kind: "page", title: "文書 2", path: "docs/doc-2", items: [], change: null, excluded: true },
          ],
        },
      ],
    }),
  });

  // 検索から除外される page をサイドバーに残し、`検索から除外` のアイコンを付け、選ぶとその文書を開く（正常系）
  test("sidebar_excluded_marker", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1", { document: withExcluded });
    const list = page.getByRole("navigation", { name: "文書の一覧" });
    const excluded = list.getByRole("link", { name: /文書 2/ });
    await expect(list.getByRole("img", { name: "検索から除外" })).toHaveCount(1);
    await expect(excluded.getByRole("img", { name: "検索から除外" })).toBeVisible();
    await expect(list.getByRole("link", { name: "文書 1" }).getByRole("img")).toHaveCount(0);
    await excluded.click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-2$/);
  });
});

const RULE_SOURCE = [
  "id: rule-sample",
  "name: 文書の編集",
  "description: 本文を編集する決まり",
  "status: current",
  "items:",
  "  - id: overview",
  "    body: 本文の概要",
  "rows:",
  "  - word: 直す",
  "    replacement: 修正",
  "",
].join("\n");

const RULE_ROWS = [{ word: "直す", replacement: "修正" }];

/** 規約の文書（YAML）の本文の編集の情報 */
const ruleEdit = (): DocumentEdit => ({
  docId: "rule-sample",
  kind: "rule",
  filePath: "docs/rule/rule-sample.yaml",
  version: "a1b2c3",
  baseCommit: "1111111",
  language: "yaml",
  source: RULE_SOURCE,
  blocks: [
    { path: "description", label: "説明", type: "string", value: "本文を編集する決まり", markdown: "本文を編集する決まり", options: null, columns: null },
    { path: "status", label: "状態", type: "enum", value: "current", markdown: "**状態**: current", options: ["current", "draft"], columns: null },
    { path: "#items[overview].body", label: "overview の 本文", type: "markdown", value: "本文の概要", markdown: "### overview\n\n本文の概要", options: null, columns: null },
    {
      path: "rows",
      label: "単語の対応表",
      type: "table",
      value: RULE_ROWS,
      markdown: "| word | replacement |\n| --- | --- |\n| 直す | 修正 |",
      options: null,
      columns: ["word", "replacement"],
    },
  ],
  titleBlock: { path: "name", label: "名前", type: "string", value: "文書の編集", markdown: "# 文書の編集", options: null, columns: null },
});

/** ガイドの文書（Markdown）の本文の編集の情報 */
const guideEdit = (): DocumentEdit => ({
  docId: "guide.md",
  kind: "guide",
  filePath: "guide.md",
  version: "d4e5f6",
  baseCommit: "1111111",
  language: "markdown",
  source: "# 案内\n\n1 行目の説明\n",
  blocks: [],
  titleBlock: null,
});

const RULE_PATH = "docs/rule/rule-sample";
const RULE_URL = `/sample/${RULE_PATH}`;
const GUIDE_URL = "/sample/files/guide.md";

type EditEnv = {
  previews: { path: string; content: string }[];
  commits: Record<string, unknown>[];
  documents: () => number;
};

/** 本文を編集できる文書を返却し、本文のプレビューと直コミットを差し替えて画面を開く */
const openEditable = async (
  page: Page,
  url: string,
  options: {
    edit?: DocumentEdit | null;
    preview?: (content: string) => Record<string, unknown>;
  } = {},
): Promise<EditEnv> => {
  let documents = 0;
  const document: Handler = ({ path, query }) => {
    documents += 1;
    const guide = path.startsWith("files/");
    const edit = options.edit !== undefined ? options.edit : guide ? guideEdit() : ruleEdit();
    return {
      body: documentResponse({
        path,
        ref: query.get("ref") ?? "develop",
        markdown: guide ? "# 案内\n\n1 行目の説明\n" : "# 文書の編集\n\n本文を編集する決まり\n\n**状態**: current\n",
        edit,
      }),
    };
  };
  await mockApi(page, { document });
  const env: EditEnv = { previews: [], commits: [], documents: () => documents };
  await page.route("**/_api/sources/sample/preview", async (route) => {
    const body = route.request().postDataJSON() as { path: string; content: string };
    env.previews.push(body);
    const reply = options.preview?.(body.content) ?? { markdown: `プレビュー: ${body.content.length}`, conversionError: null, fallback: false };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(reply) });
  });
  await page.route("**/_api/sources/sample/commits", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    env.commits.push(body);
    const edits = (body["edits"] as { key: string }[]) ?? [];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        applied: body["dryRun"] !== true,
        results: edits.map((item) => ({ key: item.key, status: "updated", version: "v2", diff: `+${item.key}` })),
        commit: body["dryRun"] === true ? null : { sha: "0a1b2c3d4e5f", branch: "develop", retried: false },
      }),
    });
  });
  await page.goto(url);
  await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
  return env;
};

const pendingButton = (page: Page, count: number) => page.getByRole("button", { name: count > 0 ? `レビュー中 ${count} 件` : "レビュー中", exact: true });

/** 表示した場所で修正の表示で、文字列の項目を修正する */
const editInline = async (page: Page, label: string, value: string) => {
  await page.getByRole("button", { name: `${label} を編集` }).click();
  const input = page.getByRole("textbox", { name: label, exact: true });
  await input.fill(value);
  await input.press("Enter");
};

test.describe("編集のボタン", () => {
  // edit がある YAML の文書は、編集のボタンで `edit=fields` を開く（正常系）
  test("edit_button_yaml", async ({ page }) => {
    await openEditable(page, RULE_URL);
    await page.getByRole("button", { name: "編集", exact: true }).click();
    await expect(page).toHaveURL(/edit=fields/);
    await expect(page.getByRole("button", { name: "説明 を編集" })).toBeVisible();
  });

  // Markdown の文書は、編集のボタンで `edit=file` を開く（正常系）
  test("edit_button_markdown", async ({ page }) => {
    await openEditable(page, GUIDE_URL);
    await page.getByRole("button", { name: "編集", exact: true }).click();
    await expect(page).toHaveURL(/edit=file/);
    await expect(page.getByRole("textbox", { name: "guide.md" })).toBeVisible();
  });

  // edit が null の文書には、編集のボタンを出さない（正常系）
  test("edit_button_hidden", async ({ page }) => {
    await openEditable(page, RULE_URL, { edit: null });
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "編集", exact: true })).toHaveCount(0);
  });
});

test.describe("編集の方式の切り替え", () => {
  // YAML の文書は 2 つの方式を出し、今の方式を押した状態にして、押すと方式を切り替える（正常系）
  test("edit_mode_toggle", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    const group = page.getByRole("radiogroup", { name: "編集の方式" });
    await expect(group.getByRole("radio", { name: "表示した場所で修正" })).toBeChecked();
    await expect(group.getByRole("radio", { name: "ファイル全体" })).not.toBeChecked();
    await group.getByText("ファイル全体", { exact: true }).click();
    await expect(page).toHaveURL(/edit=file/);
    await expect(page.getByRole("textbox", { name: "docs/rule/rule-sample.yaml" })).toBeVisible();
  });

  // もう一方の方式の変更がある間は切り替えさせず、理由を出す（正常系）
  test("edit_mode_toggle_disabled", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await editInline(page, "説明", "修正後の説明");
    const group = page.getByRole("radiogroup", { name: "編集の方式" });
    await expect(group.getByRole("radio", { name: "ファイル全体" })).toBeDisabled();
    await expect(page.getByText("表示した場所で修正の変更をコミットするか元に戻すと切り替えられます。")).toBeVisible();
  });

  // Markdown の文書には方式の切り替えを出さない（正常系）
  test("edit_mode_toggle_markdown", async ({ page }) => {
    await openEditable(page, `${GUIDE_URL}?edit=file`);
    await expect(page.getByRole("radiogroup", { name: "編集の方式" })).toHaveCount(0);
  });
});

test.describe("編集を終了", () => {
  // 編集を終了で edit を除いた同じ文書を開き、編集中の変更は残す（正常系）
  test("edit_finish", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await editInline(page, "説明", "修正後の説明");
    await page.getByRole("button", { name: "編集を終了" }).click();
    await expect(page).not.toHaveURL(/edit=/);
    await expect(page.getByRole("button", { name: "編集", exact: true })).toBeVisible();
    await expect(pendingButton(page, 1)).toBeVisible();
  });
});

test.describe("項目のブロックとその場の入力欄", () => {
  // 修正できる項目ごとに編集のボタンを並べ、文字列の項目はその場の入力欄で修正して変更ありを出す（正常系）
  test("inline_string", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    for (const label of ["説明", "状態", "overview の 本文", "単語の対応表", "名前"]) {
      await expect(page.getByRole("button", { name: `${label} を編集` })).toBeVisible();
    }
    await page.getByRole("button", { name: "説明 を編集" }).click();
    const input = page.getByRole("textbox", { name: "説明", exact: true });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("本文を編集する決まり");
    await input.fill("修正後の説明");
    await input.press("Enter");
    await expect(input).toHaveCount(0);
    await expect(page.locator('[data-edit-path="description"]')).toContainText("変更あり");
    await expect(pendingButton(page, 1)).toBeVisible();
  });

  // 元の値に戻すと編集中の変更から除く（正常系）
  test("inline_revert", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await editInline(page, "説明", "修正後の説明");
    await expect(pendingButton(page, 1)).toBeVisible();
    await editInline(page, "説明", "本文を編集する決まり");
    await expect(pendingButton(page, 0)).toBeVisible();
  });

  // enum の項目は選択肢から選ぶ（正常系）
  test("inline_enum", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await page.getByRole("button", { name: "状態 を編集" }).click();
    await page.getByRole("combobox", { name: "状態" }).click();
    await page.getByRole("option", { name: "draft" }).click();
    await expect(pendingButton(page, 1)).toBeVisible();
  });

  // 文書のタイトルもその場の入力欄で修正する（正常系）
  test("inline_title", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await editInline(page, "名前", "修正後の名前");
    await expect(page.getByRole("heading", { level: 1, name: "修正後の名前" })).toBeVisible();
    await expect(pendingButton(page, 1)).toBeVisible();
  });
});

test.describe("表のセルの入力欄", () => {
  // 入力欄の周囲の余白は、カーソルと面の色を変えず、行にフォーカスを移さない（正常系）
  test("table_cells_cursor", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await page.getByRole("button", { name: "単語の対応表 を編集" }).click();
    const input = page.getByRole("textbox", { name: "単語の対応表 の 1 行目の replacement" });
    const cell = page.getByRole("cell").filter({ has: input });
    const before = await backgroundOf(cell);
    expect(await cursorAt(input)).toBe("text");
    expect(await cursorAt(cell, { x: 2, y: 2 })).not.toBe("pointer");
    expect(await backgroundOf(cell)).toBe(before);
    await expect(page.locator("mdmark-table tbody tr[tabindex]")).toHaveCount(0);
  });

  // Tab で、行にフォーカスを移さずに、次の入力欄へ移る（正常系）
  test("table_cells_tab_order", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await page.getByRole("button", { name: "単語の対応表 を編集" }).click();
    await page.getByRole("textbox", { name: "単語の対応表 の 1 行目の word" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("textbox", { name: "単語の対応表 の 1 行目の replacement" })).toBeFocused();
  });

  // 表の項目は行と列ごとの入力欄で修正し、行の配列を編集中の変更に入れる（正常系）
  test("table_cells", async ({ page }) => {
    const env = await openEditable(page, `${RULE_URL}?edit=fields`);
    await page.getByRole("button", { name: "単語の対応表 を編集" }).click();
    const cell = page.getByRole("textbox", { name: "単語の対応表 の 1 行目の replacement" });
    await expect(cell).toHaveValue("修正");
    await cell.fill("修正する");
    await expect(pendingButton(page, 1)).toBeVisible();
    await pendingButton(page, 1).click();
    await page.getByRole("button", { name: "差分確認" }).click();
    await expect.poll(() => env.commits.length).toBe(1);
    expect(env.commits[0]).toMatchObject({
      edits: [{ kind: "body", docId: "rule-sample", values: { rows: [{ word: "直す", replacement: "修正する" }] } }],
    });
  });
});

/** 下から出し終える（パネルの下端が画面の下端にそろう）まで待つ */
const waitSlidIn = async (page: Page, sheet: Locator) =>
  expect
    .poll(async () => {
      const box = await boxOf(sheet);
      return Math.abs(box.y + box.height - viewportOf(page).height) <= 1;
    })
    .toBe(true);

/**
 * 狭い幅の Markdown の項目のパネルが、見出しの行を上限（画面の高さの 75%）に収める最も低い画面の高さ。
 * 高い画面で開いて、パネルの高さからスクロールする本文の領域の高さを除いた見出しの行の高さから求める
 */
const fieldPanelSwitchHeight = async (page: Page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "overview の 本文 を編集" }).click();
  const sheet = page.getByRole("dialog", { name: "overview の 本文 の編集" });
  await expect(sheet.getByRole("textbox", { name: "本文" })).toBeVisible();
  const fixed = (await boxOf(sheet)).height - (await boxOf(sheet.locator(".mantine-Drawer-body"))).height;
  await sheet.getByRole("button", { name: "閉じる" }).click();
  await expect(sheet).toHaveCount(0);
  return Math.ceil(fixed / 0.75);
};

test.describe("Markdown の項目のパネル", () => {
  // Markdown の項目はパネルのエディタで修正し、プレビューを出し、元に戻すで取り消して、Esc で閉じる（正常系）
  test("markdown_field_panel", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    const open = page.getByRole("button", { name: "overview の 本文 を編集" });
    await open.click();
    const sheet = page.getByRole("dialog", { name: "overview の 本文 の編集" });
    await expect(sheet).toContainText("#items[overview].body");
    const editor = sheet.getByRole("textbox", { name: "本文" });
    await expect(editor).toHaveValue("本文の概要");
    await editor.fill("修正後の概要");
    await expect(sheet.getByRole("region", { name: "プレビュー" })).toContainText("修正後の概要");
    await expect(sheet.getByText("変更あり")).toBeVisible();
    await expect(pendingButton(page, 1)).toBeVisible();
    await sheet.getByRole("button", { name: "元に戻す" }).click();
    await expect(editor).toHaveValue("本文の概要");
    await expect(pendingButton(page, 0)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(open).toBeFocused();
  });

  // トップバーのボタンのツールチップが出ていても、エディタで押した Esc 1 回でパネルを閉じる（正常系）
  test("markdown_field_panel_close_with_tooltip", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    const open = page.getByRole("button", { name: "overview の 本文 を編集" });
    await open.click();
    const sheet = page.getByRole("dialog", { name: "overview の 本文 の編集" });
    await expect(sheet.getByRole("textbox", { name: "本文" })).toBeFocused();
    // 項目の編集ボタンはパネルに覆われるため、覆われないトップバーのボタンにポインターを乗せる
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).hover();
    await expect(page.getByRole("tooltip", { name: "コメント" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(open).toBeFocused();
  });

  // 画面幅が 48rem 未満では画面の高さの 75% 以内で、見出しを残してエディタとプレビューをスクロールする（正常系）
  test("markdown_field_panel_narrow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await page.getByRole("button", { name: "overview の 本文 を編集" }).click();
    const sheet = page.getByRole("dialog", { name: "overview の 本文 の編集" });
    await expect(sheet.getByRole("textbox", { name: "本文" })).toBeVisible();
    await waitSlidIn(page, sheet);
    const box = await boxOf(sheet);
    expect(box.height).toBeLessThanOrEqual(844 * 0.75 + 1);
    expect(box.y + box.height).toBeGreaterThanOrEqual(843);
    const title = await boxOf(sheet.getByRole("heading", { name: "overview の 本文 の編集" }));
    expect(title.y).toBeGreaterThanOrEqual(box.y - 1);
    expect(await sheet.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  });

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    // コードブロックを持つ長い値をプレビューしても、見出しの下の領域だけをスクロールし、パネル全体の縦のスクロールバーを出さない（正常系）
    test(`markdown_field_panel_scroll_${String(viewport.width)}`, async ({ page }) => {
      // 準備
      await page.setViewportSize(viewport);
      await openEditable(page, `${RULE_URL}?edit=fields`);
      await page.getByRole("button", { name: "overview の 本文 を編集" }).click();
      const sheet = page.getByRole("dialog", { name: "overview の 本文 の編集" });
      // 実行
      await sheet
        .getByRole("textbox", { name: "本文" })
        .fill(`${"本文の段落です。\n\n".repeat(60)}\`\`\`python\nprint(1)\n\`\`\`\n`);
      await expect(sheet.locator(".mdmark-code-status")).toBeAttached();
      // 検証
      const overflow = (locator: Locator) => locator.evaluate((el) => el.scrollHeight - el.clientHeight);
      await expect.poll(() => overflow(sheet.locator(".mantine-Drawer-body"))).toBeGreaterThan(0);
      expect(await overflow(sheet)).toBeLessThanOrEqual(1);
    });
  }

  // 見出しが 75% に収まる最も低い高さでは、パネル全体をスクロールせずに見出しを残す（正常系）
  test("markdown_field_panel_above_switch", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    const height = (await fieldPanelSwitchHeight(page)) + 1;
    await page.setViewportSize({ width: 390, height });
    await page.getByRole("button", { name: "overview の 本文 を編集" }).click();
    const sheet = page.getByRole("dialog", { name: "overview の 本文 の編集" });
    await expect(sheet).toBeAttached();
    await waitSlidIn(page, sheet);
    const box = await boxOf(sheet);
    expect(box.height).toBeLessThanOrEqual(height * 0.75 + 1);
    const title = await boxOf(sheet.getByRole("heading", { name: "overview の 本文 の編集" }));
    expect(title.y).toBeGreaterThanOrEqual(box.y - 1);
    expect(title.y + title.height).toBeLessThanOrEqual(box.y + box.height + 1);
    expect(await sheet.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  });

  // 見出しだけで 75% に収まらない高さでは、パネル全体をスクロールしてエディタへ届く（正常系）
  test("markdown_field_panel_below_switch", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await page.setViewportSize({ width: 390, height: (await fieldPanelSwitchHeight(page)) - 2 });
    await page.getByRole("button", { name: "overview の 本文 を編集" }).click();
    const sheet = page.getByRole("dialog", { name: "overview の 本文 の編集" });
    await expect(sheet).toBeAttached();
    await waitSlidIn(page, sheet);
    expect(await sheet.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
    const editor = sheet.getByRole("textbox", { name: "本文" });
    await editor.scrollIntoViewIfNeeded();
    await expect(editor).toBeInViewport({ ratio: 0.1 });
  });
});

test.describe("ファイル全体のエディタとプレビュー", () => {
  // YAML の文書は、入力が止まった後に本文のプレビューを呼んで描き、変更ありと元に戻すを出す（正常系）
  test("whole_file_yaml", async ({ page }) => {
    const env = await openEditable(page, `${RULE_URL}?edit=file`, {
      preview: (content) => ({ markdown: content.includes("修正後") ? "修正後の説明を描いた" : "元の説明", conversionError: null, fallback: false }),
    });
    const editor = page.getByRole("textbox", { name: "docs/rule/rule-sample.yaml" });
    await expect(editor).toHaveValue(RULE_SOURCE);
    await editor.fill(RULE_SOURCE.replace("本文を編集する決まり", "修正後の説明"));
    await expect(page.getByRole("region", { name: "プレビュー" })).toContainText("修正後の説明を描いた");
    expect(env.previews.at(-1)).toMatchObject({ path: RULE_PATH });
    await expect(page.getByText("変更あり")).toBeVisible();
    await page.getByRole("button", { name: "元に戻す" }).click();
    await expect(editor).toHaveValue(RULE_SOURCE);
    await expect(pendingButton(page, 0)).toBeVisible();
  });

  // 解析できない YAML は、行と列と理由の alert を出し、エディタに aria-invalid を付け、最後に変換できた内容を残す（異常系）
  test("whole_file_invalid", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=file`, {
      preview: (content) =>
        content.includes("\t")
          ? { markdown: null, conversionError: { line: 3, column: 1, detail: "タブは使用できません" }, fallback: false }
          : { markdown: "元の説明", conversionError: null, fallback: false },
    });
    const editor = page.getByRole("textbox", { name: "docs/rule/rule-sample.yaml" });
    await editor.fill(RULE_SOURCE.replace("description:", "\tdescription:"));
    const alert = page.getByRole("alert").filter({ hasText: "YAML として解析できません" });
    await expect(alert).toContainText("3 行 1 列: タブは使用できません。このままでは差分確認とコミットでエラーが発生します。");
    await expect(editor).toHaveAttribute("aria-invalid", "true");
  });

  // 位置が分からない解析の失敗は、行と列を省いて理由のみを出す（異常系）
  test("whole_file_invalid_position_unknown", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=file`, {
      preview: (content) =>
        content.includes("2026-02-30")
          ? { markdown: null, conversionError: { line: null, column: null, detail: "day is out of range for month" }, fallback: false }
          : { markdown: "元の説明", conversionError: null, fallback: false },
    });
    const editor = page.getByRole("textbox", { name: "docs/rule/rule-sample.yaml" });
    await editor.fill(`${RULE_SOURCE}reviewed: 2026-02-30\n`);
    const alert = page.getByRole("alert").filter({ hasText: "YAML として解析できません" });
    await expect(alert).toContainText("day is out of range for month。このままでは差分確認とコミットでエラーが発生します。");
    await expect(alert).not.toContainText("行");
    await expect(editor).toHaveAttribute("aria-invalid", "true");
  });

  // 変換のスクリプトを指す種類は、標準の変換で表示している旨を出す（正常系）
  test("whole_file_fallback", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=file`, {
      preview: () => ({ markdown: "標準の変換", conversionError: null, fallback: true }),
    });
    await page.getByRole("textbox", { name: "docs/rule/rule-sample.yaml" }).fill(`${RULE_SOURCE}# 追記\n`);
    await expect(page.getByText("この種類のプレビューは、配信元の変換を使用できないため標準の変換で表示しています。")).toBeVisible();
  });

  /** ファイル全体の編集を開き、書き換えた内容のプレビューを `fail` で失敗させる */
  const openWithFailingPreview = async (page: Page, fail: (route: Route) => Promise<void>) => {
    await openEditable(page, `${RULE_URL}?edit=file`, {
      preview: (content) => ({ markdown: content.includes("復帰") ? "復帰後の説明を描いた" : "元の説明", conversionError: null, fallback: false }),
    });
    await page.route("**/_api/sources/sample/preview", async (route) => {
      const { content } = route.request().postDataJSON() as { content: string };
      if (content.includes("失敗する")) await fail(route);
      else await route.fallback();
    });
    const editor = page.getByRole("textbox", { name: "docs/rule/rule-sample.yaml" });
    const preview = page.getByRole("region", { name: "プレビュー" });
    await expect(preview).toContainText("本文を編集する決まり");
    await editor.fill(RULE_SOURCE.replace("本文を編集する決まり", "失敗する説明"));
    return { editor, preview, alert: page.getByRole("alert").filter({ hasText: "プレビューを表示できませんでした" }) };
  };

  // プレビューが 200 以外を返却すると、エディタと最後のプレビューを残して理由を出し、次に取得できたら消す（異常系）
  test("whole_file_preview_failed", async ({ page }) => {
    // 準備・実行
    const { editor, preview, alert } = await openWithFailingPreview(page, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/problem+json",
        body: JSON.stringify(problem(500, { detail: "プレビューの変換に失敗しました" }).body),
      }),
    );
    // 検証
    await expect(alert).toContainText("プレビューの変換に失敗しました");
    await expect(preview).toContainText("本文を編集する決まり");
    await expect(editor).toHaveValue(/失敗する説明/);
    // 実行（次の入力）
    await editor.fill(RULE_SOURCE.replace("本文を編集する決まり", "復帰した説明"));
    // 検証（次の入力）
    await expect(preview).toContainText("復帰後の説明を描いた");
    await expect(alert).toHaveCount(0);
  });

  // プレビューの応答が無いと、エディタと最後のプレビューを残して理由を出し、スマホ幅でも横にはみ出さない（異常系）
  test("whole_file_preview_no_response", async ({ page }) => {
    // 準備・実行
    const { preview, alert } = await openWithFailingPreview(page, (route) => route.abort("failed"));
    // 検証
    await expect(alert).toContainText("サーバーとの通信に失敗しました。");
    await expect(preview).toContainText("本文を編集する決まり");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await alert.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  });

  // Markdown の文書は、本文のプレビューを呼ばずにエディタの値をそのまま描く（正常系）
  test("whole_file_markdown", async ({ page }) => {
    const env = await openEditable(page, `${GUIDE_URL}?edit=file`);
    const editor = page.getByRole("textbox", { name: "guide.md" });
    await editor.fill("# 案内\n\n修正後の説明\n");
    await expect(page.getByRole("region", { name: "プレビュー" })).toContainText("修正後の説明");
    expect(env.previews).toEqual([]);
  });

  // プレビューも本文と同じく、mdmark が box-sizing を指定する要素は mdmark の値、指定しない要素はブラウザの既定の値で描く（正常系）
  test("whole_file_preview_box_sizing", async ({ page }) => {
    // 準備
    const markdown = [
      "# 案内",
      "",
      "## 概要",
      "",
      "段落",
      "",
      "- 項目 1",
      "",
      "```bash",
      "dev-docs serve",
      "```",
      "",
      '<!-- map: {"title": "フロー"} -->',
      "",
      "```mermaid",
      "sequenceDiagram",
      "  participant A as 画面",
      "  participant B as サーバー",
      "  A->>B: 要求",
      "```",
      "",
      "<!-- /map -->",
      "",
    ].join("\n");
    await openEditable(page, `${GUIDE_URL}?edit=file`);
    // 実行
    await page.getByRole("textbox", { name: "guide.md" }).fill(markdown);
    const preview = page.getByRole("region", { name: "プレビュー" });
    await expect(preview.locator(".mdmark-diagram-node")).toHaveCount(2);
    // 検証
    for (const selector of [".mdmark-diagram-node", ".mdmark-code-copy"]) {
      await expect(preview.locator(selector).first()).toHaveCSS("box-sizing", "border-box");
    }
    for (const selector of ["p", "ul:not([class]) > li"]) {
      await expect(preview.locator(selector).first()).toHaveCSS("box-sizing", "content-box");
    }
    await expect(preview.locator("h2").first()).toHaveCSS("box-sizing", "content-box", { pseudo: "before" });
  });
});

test.describe("レビュー中のパネル（文書の画面）", () => {
  // トップバーのレビュー中のボタンでこの画面のレビュー中のパネルを開閉し、本文の変更の行で文書を編集の表示で開く（正常系）
  test("pending_panel_on_doc_view", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await editInline(page, "説明", "修正後の説明");
    await page.getByRole("button", { name: "編集を終了" }).click();
    await pendingButton(page, 1).click();
    const panel = page.getByRole("dialog", { name: "レビュー中" }).or(page.getByRole("complementary", { name: "レビュー中" }));
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${RULE_URL}\\?panel=edits$`));
    await panel.getByRole("button", { name: "説明（docs/rule/rule-sample.yaml） の行へ移動" }).click();
    await expect(page).toHaveURL(/edit=fields/);
    await expect(panel).toBeVisible();
  });

  // 狭い幅では、編集中の変更の件数を「その他の操作」のボタンの読み上げ名とメニューの項目に出す（正常系）
  test("pending_count_in_overflow_menu", async ({ page }) => {
    // 準備
    await page.setViewportSize({ width: 390, height: 844 });
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await expect(page.getByRole("button", { name: "その他の操作", exact: true })).toBeVisible();
    // 実行
    await editInline(page, "説明", "修正後の説明");
    // 検証
    const button = page.getByRole("button", { name: "その他の操作。レビュー中 1 件", exact: true });
    await button.click();
    await page.getByRole("menuitem", { name: "レビュー中 1 件", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "レビュー中" })).toContainText("説明");
  });

  /** 本文を修正し、レビュー中のパネルから説明を入力したコミットの確認を開く */
  const openFilledCommit = async (page: Page) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await editInline(page, "説明", "修正後の説明");
    await pendingButton(page, 1).click();
    await page.getByRole("button", { name: "コミット", exact: true }).click();
    const commitDialog = page.getByRole("dialog", { name: "コミットしますか?", exact: true });
    const input = commitDialog.getByRole("textbox", { name: /^コミットの説明/ });
    await expect(input).toBeFocused();
    await input.fill("説明を修正する");
    return { commitDialog, input };
  };

  for (const operation of CLOSE_OPERATIONS) {
    // 入力済みのコミットの確認を閉じようとすると破棄の確認を出し、取り消すと説明とパネルを残す（正常系）
    test(`commit_discard_cancel_on_doc_view_${operation}`, async ({ page }) => {
      // 準備
      const { commitDialog, input } = await openFilledCommit(page);
      // 実行
      await closeBy(commitDialog, operation);
      // 検証
      await expect(discardConfirm(page)).toContainText("入力したコミットの説明は保存されません。編集中の変更はそのまま残ります。");
      await closeBy(discardConfirm(page), "escape");
      await settle(page);
      await expect(discardConfirm(page)).toHaveCount(0);
      await expect(input).toHaveValue("説明を修正する");
      await expect(focusedBefore(commitDialog, operation, input)).toBeFocused();
      await expect(page.getByRole("dialog", { name: "レビュー中" })).toBeVisible();
    });
  }

  // 「破棄して閉じる」でコミットの確認も閉じ、編集中の変更を残してコミットボタンへフォーカスを戻す（正常系）
  test("commit_discard_confirm_on_doc_view", async ({ page }) => {
    // 準備
    const { commitDialog } = await openFilledCommit(page);
    await closeBy(commitDialog, "outside");
    // 実行
    await discardConfirm(page).getByRole("button", { name: "破棄して閉じる" }).click();
    // 検証
    await expect(discardConfirm(page)).toHaveCount(0);
    await expect(commitDialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "コミット", exact: true })).toBeFocused();
    await expect(pendingButton(page, 1)).toBeVisible();
  });

  // コミットした後は文書を再取得する（正常系）
  test("refetch_after_commit", async ({ page }) => {
    const env = await openEditable(page, `${RULE_URL}?edit=fields`);
    await editInline(page, "説明", "修正後の説明");
    await pendingButton(page, 1).click();
    const before = env.documents();
    await page.getByRole("button", { name: "コミット" }).click();
    const dialog = page.getByRole("dialog", { name: "コミットしますか?" });
    await dialog.getByRole("textbox", { name: "コミットの説明" }).fill("説明を修正する");
    await dialog.getByRole("button", { name: "コミット" }).click();
    await expect(page.getByText("develop にコミットしました（0a1b2c3）")).toBeVisible();
    expect(env.commits.at(-1)).toMatchObject({
      baseCommit: "1111111",
      edits: [{ kind: "body", docId: "rule-sample", docKind: "rule", expectedVersion: "a1b2c3", docPath: "docs/rule/rule-sample.yaml", values: { description: "修正後の説明" } }],
    });
    await expect.poll(env.documents).toBeGreaterThan(before);
  });
});

test.describe("本文のスクロール", () => {
  /** 画面より長く、末尾の近くにコードブロック（mdmark が絶対配置で読み上げ用の文字を描く）を持つ本文 */
  const LONG_BODY = `# 文書 1\n\n${Array.from(
    { length: 30 },
    (_, index) => `## 節 ${index + 1}\n\n${"本文の段落です。".repeat(40)}\n`,
  ).join("\n")}\n\`\`\`python\nprint(1)\n\`\`\`\n\n末尾の段落です。\n`;

  /** 文書を開いて本文を末尾までスクロールし、末尾の段落を返却する */
  const openAtEnd = async (page: Page, markdown: string) => {
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, markdown }) }),
    });
    const last = page.getByText("末尾の段落です。", { exact: true });
    await expect(last).toBeAttached();
    const scroll = page.locator("#doc-scroll");
    await expect
      .poll(() =>
        scroll.evaluate((element) => {
          element.scrollTo(0, element.scrollHeight);
          return element.scrollTop > 0 && element.scrollHeight - element.clientHeight - element.scrollTop <= 1;
        }),
      )
      .toBe(true);
    return last;
  };

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    // 画面を表示領域の高さに収め、本文を末尾までスクロールしても画面全体の縦のスクロールバーを出さない（正常系）
    test(`body_scroll_without_page_scrollbar_${viewport.width}`, async ({
      page,
    }) => {
      // 準備
      await page.setViewportSize(viewport);
      await openDoc(page, "/sample/docs/doc-1", {
        document: ({ path }) => ({
          body: documentResponse({ path, markdown: LONG_BODY }),
        }),
      });
      const scroll = page.locator("#doc-scroll");
      await expect(
        page.getByRole("heading", { level: 2, name: /^節 1 / }),
      ).toBeVisible();
      await expect(page.locator("#doc-scroll .mdmark-code-status")).toBeAttached();
      // 実行
      await scroll.evaluate((element) =>
        element.scrollTo(0, element.scrollHeight),
      );
      // 検証
      await expect
        .poll(() => scroll.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(0);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollHeight <=
            document.documentElement.clientHeight,
        ),
      ).toBe(true);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expect(
        page.getByRole("navigation", { name: "文書の種類" }),
      ).toBeInViewport();
    });

    // 本文を末尾までスクロールしても、「先頭へ戻る」ボタンを末尾の行より下に出し、行の長さによらず文字に重ねない（正常系）
    test(`back_to_top_below_last_line_${String(viewport.width)}`, async ({ page }) => {
      // 準備
      await page.setViewportSize(viewport);
      // 実行
      const last = await openAtEnd(page, LONG_BODY);
      // 検証
      const button = page.getByRole("button", { name: "先頭へ戻る" });
      await expect(button).toBeVisible();
      const line = await boxOf(last);
      expect(line.y + line.height).toBeLessThanOrEqual((await boxOf(button)).y);
    });
  }

  // 文書のマーカーで「先頭へ戻る」ボタンをオフにしても、末尾の余白を変えない（正常系）
  test("body_bottom_space_without_back_to_top", async ({ page }) => {
    // 準備
    const bottomSpace = async (last: Locator) => {
      const line = await boxOf(last);
      const area = await boxOf(page.locator("#doc-scroll"));
      return area.y + area.height - (line.y + line.height);
    };
    const body = LONG_BODY.replace("# 文書 1\n", "");
    const expected = await bottomSpace(await openAtEnd(page, body));
    await expect(page.getByRole("button", { name: "先頭へ戻る" })).toBeVisible();
    // 実行
    const last = await openAtEnd(page, `<!-- features: {"back-to-top": false} -->\n${body}`);
    // 検証
    await expect(page.locator(".mdmark-back-to-top")).toHaveCount(0);
    expect(Math.abs((await bottomSpace(last)) - expected)).toBeLessThanOrEqual(1);
  });
});

test.describe("文書の一覧の長い名前", () => {
  const LONG_GROUP = "設計書のまとまりの名前が長いときの見出し".repeat(3);
  const LONG_PAGE = "文書の名前が長いときにサイドバーの幅を超える文書".repeat(
    3,
  );
  const LONG_TABS = [
    {
      title: "規約",
      active: true,
      items: [
        {
          kind: "group" as const,
          title: LONG_GROUP,
          path: null,
          change: null,
          items: [
            {
              kind: "page" as const,
              title: LONG_PAGE,
              path: "docs/doc-1",
              items: [],
              change: null,
            },
          ],
        },
      ],
    },
  ];

  // page の名前と group の見出しを 1 行で出し、収まらない末尾を省略して title に全文を持たせる（正常系）
  test("sidebar_long_names_truncated", async ({ page }) => {
    // 準備・実行
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({
        body: documentResponse({ path, tabs: LONG_TABS }),
      }),
    });
    const sidebar = page.getByRole("navigation", { name: "文書の一覧" });
    const groupName = sidebar.getByTitle(LONG_GROUP);
    const pageName = sidebar.getByTitle(LONG_PAGE);
    // 検証
    for (const name of [groupName, pageName]) {
      await expect(name).toBeVisible();
      const style = await name.evaluate((element) => {
        const computed = getComputedStyle(element);
        return {
          whiteSpace: computed.whiteSpace,
          textOverflow: computed.textOverflow,
          clipped: element.scrollWidth > element.clientWidth,
        };
      });
      expect(style).toEqual({
        whiteSpace: "nowrap",
        textOverflow: "ellipsis",
        clipped: true,
      });
    }
    const nav = await boxOf(sidebar);
    expect(
      (await boxOf(pageName)).x + (await boxOf(pageName)).width,
    ).toBeLessThanOrEqual(nav.x + nav.width + 1);
  });
});

test.describe("差分の案内の文字色", () => {
  // 「比較元」「比較先」のラベルが案内の背景とのコントラスト 4.5:1 以上になる（正常系）
  test("diff_banner_label_contrast", async ({ page }) => {
    // 準備・実行
    await openDoc(page, "/sample/docs/doc-1?base=7c0aa11", {
      document: withDiff,
    });
    const banner = page.getByRole("region", { name: "差分" });
    await expect(banner).toBeVisible();
    // 検証
    const result = await new AxeBuilder({ page })
      .include('[aria-label="差分"]')
      .withRules(["color-contrast"])
      .analyze();
    expect(result.violations).toEqual([]);
  });
});

test.describe("コメントのパネルの URL", () => {
  // コメントのパネルの開閉を URL の `panel` に保ち、再読み込みしても開いたまま始める（正常系）
  test("comment_panel_in_url", async ({ page }) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page);

    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();

    await expect(page).toHaveURL(/[?&]panel=comments/);
    await page.reload();
    await expect(panel(page)).toBeVisible();
  });
});

test.describe("コメントの削除の取り消し", () => {
  // 削除した後の通知の「元に戻す」で、削除する前の位置にコメントを戻す（正常系）
  test("delete_undo", async ({ page }) => {
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    const items = panel(page).getByRole("listitem");
    const first = (await items.first().textContent()) ?? "";

    await panel(page).getByRole("button", { name: "削除" }).first().click();
    await expect(page.getByText("コメントを削除しました。")).toBeVisible();
    await page.getByRole("button", { name: "元に戻す" }).click();

    await expect(items).toHaveCount(2);
    await expect(items.first()).toHaveText(first);
  });
});

test.describe("本文のスクロール位置", () => {
  // 別の文書へ移ってから戻ると、本文の領域のスクロール位置を戻す（正常系）
  test("body_scroll_restored_on_back", async ({ page }) => {
    const long = `# 文書 1\n\n## 概要\n\n${"段落の本文。\n\n".repeat(200)}`;
    await openRendered(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, tabs: TABS_WITH_DOCS, markdown: long }) }),
    });
    const body = page.locator('[data-scroll-restoration-id="doc-body"]');
    // ルーターはスクロールのイベントを受けた領域の位置だけを保存するので、イベントが届くまで待つ
    await body.evaluate(
      (element) =>
        new Promise<void>((resolve) => {
          element.addEventListener("scroll", () => { resolve(); }, { once: true });
          element.scrollTo({ top: 600 });
        }),
    );

    await page.getByRole("link", { name: "文書 2" }).first().click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-2$/);
    await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBe(0);
    await page.goBack();

    await expect(page).toHaveURL(/\/sample\/docs\/doc-1$/);
    await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBe(600);
  });

  /** 項目へのリンクで開いた文書を、項目の見出しより上の 200px までスクロールする */
  const openItemAndScrollUp = async (page: Page) => {
    await openRendered(page, "/sample/docs/doc-1", withItemHeadings);
    await page.getByRole("link", { name: "別の文書の項目", exact: true }).click();
    await expect.poll(() => hashOf(page)).toBe("詳細の手順-1");
    await expect(headingOf(page, "詳細の手順-1")).toBeInViewport();
    // ルーターはスクロールのイベントを受けた領域の位置だけを保存するので、イベントが届くまで待つ
    await bodyArea(page).evaluate(
      (element) =>
        new Promise<void>((resolve) => {
          element.addEventListener("scroll", () => { resolve(); }, { once: true });
          element.scrollTo({ top: 200 });
        }),
    );
    await expect(headingOf(page, "詳細の手順-1")).not.toBeInViewport();
  };

  // 項目へのリンクで開いた文書に戻ると、URL が指す見出しより上にある、離れる前の位置に戻す（正常系）
  test("body_scroll_restored_on_back_when_item_link", async ({ page }) => {
    // 準備
    await openItemAndScrollUp(page);
    await page
      .getByRole("navigation", { name: "文書の一覧" })
      .getByRole("link", { name: "文書 1", exact: true })
      .click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1$/);
    await expect(page.getByRole("heading", { level: 2, name: "概要" })).toBeInViewport();
    // 実行
    await page.goBack();
    // 検証
    await expect(headingOf(page, "準備")).toBeAttached();
    await expect.poll(() => bodyTop(page)).toBe(200);
    await expect(headingOf(page, "詳細の手順-1")).not.toBeInViewport();
    expect(hashOf(page)).toBe("詳細の手順-1");
  });

  // 項目へのリンクで開いた文書へ進んだときも、URL が指す見出しより、離れる前の位置を優先する（正常系）
  test("body_scroll_restored_on_forward_when_item_link", async ({ page }) => {
    // 準備
    await openItemAndScrollUp(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1$/);
    await expect(page.getByRole("link", { name: "別の文書の項目", exact: true })).toBeAttached();
    // 実行
    await page.goForward();
    // 検証
    await expect(headingOf(page, "準備")).toBeAttached();
    await expect.poll(() => bodyTop(page)).toBe(200);
    await expect(headingOf(page, "詳細の手順-1")).not.toBeInViewport();
    expect(hashOf(page)).toBe("詳細の手順-1");
  });

  // 項目へのリンクで開いた文書を再読み込みしても、URL が指す見出しより、読み込む前の位置を優先する（正常系）
  test("body_scroll_restored_on_reload_when_item_link", async ({ page }) => {
    // 準備
    await openItemAndScrollUp(page);
    // 実行
    await page.reload();
    // 検証
    await expect(headingOf(page, "準備")).toBeAttached();
    await expect.poll(() => bodyTop(page)).toBe(200);
    await expect(headingOf(page, "詳細の手順-1")).not.toBeInViewport();
    expect(hashOf(page)).toBe("詳細の手順-1");
  });
});

/** 文書 1 の本文の編集中の変更 1 件を、画面を開く前に入れる */
const seedPendingEdit = async (page: Page) => {
  const edit = {
    key: "body:docs/doc-1:@file",
    kind: "body",
    op: "update",
    docId: "docs/doc-1",
    docKind: "rule",
    expectedVersion: "v1",
    docPath: "docs/doc-1.yaml",
    values: { "@file": "title: 修正後\n" },
    before: { "@file": "title: 文書 1\n" },
    label: "ファイル全体（docs/doc-1.yaml）",
  };
  await page.addInitScript((stored) => {
    sessionStorage.setItem("dev-docs:v2:shared:pending-edits", stored);
  }, JSON.stringify({ state: { bySource: { sample: [edit] }, baseCommitBySource: { sample: "8b1d4e0" } }, version: 2 }));
};

test.describe("離脱の警告", () => {
  // 開いている配信元に編集中の変更があるときは、タブを閉じる前にブラウザの確認を出す（正常系）
  test("leave_guard_on_unload", async ({ page }) => {
    await seedPendingEdit(page);
    await openDoc(page);
    await page.getByRole("main").getByRole("heading", { level: 1 }).click();
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.type());
      void dialog.dismiss();
    });

    await page.close({ runBeforeUnload: true });

    await expect.poll(() => dialogs).toContain("beforeunload");
  });
});

/** 300 文字の値（画面設計の `overflow.unbounded` の要素に入れる長い値） */
const LONG_300 = "長".repeat(300);

/** 画面全体が横にはみ出していないか */
const noPageOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.describe("文書のタイトル（狭い幅と長い値）", () => {
  // 長いタイトル（300 文字）は折り返して全文を出し、画面を横にはみ出さない（正常系）
  test("doc_title_when_long", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDoc(page, UNLISTED_URL, unlisted({ name: LONG_300 }));
    const title = page.getByRole("main").getByRole("heading", { level: 1 });
    await expect(title).toHaveText(LONG_300);
    const box = await boxOf(title);
    expect(box.height).toBeGreaterThan(100);
    expect(box.x + box.width).toBeLessThanOrEqual(viewportOf(page).width);
    expect(await noPageOverflow(page)).toBe(true);
  });

  /** 390px で、編集していない文書の見出しの行のタイトルと `編集` のボタンが同じ行にあり、ボタンを縮めず 1 行で出すことを確かめる */
  const expectTitleRowOneLine = async (page: Page) => {
    const title = await boxOf(page.getByRole("main").getByRole("heading", { level: 1 }));
    const button = page.getByRole("button", { name: "編集", exact: true });
    const box = await boxOf(button);
    expect(box.y).toBeLessThan(title.y + title.height);
    expect(box.x).toBeGreaterThan(title.x);
    expect(box.x + box.width).toBeLessThanOrEqual(viewportOf(page).width);
    // ボタンの文字が折り返さず 1 行で、ボタンの中に収まる
    // アイコン（SVG）の矩形は数えず、文字のノードの行のみを数える
    const lines = await button.evaluate((el) => {
      const tops = new Set<number>();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) if (rect.width > 0) tops.add(Math.round(rect.top));
      }
      return tops.size;
    });
    expect(lines).toBe(1);
    expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await noPageOverflow(page)).toBe(true);
  };

  // 390px の編集していない状態は、タイトルと `編集` のボタンを同じ行に並べ、ボタンを縮めず 1 行で出す（正常系）
  test("doc_title_row_when_narrow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openEditable(page, RULE_URL);
    await expectTitleRowOneLine(page);
  });

  // 長いタイトル（300 文字）でも `編集` のボタンを縮めずタイトルと同じ行に残す（正常系）
  test("doc_title_row_when_narrow_and_long", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDoc(page, UNLISTED_URL, unlisted({ name: LONG_300, edit: ruleEdit() }));
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText(LONG_300);
    await expectTitleRowOneLine(page);
  });

  for (const mode of ["fields", "file"] as const) {
    // 見出しの幅が 36rem 未満の編集中は、タイトルの行の下に操作の行を分け、操作を 1 行に並べる（正常系）
    test(`doc_title_row_when_narrow_editing_${mode}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openEditable(page, `${RULE_URL}?edit=${mode}`);
      const title = await boxOf(page.getByRole("main").getByRole("heading", { level: 1 }));
      const toggle = await boxOf(page.getByRole("radiogroup", { name: "編集の方式" }));
      const finish = await boxOf(page.getByRole("button", { name: "編集を終了" }));
      expect(toggle.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
      expect(Math.abs(toggle.y + toggle.height / 2 - (finish.y + finish.height / 2))).toBeLessThanOrEqual(2);
      expect(finish.x + finish.width).toBeLessThanOrEqual(viewportOf(page).width);
      expect(await noPageOverflow(page)).toBe(true);
    });
  }

  // 広い幅の編集中は、タイトルと操作を同じ行に並べる（正常系）
  test("doc_title_row_when_wide_editing", async ({ page }) => {
    await openEditable(page, `${RULE_URL}?edit=fields`);
    const title = await boxOf(page.getByRole("main").getByRole("heading", { level: 1 }));
    const finish = await boxOf(page.getByRole("button", { name: "編集を終了" }));
    expect(finish.y).toBeLessThan(title.y + title.height);
    expect(finish.x).toBeGreaterThan(title.x);
  });
});

test.describe("差分の案内（狭い幅と長い値）", () => {
  const banner = (page: Page) => page.getByRole("region", { name: "差分" });
  /** 要素の縦の中心 */
  const middle = async (locator: Locator) => {
    const box = await boxOf(locator);
    return box.y + box.height / 2;
  };

  // 390px では `比較元`・`比較先` のラベルを出さず、2 つの選択欄と解除のボタンを 1 行に収める（正常系）
  test("diff_banner_single_row_when_narrow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDoc(page, "/sample/docs/doc-1?base=7c0aa11", { document: withDiff });
    const region = banner(page);
    await expect(region.getByText("比較元", { exact: true })).toBeHidden();
    await expect(region.getByText("比較先", { exact: true })).toBeHidden();
    const base = await middle(region.getByRole("combobox", { name: "比較元" }));
    const head = await middle(region.getByRole("combobox", { name: "比較先" }));
    const clear = await middle(region.getByRole("button", { name: "差分の強調を解除" }));
    expect(Math.abs(base - head)).toBeLessThanOrEqual(2);
    expect(Math.abs(base - clear)).toBeLessThanOrEqual(2);
    expect(await region.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await noPageOverflow(page)).toBe(true);
  });

  // 広い幅ではラベルと文字の解除ボタンを出す（正常系）
  test("diff_banner_labels_when_wide", async ({ page }) => {
    await openDoc(page, "/sample/docs/doc-1?base=7c0aa11", { document: withDiff });
    const region = banner(page);
    await expect(region.getByText("比較元", { exact: true })).toBeVisible();
    await expect(region.getByText("比較先", { exact: true })).toBeVisible();
    await expect(region.getByRole("button", { name: "差分の強調を解除" })).toHaveText("差分の強調を解除");
  });

  // 狭い案内の解除はアイコンのみのボタンで、ホバーでツールチップを出し、押すと差分を解除する（正常系）
  test("diff_clear_icon_only_when_narrow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDoc(page, "/sample/docs/doc-1?base=7c0aa11", { document: withDiff });
    const clear = banner(page).getByRole("button", { name: "差分の強調を解除" });
    await expect(clear).toHaveText("");
    await clear.hover();
    await expect(page.getByRole("tooltip")).toHaveText("差分の強調を解除");
    await page.mouse.move(0, 0);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await clear.focus();
    await expect(page.getByRole("tooltip")).toHaveText("差分の強調を解除");
    await clear.click();
    await expect(page).toHaveURL(/\/sample\/docs\/doc-1$/);
    await expect(banner(page)).toHaveCount(0);
  });

  // 長いリビジョンの名前（300 文字）は選択欄の中で省略し、案内を 1 行に保ち、全文は開いた選択肢で確認できる（正常系）
  test("diff_select_when_long_ref", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDoc(page, `/sample/docs/doc-1?base=${LONG_300}`, { document: withDiff });
    const region = banner(page);
    const select = region.getByRole("combobox", { name: "比較元" });
    await expect(select).toHaveValue(LONG_300);
    expect(await select.evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
    expect(Math.abs((await middle(select)) - (await middle(region.getByRole("button", { name: "差分の強調を解除" }))))).toBeLessThanOrEqual(2);
    expect(await noPageOverflow(page)).toBe(true);
    await select.click();
    await expect(page.getByRole("option", { name: LONG_300 })).toHaveCount(1);
  });
});

test.describe("コメントのパネル（読み上げ名の時点）", () => {
  // パネルの要素が DOM に入った時点から、見出しを指す読み上げ名を持つ（正常系）
  test("panel_name_when_opening", async ({ page }) => {
    await page.addInitScript(() => {
      const recorded: (string | null)[] = [];
      (window as unknown as { __dialogLabels: (string | null)[] }).__dialogLabels = recorded;
      new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes) {
            if (!(node instanceof Element)) continue;
            // mdmark が本文の中に描くダイアログ（表の設定など）は除外する
            const dialog = node.matches('[role="dialog"]') ? node : node.querySelector('[role="dialog"]:not(.mdmark [role="dialog"])');
            if (dialog !== null && dialog.closest(".mdmark") === null) recorded.push(dialog.getAttribute("aria-labelledby"));
          }
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await seed(page, TWO_COMMENTS);
    await openDoc(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await expect(panel(page)).toBeVisible();
    const first = await page.evaluate(() => (window as unknown as { __dialogLabels: (string | null)[] }).__dialogLabels[0] ?? null);
    expect(first).not.toBeNull();
    await expect(page.locator(`[id="${first as string}"]`)).toContainText("コメント");
  });
});

test.describe("印刷", () => {
  const LAST_LINK = "https://example.com/last";
  /** 1 ページに収まらず、末尾の段落に外部へのリンクを持つ本文 */
  const PRINT_BODY = `# 文書 1\n\n${Array.from(
    { length: 30 },
    (_, index) => `## 節 ${String(index + 1)}\n\n${"本文の段落です。".repeat(40)}\n`,
  ).join("\n")}\n[末尾のリンク](${LAST_LINK})\n`;
  const LONG_DOC: Overrides = {
    document: ({ path }) => ({ body: documentResponse({ path, markdown: PRINT_BODY }) }),
  };
  const toPrint = (page: Page) => page.emulateMedia({ media: "print" });
  const lastLink = (page: Page) => page.getByRole("link", { name: "末尾のリンク" });
  const schemeOf = (page: Page) => page.locator("html").getAttribute("data-mantine-color-scheme");

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    // 1 ページに収まらない本文を、骨格で切り取らずに末尾まで複数のページへ出力し、空白のページを出さない（正常系）
    test(`print_body_to_end_${String(viewport.width)}`, async ({ page }) => {
      // 準備
      await page.setViewportSize(viewport);
      await openDoc(page, "/sample/docs/doc-1", LONG_DOC);
      await expect(lastLink(page)).toBeAttached();
      // 実行
      const pdf = await page.pdf({ format: "A4" });
      await toPrint(page);
      // 検証
      const clipped = await page.locator("#doc-scroll").evaluate((scroll) => {
        const columns = scroll.parentElement;
        return [scroll, columns, columns?.parentElement].map(
          (element) => (element?.scrollHeight ?? Infinity) - (element?.clientHeight ?? 0),
        );
      });
      expect(Math.max(...clipped)).toBeLessThanOrEqual(1);
      expect(pdfPageContents(pdf).length).toBeGreaterThan(1);
      expect(pdfLinks(pdf)).toContain(LAST_LINK);
      expect(blankPdfPages(pdf)).toEqual([]);
    });
  }

  // パンくず・文書のタイトル・文書の情報・本文のみを出力し、トップバー・種類のタブ・サイドバー・編集のボタンを出力しない（正常系）
  test("print_parts", async ({ page }) => {
    // 準備
    await openEditable(page, RULE_URL);
    const main = page.getByRole("main");
    const printed = [
      page.getByRole("navigation", { name: "パンくず" }),
      main.getByRole("heading", { level: 1 }),
      main.locator("header code"),
      main.locator("header time"),
      main.getByText("本文を編集する決まり"),
    ];
    const omitted = [
      page.getByRole("banner"),
      page.getByRole("navigation", { name: "文書の種類" }),
      page.getByRole("navigation", { name: "文書の一覧" }),
      page.getByRole("separator", { name: "サイドバーの幅" }),
      page.getByRole("button", { name: "サイドバーを閉じる" }),
      page.getByRole("button", { name: "編集", exact: true }),
    ];
    for (const part of [...printed, ...omitted]) await expect(part).toBeVisible();
    // 実行
    await toPrint(page);
    // 検証
    for (const part of printed) await expect(part).toBeVisible();
    for (const part of omitted) await expect(part).toBeHidden();
  });

  // サイドバーを閉じているとき、サイドバーを開くボタンを出力しない（正常系）
  test("print_when_sidebar_closed", async ({ page }) => {
    // 準備
    await openRendered(page);
    await page.getByRole("button", { name: "サイドバーを閉じる" }).click();
    const opener = page.getByRole("button", { name: "サイドバーを開く" });
    await expect(opener).toBeVisible();
    // 実行
    await toPrint(page);
    // 検証
    await expect(opener).toBeHidden();
  });

  // 本文の文字列を選んだ際のコメントの追加を出力しない（正常系）
  test("print_when_text_selected", async ({ page }) => {
    // 準備
    await openRendered(page);
    await expect(page.locator("#mdmark-comment-hint")).toBeAttached();
    await page.getByText("一覧のページングは先頭から数えます").selectText();
    const add = page.getByRole("button", { name: "コメント", exact: true });
    await expect(add).toBeVisible();
    // 実行
    await toPrint(page);
    // 検証
    await expect(add).toBeHidden();
  });

  const overlays: { name: string; width?: number; dialog: string | RegExp; open: (page: Page) => Promise<unknown> }[] = [
    { name: "comments", dialog: /^コメント/, open: (page) => page.getByRole("button", { name: /^コメント/ }).click() },
    { name: "pending", dialog: "レビュー中", open: (page) => pendingButton(page, 0).click() },
    { name: "search", dialog: "文書を検索", open: (page) => page.keyboard.press("Control+k") },
    { name: "shortcuts", dialog: "キーボードのショートカット", open: (page) => page.keyboard.press("Shift+/") },
    {
      name: "drawer",
      width: 390,
      dialog: "文書の一覧",
      open: (page) => page.getByRole("button", { name: "文書の一覧を開く" }).click(),
    },
    {
      name: "markdown_field",
      dialog: "overview の 本文 の編集",
      open: (page) => page.getByRole("button", { name: "overview の 本文 を編集" }).click(),
    },
  ];
  for (const { name, width = 1280, dialog, open } of overlays) {
    // 開いているパネル・ドロワー・ダイアログを出力せず、本文を出力する（正常系）
    test(`print_without_overlay_${name}`, async ({ page }) => {
      // 準備
      await page.setViewportSize({ width, height: 844 });
      await openEditable(page, `${RULE_URL}?edit=fields`);
      await open(page);
      const overlay = page.getByRole("dialog", { name: dialog });
      await expect(overlay).toBeVisible();
      // 実行
      await toPrint(page);
      // 検証
      await expect(overlay).toBeHidden();
      await expect(page.locator('[data-edit-path="description"]')).toBeVisible();
    });
  }

  // 通知を出力しない（正常系）
  test("print_without_toast", async ({ page }) => {
    // 準備
    await seed(page, TWO_COMMENTS);
    await openRendered(page);
    await page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
    await copyButton(page).click();
    const toast = page.getByText("選択 2 件をクリップボードにコピーしました。");
    await expect(toast).toBeVisible();
    // 実行
    await toPrint(page);
    // 検証
    await expect(toast).toBeAttached();
    await expect(toast).toBeHidden();
  });

  // 変換の失敗は、原因の一覧を出力し、「再読み込み」を出力しない（正常系）
  test("print_conversion_error", async ({ page }) => {
    // 準備
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({
        body: documentResponse({
          path,
          markdown: null,
          tableKeys: [],
          conversionError: { reason: "exit", kind: "custom", script: "s.py", detail: "失敗" },
        }),
      }),
    });
    const reload = page.getByRole("button", { name: "再読み込み" });
    await expect(reload).toBeVisible();
    // 実行
    await toPrint(page);
    // 検証
    await expect(page.getByRole("alert").locator("dd")).toHaveText(["custom", "s.py", "失敗"]);
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(reload).toBeHidden();
  });

  // 本文の表示の失敗は、見出し・説明・原因を出力し、「再読み込み」を出力しない（正常系）
  test("print_load_failed", async ({ page }) => {
    // 準備
    await failMdmarkFile(page, "css");
    await openDoc(page);
    const alert = page.getByRole("alert");
    await expectLoadFailedAlert(alert, "本文を表示できませんでした", "css");
    // 実行
    await toPrint(page);
    // 検証
    await expectLoadFailedPrinted(alert, "本文を表示できませんでした");
  });

  // 文書が無いことの表示を出力する（正常系）
  test("print_empty_tab", async ({ page }) => {
    // 準備
    await openDoc(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, tabs: TABS_WITH_DOCS }) }),
    });
    await page.getByRole("button", { name: "空" }).click();
    const message = page.getByRole("heading", { level: 2, name: "空の文書はありません" });
    await expect(message).toBeVisible();
    // 実行
    await toPrint(page);
    // 検証
    await expect(message).toBeVisible();
  });

  // 差分の案内は、比較元と比較先を出力し、差分の強調を解除を出力しない（正常系）
  test("print_diff_banner", async ({ page }) => {
    // 準備
    await openDoc(page, "/sample/docs/doc-1?base=7c0aa11", { document: withDiff });
    const banner = page.getByRole("region", { name: "差分" });
    const clear = banner.getByRole("button", { name: "差分の強調を解除" });
    await expect(clear).toBeVisible();
    // 実行
    await toPrint(page);
    // 検証
    await expect(banner.getByRole("combobox", { name: "比較元" })).toBeVisible();
    await expect(banner.getByRole("combobox", { name: "比較元" })).toHaveValue(/7c0aa11/);
    await expect(banner.getByRole("combobox", { name: "比較先" })).toBeVisible();
    await expect(banner.getByRole("combobox", { name: "比較先" })).toHaveValue(/develop/);
    await expect(clear).toBeHidden();
  });

  // 表示した場所で修正している間は、変更した値・変更ありのバッジ・入力欄を出力し、操作のボタンを出力しない（正常系）
  test("print_edit_fields", async ({ page }) => {
    // 準備
    await openEditable(page, `${RULE_URL}?edit=fields`);
    await editInline(page, "説明", "修正後の説明");
    await page.getByRole("button", { name: "単語の対応表 を編集" }).click();
    // その場の入力欄はフォーカスが離れると閉じるため、最後に開く
    await page.getByRole("button", { name: "名前 を編集" }).click();
    const block = page.locator('[data-edit-path="description"]');
    const input = page.getByRole("textbox", { name: "名前", exact: true });
    const cell = page.getByRole("textbox", { name: "単語の対応表 の 1 行目の replacement" });
    const buttons = [
      page.getByRole("button", { name: "説明 を編集" }),
      page.getByRole("button", { name: "単語の対応表 の編集を終了" }),
      page.getByRole("button", { name: "名前 の編集を終了" }),
      page.getByRole("button", { name: "編集を終了", exact: true }),
      page.getByRole("radiogroup", { name: "編集の方式" }),
    ];
    for (const button of buttons) await expect(button).toBeVisible();
    // 実行
    await toPrint(page);
    // 検証
    await expect(block.getByText("修正後の説明")).toBeVisible();
    await expect(block.getByText("変更あり")).toBeVisible();
    await expect(cell).toBeVisible();
    await expect(cell).toHaveValue("修正");
    await expect(input).toBeVisible();
    await expect(input).toHaveValue("文書の編集");
    for (const button of buttons) await expect(button).toBeHidden();
  });

  // ファイル全体を編集している間は、プレビューを本文の領域の幅で出力し、エディタを出力しない。標準の変換の注意は出力する（正常系）
  test("print_edit_file", async ({ page }) => {
    // 準備
    await openEditable(page, `${RULE_URL}?edit=file`, {
      preview: () => ({ markdown: "標準の変換", conversionError: null, fallback: true }),
    });
    const editor = page.getByRole("textbox", { name: "docs/rule/rule-sample.yaml" });
    await editor.fill(`${RULE_SOURCE}# 追記\n`);
    const preview = page.getByRole("region", { name: "プレビュー" });
    const note = preview.getByText("この種類のプレビューは、配信元の変換を使用できないため標準の変換で表示しています。");
    await expect(note).toBeVisible();
    // 実行
    await toPrint(page);
    // 検証
    await expect(note).toBeVisible();
    await expect(editor).toBeHidden();
    await expect(page.getByRole("button", { name: "元に戻す" })).toBeHidden();
    expect((await boxOf(preview)).width).toBeCloseTo((await boxOf(page.getByRole("main"))).width, 0);
  });

  // 解析できない書き換えの表示を出力する（正常系）
  test("print_edit_file_when_invalid", async ({ page }) => {
    // 準備
    await openEditable(page, `${RULE_URL}?edit=file`, {
      preview: () => ({ markdown: null, conversionError: { line: 3, column: 1, detail: "タブは使用できません" }, fallback: false }),
    });
    await page.getByRole("textbox", { name: "docs/rule/rule-sample.yaml" }).fill(`${RULE_SOURCE}\t`);
    const alert = page.getByRole("alert").filter({ hasText: "YAML として解析できません" });
    await expect(alert).toBeVisible();
    // 実行
    await toPrint(page);
    // 検証
    await expect(alert).toBeVisible();
  });

  // 画面の左右の余白と、本文の後ろの余白を付けない（正常系）
  test("print_without_margin", async ({ page }) => {
    // 準備
    await openRendered(page);
    // 実行
    await toPrint(page);
    // 検証
    const main = await boxOf(page.getByRole("main"));
    expect(main.x).toBe(0);
    expect(main.width).toBe(viewportOf(page).width);
    await expect(page.getByRole("main")).toHaveCSS("padding-bottom", "0px");
    await expect(page.locator("#doc-scroll .mdmark")).toHaveCSS("padding-bottom", "0px");
  });

  // ダークの画面でも印刷の間はライトの配色にし、印刷の後は元の明暗に戻して、保存した設定を変えない（正常系）
  test("print_color_scheme", async ({ page }) => {
    // 準備
    await page.emulateMedia({ colorScheme: "dark" });
    await openRendered(page);
    const text = page.getByText("文書 1 の本文です。", { exact: false });
    const colorOf = () => text.evaluate((element) => getComputedStyle(element).color);
    const stored = () => page.evaluate(() => JSON.stringify(localStorage));
    const dark = await colorOf();
    const settings = await stored();
    expect(await schemeOf(page)).toBe("dark");
    await text.evaluate((element) => {
      window.addEventListener("beforeprint", () => {
        document.body.dataset["printColor"] = getComputedStyle(element).color;
      });
    });
    // 実行
    await page.pdf({ format: "A4" });
    // 検証
    expect(dark).not.toBe("rgb(0, 0, 0)");
    await expect(page.locator("body")).toHaveAttribute("data-print-color", "rgb(0, 0, 0)");
    expect(await schemeOf(page)).toBe("dark");
    expect(await colorOf()).toBe(dark);
    expect(await stored()).toBe(settings);
  });

  // ダークの画面で mermaid が描く図の印刷用の図を、ライトの画面の図と同じ配色にする（正常系）
  test("print_mermaid_color_scheme", async ({ page }) => {
    // 準備
    const markdown = ["# 文書 1", "", "## 概要", "", "```mermaid", "pie title 割合", '  "A" : 60', '  "B" : 40', "```", ""].join("\n");
    const document: Handler = ({ path }) => ({ body: documentResponse({ path, markdown }) });
    const colorsOf = async (selector: string) => {
      const svg = page.locator(selector);
      await expect(svg).toBeAttached();
      return svg.evaluate((element) => [...new Set(element.outerHTML.match(/#[0-9a-f]{6}\b/gi) ?? [])].sort());
    };
    await page.emulateMedia({ colorScheme: "dark" });
    await openRendered(page, "/sample/docs/doc-1", { document });
    // 実行
    const screen = await colorsOf(".mdmark-mermaid > svg");
    const printed = await colorsOf(".mdmark-mermaid-print > svg");
    await page.emulateMedia({ colorScheme: "light" });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", "light");
    const light = await colorsOf(".mdmark-mermaid > svg");
    // 検証
    expect(light.length).toBeGreaterThan(0);
    expect(printed).toEqual(light);
    expect(screen).not.toEqual(light);
  });
});

test.describe("CSS の応答が遅れた場合の列幅", () => {
  // 本文の表の列幅が、CSS の応答が JS より遅れても、遅れが無い場合と同じになる（正常系）
  test("body_table_widths_when_stylesheet_delayed", async ({ page }) => {
    // 準備
    await openRendered(page);
    const table = page.getByRole("table").filter({ hasText: "名称 1" });
    const expected = await columnWidths(table);
    const stylesheet = await holdStylesheet(page);
    // 実行
    await page.reload({ waitUntil: "commit" });
    await stylesheet.release();
    // 検証
    await expect(table).toBeVisible();
    expect(await columnWidths(table)).toEqual(expected);
  });

  // 表の項目の入力の表の列幅が、CSS の応答が JS より遅れても、遅れが無い場合と同じになる（正常系）
  test("field_table_widths_when_stylesheet_delayed", async ({ page }) => {
    // 準備
    await openEditable(page, `${RULE_URL}?edit=fields`);
    const edit = page.getByRole("button", { name: "単語の対応表 を編集" });
    const table = page.getByLabel("単語の対応表", { exact: true });
    await expect(page.getByRole("columnheader", { name: /replacement/ })).toBeVisible();
    await edit.click();
    const expected = await columnWidths(table);
    const stylesheet = await holdStylesheet(page);
    // 実行（CSS を待つ間に、表を配置する）
    await page.reload({ waitUntil: "commit" });
    await edit.click();
    await stylesheet.release();
    // 検証
    await expect(page.getByRole("textbox", { name: "単語の対応表 の 1 行目の replacement" })).toBeVisible();
    expect(await columnWidths(table)).toEqual(expected);
  });
});

test.describe("本文の表示の失敗", () => {
  const BODY_FAILED = "本文を表示できませんでした";
  const PREVIEW_FAILED = "プレビューを表示できませんでした";
  const COMMENTS_FAILED = "コメントの一覧を表示できませんでした";
  const overview = (page: Page) => page.getByRole("heading", { level: 2, name: "概要" });
  const toggleComments = (page: Page) => page.getByRole("button", { name: /^コメント \d+ 件$/ }).click();
  const alertOf = (page: Page) => page.getByRole("main").getByRole("alert");
  const previewOf = (page: Page) => page.getByRole("region", { name: "プレビュー" });

  for (const file of ["css", "js"] as const) {
    // 本文の代わりに警告を出し、「再読み込み」で画面を再読み込みして本文を描く（異常系）
    test(`load_failed_${file}`, async ({ page }) => {
      // 準備
      const mdmark = await failMdmarkFile(page, file);
      // 実行
      await openDoc(page);
      // 検証
      await expectLoadFailedAlert(alertOf(page), BODY_FAILED, file);
      await expect(overview(page)).toHaveCount(0);
      // 実行（再読み込み）
      mdmark.recover();
      await alertOf(page).getByRole("button", { name: "再読み込み" }).click();
      // 検証（再読み込み）
      await expect(overview(page)).toBeVisible();
      await expect(alertOf(page)).toHaveCount(0);
    });

    // 別の文書を開くと再取得し、本文を描く（正常系）
    test(`load_failed_recovered_by_other_doc_${file}`, async ({ page }) => {
      // 準備
      const mdmark = await failMdmarkFile(page, file);
      await openDoc(page);
      await expect(alertOf(page)).toBeVisible();
      mdmark.recover();
      // 実行
      await page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: "文書 2" }).click();
      // 検証
      await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText("文書 2");
      await expect(overview(page)).toBeVisible();
      await expect(alertOf(page)).toHaveCount(0);
    });

    // 本文が再取得に成功すると、開いたままのコメントのパネルも一覧に戻す（正常系）
    test(`load_failed_comment_list_recovered_by_body_${file}`, async ({ page }) => {
      // 準備（文書の一覧のリンクはパネルを閉じるため、パネルを開いた文書を履歴に 2 つ並べる）
      await seed(page, TWO_COMMENTS);
      const mdmark = await failMdmarkFile(page, file);
      await openDoc(page, "/sample/docs/doc-1?panel=comments");
      await expect(panel(page).getByRole("note")).toContainText(COMMENTS_FAILED);
      await mdmark.untilRetryFailed(() =>
        page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: "文書 2" }).click(),
      );
      await expect(panel(page)).toHaveCount(0);
      await mdmark.untilRetryFailed(() => toggleComments(page));
      await expect(panel(page).getByRole("note")).toContainText(COMMENTS_FAILED);
      mdmark.recover();
      // 実行
      await page.goBack();
      // 検証
      await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText("文書 1");
      await expect(overview(page)).toBeVisible();
      await expect(commentCheck(page, "文書 2 の冒頭")).toBeVisible();
      await expect(panel(page).getByRole("note")).toHaveCount(0);
      await expect(alertOf(page)).toHaveCount(0);
      await expect(page).toHaveURL(/panel=comments/);
    });

    // コメントのパネルを開くと再取得し、同じ文書の本文を描く（正常系）
    test(`load_failed_recovered_by_comment_panel_${file}`, async ({ page }) => {
      // 準備
      const mdmark = await failMdmarkFile(page, file);
      await openDoc(page);
      await expect(alertOf(page)).toBeVisible();
      mdmark.recover();
      // 実行
      await toggleComments(page);
      // 検証
      await expect(panel(page)).toBeVisible();
      await expect(overview(page)).toBeVisible();
      await expect(alertOf(page)).toHaveCount(0);
    });

    // ファイル全体の編集でコメントのパネルを開くと再取得し、プレビューを描く（正常系）
    test(`load_failed_file_preview_recovered_by_comment_panel_${file}`, async ({ page }) => {
      // 準備
      const mdmark = await failMdmarkFile(page, file);
      await openEditable(page, `${RULE_URL}?edit=file`);
      await expect(alertOf(page)).toBeVisible();
      mdmark.recover();
      // 実行
      await toggleComments(page);
      // 検証
      await expect(panel(page)).toBeVisible();
      await expect(previewOf(page).getByText("本文を編集する決まり")).toBeVisible();
      await expect(alertOf(page)).toHaveCount(0);
    });
  }

  // 編集の表示に切り替えると再取得し、項目のブロックを描く（正常系）
  test("load_failed_recovered_by_edit", async ({ page }) => {
    // 準備
    const mdmark = await failMdmarkFile(page, "css");
    await openEditable(page, RULE_URL);
    await expect(alertOf(page)).toBeVisible();
    mdmark.recover();
    // 実行
    await page.getByRole("button", { name: "編集", exact: true }).click();
    // 検証
    await expect(page.locator('[data-edit-path="description"]').getByText("本文を編集する決まり")).toBeVisible();
    await expect(alertOf(page)).toHaveCount(0);
  });

  // 開いているコメントのパネルには、読み上げない案内を出し、原因と「再読み込み」を出さない（異常系）
  test("load_failed_comment_list", async ({ page }) => {
    // 準備
    await failMdmarkFile(page, "css");
    // 実行
    await openDoc(page, "/sample/docs/doc-1?panel=comments");
    // 検証
    await expectLoadFailedAlert(alertOf(page), BODY_FAILED, "css");
    const note = panel(page).getByRole("note");
    await expect(note).toContainText(COMMENTS_FAILED);
    await expect(note).toContainText("ネットワークの接続を確認してから、再読み込みしてください。");
    await expect(note).not.toContainText("原因");
    await expect(note.getByRole("button")).toHaveCount(0);
    await expect(panel(page).getByRole("alert")).toHaveCount(0);
  });

  // 本文側に読み込みの失敗を出さない文書では、コメントの一覧の代わりの表示を読み上げる（異常系）
  test("load_failed_comment_list_when_body_not_shown", async ({ page }) => {
    // 準備
    await failMdmarkFile(page, "css");
    // 実行
    await openDoc(page, "/sample/docs/doc-1?panel=comments", {
      document: ({ path }) => ({
        body: documentResponse({
          path,
          markdown: null,
          tableKeys: [],
          conversionError: { reason: "exit", kind: "custom", script: "s.py", detail: "失敗" },
        }),
      }),
    });
    // 検証
    await expect(panel(page).getByRole("alert")).toContainText(COMMENTS_FAILED);
    await expect(alertOf(page)).toHaveCount(1);
    await expect(alertOf(page)).not.toContainText(BODY_FAILED);
  });

  // 項目のブロックの並び全体の代わりに 1 件のみ出し、開いていた入力欄を閉じて、入力した値を編集中の変更に残す（異常系）
  test("load_failed_edit_fields", async ({ page }) => {
    // 準備
    await openEditable(page, RULE_URL);
    const stylesheet = await holdStylesheet(page);
    await page.goto(`${RULE_URL}?edit=fields`, { waitUntil: "commit" });
    await page.getByRole("button", { name: "説明 を編集" }).click();
    const input = page.getByRole("textbox", { name: "説明", exact: true });
    await input.fill("修正後の説明");
    // 実行
    stylesheet.fail();
    // 検証
    await expectLoadFailedAlert(alertOf(page), BODY_FAILED, "css");
    await expect(input).toHaveCount(0);
    await expect(page.locator("[data-edit-path='description']")).toHaveCount(0);
    await expect(pendingButton(page, 1)).toBeVisible();
  });

  // 開いていた Markdown の項目のパネルは、エディタを残し、プレビューのみを読み上げない案内に置き換える（異常系）
  test("load_failed_markdown_field_preview", async ({ page }) => {
    // 準備
    await openEditable(page, RULE_URL);
    const stylesheet = await holdStylesheet(page);
    await page.goto(`${RULE_URL}?edit=fields`, { waitUntil: "commit" });
    await page.getByRole("button", { name: "overview の 本文 を編集" }).click();
    const dialog = page.getByRole("dialog", { name: "overview の 本文 の編集" });
    await expect(dialog).toBeVisible();
    // 実行
    stylesheet.fail();
    // 検証
    const note = dialog.getByRole("note");
    await expect(note).toContainText(PREVIEW_FAILED);
    await expect(note).not.toContainText("原因");
    await expect(note.getByRole("button")).toHaveCount(0);
    await expect(dialog.getByRole("textbox")).toHaveValue("本文の概要");
  });

  // ファイル全体の編集は、エディタを残し、プレビューのみを警告に置き換える（異常系）
  test("load_failed_edit_file", async ({ page }) => {
    // 準備
    await failMdmarkFile(page, "css");
    // 実行
    await openEditable(page, `${RULE_URL}?edit=file`);
    // 検証
    await expectLoadFailedAlert(previewOf(page).getByRole("alert"), PREVIEW_FAILED, "css");
    await expect(page.getByRole("textbox", { name: "docs/rule/rule-sample.yaml" })).toHaveValue(RULE_SOURCE);
  });

  // スマホ幅でも、長い URL を持つ原因が横にはみ出さない（異常系）
  test("load_failed_when_narrow", async ({ page }) => {
    // 準備
    await page.setViewportSize({ width: 390, height: 844 });
    await failMdmarkFile(page, "css");
    // 実行
    await openDoc(page);
    // 検証
    await expectLoadFailedAlert(alertOf(page), BODY_FAILED, "css");
    const box = await boxOf(alertOf(page));
    expect(box.x + box.width).toBeLessThanOrEqual(viewportOf(page).width);
    expect(await alertOf(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await noPageOverflow(page)).toBe(true);
  });

  // CSS の応答が無いまま 15 秒が過ぎると警告を出し、遅れて届いた後に別の文書を開くと本文を描く（異常系）
  test("load_failed_when_no_response", async ({ page }) => {
    // 準備
    await page.clock.install();
    await mockApi(page);
    const stylesheet = await holdStylesheet(page);
    await page.goto("/sample/docs/doc-1", { waitUntil: "commit" });
    await stylesheet.requested;
    // 実行・検証（上限の前）
    await page.clock.fastForward(10_000);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await expect(alertOf(page)).toHaveCount(0);
    // 実行・検証（上限の後）
    await page.clock.fastForward(5_000);
    await expectLoadFailedAlert(alertOf(page), BODY_FAILED, "css");
    await expectLoadTimedOut(alertOf(page), "css", 15);
    // 実行・検証（遅れて届いた後）
    await stylesheet.release();
    await page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: "文書 2" }).click();
    await expect(overview(page)).toBeVisible();
    await expect(alertOf(page)).toHaveCount(0);
  });
});

test.describe("本文の表示の失敗の待つ上限", () => {
  // 端末の設定で変更した上限が過ぎると警告を出し、原因に変更後の秒数を出す（異常系）
  test("load_failed_when_timeout_configured", async ({ page }) => {
    // 準備
    await page.clock.install();
    await mockApi(page);
    await setScreenTimeouts(page, { apiSec: 120, mdmarkSec: 40 });
    const alert = page.getByRole("main").getByRole("alert");
    const stylesheet = await holdStylesheet(page);
    await page.goto("/sample/docs/doc-1", { waitUntil: "commit" });
    await stylesheet.requested;
    // 実行・検証（上限の前）
    await page.clock.fastForward(30_000);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await expect(alert).toHaveCount(0);
    // 実行・検証（上限の後）
    await page.clock.fastForward(10_000);
    await expectLoadTimedOut(alert, "css", 40);
  });
});

test.describe("コメントの入力欄の閉じ方", () => {
  const CONFIRM = "記載したコメントを捨てて閉じますか？";
  const QUOTE = "一覧のページングは先頭から数えます";
  const commentToggle = (page: Page) => page.getByRole("button", { name: /^コメント \d+ 件$/ });

  /** ブラウザの確認に OK かキャンセルで回答し、出た確認の文言を並べる */
  const answerConfirms = (page: Page, accept: boolean) => {
    const messages: string[] = [];
    page.on("dialog", (dialog) => {
      messages.push(dialog.message());
      void (accept ? dialog.accept() : dialog.dismiss());
    });
    return messages;
  };

  for (const [name, value] of [["empty", ""], ["blank", "  "]] as const) {
    // 空か空白のみの場合は、外側を押すと確認なしで閉じ、押した対象の操作を実行する（正常系）
    test(`comment_input_closes_when_${name}`, async ({ page }) => {
      // 準備
      const confirms = answerConfirms(page, false);
      await openRendered(page);
      const input = await openCommentInput(page, QUOTE);
      await input.getByRole("textbox").fill(value);
      // 実行
      await commentToggle(page).click();
      // 検証
      await expect(input).toHaveCount(0);
      await expect(page).toHaveURL(/panel=comments/);
      expect(confirms).toEqual([]);
    });
  }

  // 本文がある場合は、確認を 1 回出し、OK で閉じてから、押した対象の操作を実行する（正常系）
  test("comment_input_confirm_accepted", async ({ page }) => {
    // 準備
    const confirms = answerConfirms(page, true);
    await openRendered(page);
    const input = await openCommentInput(page, QUOTE);
    await input.getByRole("textbox").fill("確認したいこと");
    // 実行
    await commentToggle(page).click();
    // 検証
    await expect(input).toHaveCount(0);
    await expect(page).toHaveURL(/panel=comments/);
    expect(confirms).toEqual([CONFIRM]);
  });

  const outsides: { name: string; press: (page: Page) => Promise<void> }[] = [
    { name: "topbar", press: (page) => commentToggle(page).click() },
    { name: "sidebar", press: (page) => page.getByRole("button", { name: "サイドバーを閉じる" }).click() },
    {
      name: "sidebar_link",
      press: (page) => page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: "文書 2" }).click(),
    },
    { name: "body_link", press: (page) => page.getByRole("main").getByRole("link", { name: "文書 2" }).click() },
  ];
  for (const { name, press } of outsides) {
    // 確認でキャンセルすると、入力欄と本文を残し、押した対象の操作を実行しない（正常系）
    test(`comment_input_confirm_dismissed_${name}`, async ({ page }) => {
      // 準備
      const confirms = answerConfirms(page, false);
      await openRendered(page);
      const url = page.url();
      const input = await openCommentInput(page, QUOTE);
      await input.getByRole("textbox").fill("確認したいこと");
      // 実行
      await press(page);
      // 検証
      await expect.poll(() => confirms).toEqual([CONFIRM]);
      await expect(input.getByRole("textbox")).toHaveValue("確認したいこと");
      await expect(page.getByRole("button", { name: "サイドバーを閉じる" })).toBeVisible();
      expect(page.url()).toBe(url);
    });
  }

  const closers: { name: string; close: (page: Page) => Promise<void> }[] = [
    {
      name: "cancel",
      close: (page) => page.getByRole("dialog", { name: "コメント追加" }).getByRole("button", { name: "キャンセル" }).click(),
    },
    { name: "escape", close: (page) => page.keyboard.press("Escape") },
  ];
  for (const { name, close } of closers) {
    // キャンセルと Esc でも、本文がある場合は確認を 1 回出してから閉じる（正常系）
    test(`comment_input_confirm_by_${name}`, async ({ page }) => {
      // 準備
      const confirms = answerConfirms(page, true);
      await openRendered(page);
      const input = await openCommentInput(page, QUOTE);
      await input.getByRole("textbox").fill("確認したいこと");
      // 実行
      await close(page);
      // 検証
      await expect(input).toHaveCount(0);
      expect(confirms).toEqual([CONFIRM]);
    });
  }

  /** 保存したコメントのマーカーから、吹き出しの編集欄を開く */
  const openPopoverEditor = async (page: Page) => {
    await seed(page, [TWO_COMMENTS[0]]);
    await openRendered(page);
    await page.locator(".mdmark-comment-mark").first().click();
    const popover = page.locator(".mdmark-comment-popover");
    await popover.getByRole("button", { name: "編集" }).click();
    await expect(popover.getByRole("textbox")).toHaveValue(TWO_COMMENTS[0].body);
    return popover;
  };

  // 吹き出しの編集欄は、本文を書き換えていない場合、外側を押すと確認なしで閉じる（正常系）
  test("comment_editor_closes_when_unchanged", async ({ page }) => {
    // 準備
    const confirms = answerConfirms(page, false);
    const popover = await openPopoverEditor(page);
    // 実行
    await page.getByRole("button", { name: "サイドバーを閉じる" }).click();
    // 検証
    await expect(popover.getByRole("textbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "サイドバーを開く" })).toBeVisible();
    expect(confirms).toEqual([]);
  });

  const editorClosers: { name: string; close: (page: Page, popover: Locator) => Promise<void> }[] = [
    { name: "outside", close: (page) => page.getByRole("button", { name: "サイドバーを閉じる" }).click() },
    { name: "cancel", close: (_, popover) => popover.getByRole("button", { name: "キャンセル" }).click() },
    { name: "escape", close: (page) => page.keyboard.press("Escape") },
    { name: "close_button", close: (_, popover) => popover.getByRole("button", { name: "閉じる" }).click() },
  ];
  for (const { name, close } of editorClosers) {
    // 吹き出しの編集欄は、本文を書き換えた場合、確認でキャンセルすると編集欄と本文を残す（正常系）
    test(`comment_editor_confirm_dismissed_${name}`, async ({ page }) => {
      // 準備
      const confirms = answerConfirms(page, false);
      const popover = await openPopoverEditor(page);
      await popover.getByRole("textbox").fill("書き換えた内容");
      // 実行
      await close(page, popover);
      // 検証
      await expect.poll(() => confirms).toEqual([CONFIRM]);
      await expect(popover.getByRole("textbox")).toHaveValue("書き換えた内容");
      await expect(page.getByRole("button", { name: "サイドバーを閉じる" })).toBeVisible();
    });
  }

  // 吹き出しの編集欄は、本文を書き換えた場合、確認で OK すると閉じ、保存したコメントを変えない（正常系）
  test("comment_editor_confirm_accepted", async ({ page }) => {
    // 準備
    const confirms = answerConfirms(page, true);
    const popover = await openPopoverEditor(page);
    await popover.getByRole("textbox").fill("書き換えた内容");
    // 実行
    await commentToggle(page).click();
    // 検証
    await expect(popover.getByRole("textbox")).toHaveCount(0);
    await expect(panel(page).getByText(TWO_COMMENTS[0].body)).toBeVisible();
    expect(confirms).toEqual([CONFIRM]);
  });
});

test.describe("修正の破棄の確認のダイアログ", () => {
  const DRAFT = "変更した本文";
  const BODY = TWO_COMMENTS[0].body;
  const QUOTE = "一覧のページングは先頭から数えます";
  const field = (page: Page) => panel(page).getByRole("textbox", { name: "コメント" });
  const discard = (page: Page) => page.getByRole("dialog", { name: "修正した内容を破棄しますか?", exact: true });
  const toggle = (page: Page) => page.getByRole("button", { name: /^コメント \d+ 件$/ });
  const pendingToggle = (page: Page) => page.getByRole("button", { name: /^レビュー中( \d+ 件)?$/ });
  const crumbs = (page: Page) => page.getByRole("navigation", { name: "パンくず" });
  /** 引用した文字列が `QUOTE` のコメント */
  const target = (page: Page) => panel(page).getByRole("listitem").filter({ hasText: QUOTE });
  const other = (page: Page) => panel(page).getByRole("listitem").filter({ hasNotText: QUOTE });

  /** パネルを開いて `QUOTE` のコメントを修正中にし、`draft` があれば修正欄に入力する */
  const editInPanel = async (page: Page, draft: string | null = DRAFT) => {
    await toggle(page).click();
    await target(page).getByRole("button", { name: "修正" }).click();
    await expect(field(page)).toHaveValue(BODY);
    if (draft !== null) await field(page).fill(draft);
  };
  const startEdit = async (page: Page, draft: string | null = DRAFT) => {
    await seed(page, TWO_COMMENTS);
    await openRendered(page);
    await editInPanel(page, draft);
  };

  /** 破棄の確認が出ないことを、遅れて開く処理が終わるまで待って確認する */
  const expectNoDiscard = async (page: Page) => {
    await settle(page);
    await expect(discard(page)).toHaveCount(0);
  };

  /** 変更がある修正欄が除かれる操作。`origin` を押すか、`key` があればそのキーを押す。`done` は、破棄した後の操作の結果 */
  const OPERATIONS: {
    name: string;
    origin: (page: Page) => Locator;
    key?: string;
    done: (page: Page) => Promise<void>;
  }[] = [
    {
      name: "topbar_button",
      origin: (page) => toggle(page),
      done: async (page) => {
        await expect(panel(page)).toHaveCount(0);
        await expect(toggle(page)).toBeFocused();
      },
    },
    {
      name: "close_button",
      origin: (page) => panel(page).getByRole("button", { name: "閉じる" }),
      done: async (page) => {
        await expect(panel(page)).toHaveCount(0);
        await expect(toggle(page)).toBeFocused();
      },
    },
    {
      name: "panel_escape",
      origin: (page) => panel(page).getByRole("button", { name: "保存" }),
      key: "Escape",
      done: async (page) => {
        await expect(panel(page)).toHaveCount(0);
        await expect(toggle(page)).toBeFocused();
      },
    },
    {
      name: "pending_panel",
      origin: (page) => pendingToggle(page),
      done: async (page) => {
        await expect(panel(page)).toHaveCount(0);
        await expect(page.getByRole("dialog", { name: "レビュー中" })).toBeVisible();
      },
    },
    {
      name: "edit_other",
      origin: (page) => other(page).getByRole("button", { name: "修正" }),
      done: async (page) => {
        await expect(field(page)).toHaveValue(TWO_COMMENTS[1].body);
        await expect(target(page)).toContainText(BODY);
      },
    },
    {
      name: "cancel_button",
      origin: (page) => panel(page).getByRole("button", { name: "キャンセル" }),
      done: async (page) => {
        await expect(field(page)).toHaveCount(0);
        await expect(target(page)).toContainText(BODY);
      },
    },
    {
      name: "field_escape",
      origin: (page) => field(page),
      key: "Escape",
      done: async (page) => {
        await expect(field(page)).toHaveCount(0);
        await expect(target(page)).toContainText(BODY);
      },
    },
    {
      name: "delete",
      origin: (page) => target(page).getByRole("button", { name: "削除" }),
      done: async (page) => {
        await expect(panel(page).getByRole("listitem")).toHaveCount(1);
        await expect(target(page)).toHaveCount(0);
      },
    },
    {
      name: "other_doc",
      origin: (page) =>
        page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: "文書 2" }),
      done: (page) => expect(page).toHaveURL(/\/docs\/doc-2$/),
    },
    {
      name: "breadcrumb_source",
      origin: (page) => crumbs(page).getByRole("link", { name: "sample" }),
      done: (page) => expect(page).not.toHaveURL(/panel=comments/),
    },
    {
      name: "settings_screen",
      origin: (page) => page.getByRole("link", { name: "設定", exact: true }),
      done: (page) => expect(page).toHaveURL(/\/_settings$/),
    },
  ];

  const operate = async (page: Page, { origin, key }: (typeof OPERATIONS)[number]) => {
    await (key === undefined ? origin(page).click() : origin(page).press(key));
  };

  for (const operation of OPERATIONS) {
    // 変更がある修正欄が除かれる前に確認を 1 回出し、取り消すとパネルと入力を残して、操作した要素へフォーカスを戻す（正常系）
    test(`edit_discard_cancel_${operation.name}`, async ({ page }) => {
      // 準備
      await startEdit(page);
      const url = page.url();
      // 実行
      await operate(page, operation);
      // 検証
      await expect(discard(page)).toContainText("コメントの修正欄に入力した内容は保存されていません。");
      await expect(discard(page).getByRole("button", { name: "キャンセル" })).toBeFocused();
      await discard(page).getByRole("button", { name: "キャンセル" }).click();
      await expect(discard(page)).toHaveCount(0);
      await expectNoDiscard(page);
      await expect(field(page)).toHaveValue(DRAFT);
      await expect(operation.origin(page)).toBeFocused();
      expect(page.url()).toBe(url);
    });

    // 破棄すると、確認を重ねて出さずに元の操作を続ける（正常系）
    test(`edit_discard_ok_${operation.name}`, async ({ page }) => {
      // 準備
      await startEdit(page);
      // 実行
      await operate(page, operation);
      await discard(page).getByRole("button", { name: "破棄", exact: true }).click();
      // 検証
      await operation.done(page);
      await expectNoDiscard(page);
    });
  }

  for (const answer of ["キャンセル", "破棄"] as const) {
    // ブラウザの戻るでパネルが閉じる場合も確認し、取り消すと URL と入力を残し、破棄すると前の文書へ戻る（正常系）
    test(`edit_discard_on_back_${answer === "破棄" ? "ok" : "cancel"}`, async ({ page }) => {
      // 準備
      await seed(page, TWO_COMMENTS);
      await openRendered(page, "/sample/docs/doc-2");
      await page.getByRole("navigation", { name: "文書の一覧" }).getByRole("link", { name: "文書 1" }).click();
      await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toHaveText("文書 1");
      await editInPanel(page);
      const url = page.url();
      // 実行
      await page.evaluate(() => {
        history.back();
      });
      await discard(page).getByRole("button", { name: answer, exact: true }).click();
      // 検証
      await expectNoDiscard(page);
      if (answer === "破棄") {
        await expect(page).not.toHaveURL(/panel=comments/);
        await expect(field(page)).toHaveCount(0);
      } else {
        expect(page.url()).toBe(url);
        await expect(field(page)).toHaveValue(DRAFT);
      }
    });
  }

  for (const operation of DISMISS_OPERATIONS) {
    // 確認は外側のクリック・Esc・キャンセルで取り消しになり、元の修正欄へフォーカスを戻す（正常系）
    test(`edit_discard_dismiss_${operation}`, async ({ page }) => {
      // 準備
      await startEdit(page);
      await field(page).press("Escape");
      await expect(discard(page)).toBeVisible();
      // 実行
      await closeBy(discard(page), operation);
      // 検証
      await expect(discard(page)).toHaveCount(0);
      await expectNoDiscard(page);
      await expect(field(page)).toHaveValue(DRAFT);
      await expect(field(page)).toBeFocused();
    });
  }

  // 検索のダイアログから移動して取り消すと、閉じた検索の代わりに修正欄へフォーカスを移す（正常系）
  test("edit_discard_focus_from_search", async ({ page }) => {
    // 準備
    await startEdit(page);
    await page.getByRole("button", { name: /^検索/ }).click();
    await page.getByPlaceholder("文書を検索").fill("ページング");
    // 実行
    await page.getByRole("option", { name: /文書 2/ }).click();
    await discard(page).getByRole("button", { name: "キャンセル" }).click();
    // 検証
    await expectNoDiscard(page);
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue(DRAFT);
  });

  for (const [name, draft] of [["unchanged", null], ["reverted", BODY]] as const) {
    // 修正欄に変更が無いか、元の本文に戻した場合は、確認なしで閉じ、開き直しても修正欄を出さない（正常系）
    test(`edit_close_when_${name}`, async ({ page }) => {
      // 準備
      await startEdit(page, draft === null ? null : DRAFT);
      if (draft !== null) await field(page).fill(draft);
      // 実行
      await toggle(page).click();
      // 検証
      await expect(panel(page)).toHaveCount(0);
      await expectNoDiscard(page);
      await toggle(page).click();
      await expect(target(page)).toContainText(BODY);
      await expect(field(page)).toHaveCount(0);
    });
  }

  // 同じ文書の見出しへの移動は、パネルが開いたままのため確認しない（正常系）
  test("edit_keeps_on_heading_link", async ({ page }) => {
    // 準備
    await seed(page, TWO_COMMENTS);
    await openRendered(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({
        body: documentResponse({ path, markdown: "# 文書 1\n\n## 概要\n\n[関連へ移る](#関連)\n\n## 関連\n\n関連の本文です。\n" }),
      }),
    });
    await editInPanel(page);
    // 実行
    await page.getByRole("main").getByRole("link", { name: "関連へ移る" }).click();
    // 検証
    await expect(page).toHaveURL(/panel=comments.*#/);
    await expectNoDiscard(page);
    await expect(field(page)).toHaveValue(DRAFT);
  });

  // 本文の編集の表示への切り替えも、パネルが開いたままのため確認しない（正常系）
  test("edit_keeps_on_body_edit", async ({ page }) => {
    // 準備
    await seed(page, TWO_COMMENTS);
    await openEditable(page, RULE_URL);
    await editInPanel(page);
    // 実行（ボタンがパネルに隠れる幅のため、キーで押す）
    await page.getByRole("button", { name: "編集", exact: true }).press("Enter");
    // 検証
    await expect(page).toHaveURL(/edit=fields/);
    await expectNoDiscard(page);
    await expect(field(page)).toHaveValue(DRAFT);
  });

  // 文書の無い種類のタブの選択も、パネルが開いたままのため確認しない（正常系）
  test("edit_keeps_on_empty_tab", async ({ page }) => {
    // 準備
    await seed(page, TWO_COMMENTS);
    await openRendered(page, "/sample/docs/doc-1", {
      document: ({ path }) => ({ body: documentResponse({ path, tabs: TABS_WITH_DOCS }) }),
    });
    await editInPanel(page);
    // 実行
    await page.getByRole("navigation", { name: "文書の種類" }).getByRole("button", { name: "空" }).click();
    // 検証
    await expect(page.getByRole("heading", { level: 2, name: "空の文書はありません" })).toBeVisible();
    await expectNoDiscard(page);
    await expect(field(page)).toHaveValue(DRAFT);
  });

  /** 本文のマーカーから吹き出しを開く */
  const openPopover = async (page: Page) => {
    await page.locator(".mdmark-comment-mark").first().click();
    return page.locator(".mdmark-comment-popover");
  };

  for (const [name, draft, expected] of [
    ["unchanged", null, "吹き出しの本文"],
    ["changed", DRAFT, DRAFT],
  ] as const) {
    // 修正中のコメントを吹き出しで保存すると、変更が無い修正欄は新しい本文になり、変更がある修正欄は入力を残す（正常系）
    test(`edit_saved_in_popover_when_${name}`, async ({ page }) => {
      // 準備
      await startEdit(page, draft);
      const popover = await openPopover(page);
      await popover.getByRole("button", { name: "編集" }).click();
      await popover.getByRole("textbox").fill("吹き出しの本文");
      // 実行
      await popover.getByRole("button", { name: "保存" }).click();
      // 検証
      await expect(field(page)).toHaveValue(expected);
      await expectNoDiscard(page);
    });
  }

  const overflowButton = (page: Page) => page.getByRole("button", { name: "その他の操作", exact: true });
  for (const [name, item] of [
    ["pending", "レビュー中"],
    ["settings", "設定"],
  ] as const) {
    // 狭い幅のメニューの項目で確認を出し、取り消すと入力を残して、メニューが閉じたときにフォーカスを戻した「その他の操作」のボタンへフォーカスを戻す（正常系）
    test(`edit_discard_cancel_overflow_menu_${name}`, async ({ page }) => {
      // 準備
      await page.setViewportSize({ width: 390, height: 844 });
      await startEdit(page);
      const url = page.url();
      // 実行
      await overflowButton(page).click();
      await page.getByRole("menuitem", { name: item, exact: true }).click();
      // 検証
      await expect(discard(page)).toContainText("コメントの修正欄に入力した内容は保存されていません。");
      await discard(page).getByRole("button", { name: "キャンセル" }).click();
      await expect(discard(page)).toHaveCount(0);
      await expectNoDiscard(page);
      await expect(field(page)).toHaveValue(DRAFT);
      await expect(overflowButton(page)).toBeFocused();
      expect(page.url()).toBe(url);
    });
  }

  // 吹き出しで保存した後に、残した入力を保存すると、吹き出しで保存した本文を置き換える（正常系）
  test("edit_save_after_popover", async ({ page }) => {
    // 準備
    await startEdit(page);
    const popover = await openPopover(page);
    await popover.getByRole("button", { name: "編集" }).click();
    await popover.getByRole("textbox").fill("吹き出しの本文");
    await popover.getByRole("button", { name: "保存" }).click();
    await expect(popover.getByRole("textbox")).toHaveCount(0);
    // 実行
    await panel(page).getByRole("button", { name: "保存" }).click();
    // 検証
    await expect(field(page)).toHaveCount(0);
    await expect(target(page)).toContainText(DRAFT);
    await expect(target(page)).not.toContainText("吹き出しの本文");
  });

  // 吹き出しから修正中のコメントを削除すると、破棄の確認を重ねずに修正欄も除く（正常系）
  test("edit_deleted_in_popover", async ({ page }) => {
    // 準備
    await startEdit(page);
    const popover = await openPopover(page);
    // 実行（吹き出しの中の確認でも「削除」を押す）
    await popover.getByRole("button", { name: "削除" }).click();
    await expect(popover.getByText("このコメントを削除しますか?")).toBeVisible();
    await popover.getByRole("button", { name: "削除" }).last().click();
    // 検証
    await expect(target(page)).toHaveCount(0);
    await expect(field(page)).toHaveCount(0);
    await expectNoDiscard(page);
  });

  for (const [name, withPending] of [["draft", false], ["draft_and_pending_edit", true]] as const) {
    // 修正欄に変更があるときは、編集中の変更の有無によらず、タブを閉じる前にブラウザの確認を 1 回出す（正常系）
    test(`edit_leave_guard_on_unload_with_${name}`, async ({ page }) => {
      // 準備
      if (withPending) await seedPendingEdit(page);
      await startEdit(page);
      const dialogs: string[] = [];
      page.on("dialog", (dialog) => {
        dialogs.push(dialog.type());
        void dialog.dismiss();
      });
      // 実行
      await page.close({ runBeforeUnload: true });
      // 検証
      await expect.poll(() => dialogs).toEqual(["beforeunload"]);
    });
  }
});
