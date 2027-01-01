import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page, Route } from "@playwright/test";

import { mockApi, problem } from "./support/api-mock";
import { backgroundOf, cursorAt } from "./support/cursor";
import { CLOSE_OPERATIONS, DISMISS_OPERATIONS, closeBy, discardConfirm, focusedBefore, settle } from "./support/dialog";
import { boxOf, viewportOf } from "./support/geometry";
import { columnWidths, expectLoadFailedAlert, expectLoadFailedPrinted, expectLoadTimedOut, failMdmarkFile, holdStylesheet } from "./support/mdmark-files";
import { NO_RESPONSES, dropResponse, setScreenTimeouts } from "./support/no-response";
import { SETTINGS_WIDTHS, expectSettingsHiddenWhenClosed } from "./support/table-settings";
import { expect, test } from "./support/test";

const SOURCE = "sample";
const METADATA_PATH = `/_api/sources/${SOURCE}/metadata`;
const COMMITS_PATH = `/_api/sources/${SOURCE}/commits`;
const SHA = "0a1b2c3d4e5f";
const BASE_COMMIT = "5765b2e1f0a9";
const LATEST_COMMIT = "7f9a8781b2c3";

type Row = {
  id: string;
  docKind: string | null;
  docPath: string | null;
  version: string | null;
  editable: boolean;
  values: Record<string, string | string[]>;
};

type CommitReply = { status: number; body: unknown };

const column = (key: string, label: string, overrides: Record<string, unknown> = {}) => ({
  key,
  label,
  type: "text",
  editable: true,
  ...overrides,
});

const kind = (id: string, title: string, overrides: Record<string, unknown> = {}) => ({
  id,
  title,
  served: true,
  hint: null,
  columns: [],
  canAdd: false,
  canDelete: false,
  createKind: null,
  rows: [] as Row[],
  ...overrides,
});

const row = (id: string, values: Row["values"], overrides: Partial<Row> = {}): Row => ({
  id,
  docKind: "note",
  docPath: `docs/note/${id}.yaml`,
  version: `v-${id}`,
  editable: true,
  values,
  ...overrides,
});

/** 行を追加・編集できる索引の種類（エントリは ID のキーを持たず、行の ID は `rules.yaml#{番号}`） */
const editableRules = (rules: string[]) =>
  kind("rules", "rule-inject の索引", {
    columns: [column("rule", "規約"), column("paths", "適用するパス", { type: "list" }), column("tools", "ツール", { type: "list" })],
    canAdd: true,
    canDelete: true,
    createKind: "rule_index",
    rows: rules.map((rule, index) =>
      row(`rules.yaml#${String(index)}`, { rule, paths: ["**/*.py"], tools: [] }, { docKind: "rule_index", docPath: "rules.yaml" }),
    ),
  });

const metadataResponse = (
  overrides: { rulesServed?: boolean; baseCommit?: string; tags?: string[]; rules?: ReturnType<typeof kind> } = {},
) => ({
  source: SOURCE,
  branch: "develop",
  baseCommit: overrides.baseCommit ?? BASE_COMMIT,
  kinds: [
    kind("terms", "用語集", {
      columns: [column("name", "用語"), column("aliases", "別名", { type: "list" }), column("description", "説明")],
      canAdd: true,
      canDelete: true,
      createKind: "terms",
      rows: [
        row("source", { name: "配信元", aliases: ["source"], description: "フォルダ" }, { docKind: "terms", docPath: "glossary.yaml" }),
        row("old-name", { name: "旧称", aliases: [], description: "使用しない呼び名" }, { docKind: "terms", docPath: "glossary.yaml" }),
      ],
    }),
    kind("aliases", "エイリアス", {
      columns: [column("name", "名前"), column("aliases", "別名", { type: "list" }), column("path", "文書", { editable: false })],
      rows: [row("n1", { name: "直コミット", aliases: [], path: "docs/note/n1.yaml" })],
    }),
    kind("tags", "タグ", {
      columns: [column("path", "文書", { editable: false }), column("tags", "タグ", { type: "list" })],
      rows: [row("n1", { path: "docs/note/n1.yaml", tags: overrides.tags ?? ["topic:a"] })],
    }),
    overrides.rules ??
    (overrides.rulesServed === false
      ? kind("rules", "rule-inject の索引", { served: false, hint: "documents:\n  - id: rule_index\n    paths: [rules.yaml]\n    records: rules" })
      : kind("rules", "rule-inject の索引", {
          columns: [column("rule", "規約"), column("paths", "適用するパス", { type: "list" })],
          rows: [row("r1", { rule: "docs/rule/a.yaml", paths: ["**/*.py"] }, { docKind: "rule_index", docPath: "rules.yaml", editable: false })],
        })),
    kind("config", "配信元の設定", {
      columns: [column("id", "種類", { editable: false })],
      rows: [row("note", { id: "note" }, { docKind: null, docPath: null, version: null, editable: false })],
    }),
    kind("files", "管理用の YAML", {
      columns: [column("path", "ファイル", { editable: false }), column("description", "概要")],
      rows: [row("f1", { path: "src/app.py", description: "アプリの組み立て" }, { docKind: "files", docPath: "src/app.py" })],
    }),
  ],
});

/** メタデータの取得と直コミットを差し替えて画面を開く。直コミットの要求の本文を返却する */
const open = async (
  page: Page,
  options: {
    metadata?: ReturnType<typeof metadataResponse>;
    // 直コミットを送信した後の、`ref` を省いた（既定のブランチの先頭の）取得への応答
    latest?: ReturnType<typeof metadataResponse>;
    commit?: (dryRun: boolean) => CommitReply;
    url?: string;
  } = {},
) => {
  await mockApi(page);
  const commits: Record<string, unknown>[] = [];
  const metadataRefs: (string | null)[] = [];
  let metadataCalls = 0;
  await page.route(
    (url) => url.pathname === METADATA_PATH,
    async (route: Route) => {
      metadataCalls += 1;
      const ref = new URL(route.request().url()).searchParams.get("ref");
      metadataRefs.push(ref);
      const body = ref === null && commits.length > 0 && options.latest ? options.latest : (options.metadata ?? metadataResponse());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    },
  );
  await page.route(`**${COMMITS_PATH}`, async (route: Route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    commits.push(body);
    const reply = (options.commit ?? committed)(body["dryRun"] === true);
    await route.fulfill({
      status: reply.status,
      contentType: reply.status >= 400 ? "application/problem+json" : "application/json",
      body: JSON.stringify(reply.body),
    });
  });
  await page.goto(options.url ?? `/${SOURCE}/_metadata`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${SOURCE} のメタデータ`);
  return { commits, metadataRefs, metadataCalls: () => metadataCalls };
};

const committed = (dryRun: boolean): CommitReply => ({
  status: 200,
  body: {
    applied: !dryRun,
    results: [{ key: "tags:n1:update", status: "updated", version: "v2", diff: "-   - topic:a\n+   - topic:a\n+   - topic:b" }],
    commit: dryRun ? null : { sha: SHA, branch: "develop", retried: false },
  },
});

const panel = (page: Page) => page.getByRole("complementary", { name: "レビュー中" }).or(page.getByRole("dialog", { name: "レビュー中" }));

/** 種類の表（mdmark の表のカスタム要素） */
const kindTable = (page: Page, title: string) => page.getByLabel(`${title}の表`, { exact: true });

/** タグの表の n1 のタグの値のセル */
const tagCell = (page: Page) => page.getByRole("gridcell", { name: "topic:a", exact: true });

/** タグの表の n1 のタグの入力欄 */
const tagInput = (page: Page) => page.getByRole("textbox", { name: "タグ（1 行目）を編集する" });

/** タグのタブで n1 のタグを修正する */
const editTag = async (page: Page, tags: string) => {
  await page.getByRole("tab", { name: /タグ/ }).click();
  await tagCell(page).click();
  const input = tagInput(page);
  await input.fill(tags);
  await input.press("Enter");
};

/** レビュー中のパネルからコミットの確認を経てコミットする */
const commitFromPanel = async (page: Page, message: string) => {
  await panel(page).getByRole("button", { name: /^(コミット|再試行)$/ }).click();
  const dialog = page.getByRole("dialog", { name: "コミットしますか?" });
  await dialog.getByRole("textbox", { name: "コミットの説明" }).fill(message);
  await dialog.getByRole("button", { name: "コミット" }).click();
};

test.describe("ページのタイトルと種類のタブ", () => {
  // タイトルを `メタデータ | {配信元} | dev-docs` にし、6 つの種類のタブと用語集の表を出す（正常系）
  test("page_title", async ({ page }) => {
    await open(page);
    await expect(page).toHaveTitle(`メタデータ | ${SOURCE} | dev-docs`);
    await expect(page.getByRole("tab")).toHaveCount(6);
    await expect(page.getByRole("tab", { name: /用語集/, selected: true })).toBeVisible();
    await expect(kindTable(page, "用語集")).toContainText("配信元");
  });

  // タブの切り替えを URL の `tab` に保ち、開き直すとそのタブを選ぶ（正常系）
  test("tab_in_url", async ({ page }) => {
    await open(page);
    await page.getByRole("tab", { name: /管理用の YAML/ }).click();
    await expect(page).toHaveURL(/tab=files/);
    await page.reload();
    await expect(page.getByRole("tab", { name: /管理用の YAML/, selected: true })).toBeVisible();
  });
});

test.describe("絞り込み", () => {
  // 値に入力を含む行だけにし、該当する行が無ければその旨を出す（正常系）
  test("filter_rows", async ({ page }) => {
    await open(page);
    const filter = page.getByRole("searchbox", { name: "絞り込み" });
    await filter.fill("旧称");
    const table = kindTable(page, "用語集");
    await expect(table).toContainText("旧称");
    await expect(table).not.toContainText("配信元");
    await filter.fill("存在しない");
    // 選んでいない種類のタブの中身は描いたまま隠れているため、選んでいるタブの中で探す
    await expect(page.getByRole("tabpanel").getByText("「存在しない」に一致する行はありません。")).toBeVisible();
  });
});

test.describe("種類を配信していない・参照のみ", () => {
  // 配信していない種類は、エラーとして読み上げない案内で、配信元の設定に追加する行を出す（正常系）
  test("kind_not_served", async ({ page }) => {
    await open(page, { metadata: metadataResponse({ rulesServed: false }) });
    await page.getByRole("tab", { name: /rule-inject の索引/ }).click();
    const note = page.getByRole("tabpanel").getByRole("note");
    await expect(note).toContainText("rule-inject の索引を配信していません");
    await expect(note).toContainText("records: rules");
    await expect(page.getByRole("tabpanel").getByRole("alert")).toHaveCount(0);
  });

  // 全ての行が修正できない種類は参照のみの表示を出し、値をボタンにしない（正常系）
  test("read_only_kind", async ({ page }) => {
    await open(page);
    await page.getByRole("tab", { name: /rule-inject の索引/ }).click();
    await expect(page.getByText("この種類は直コミットを許可していないため、参照のみです。")).toBeVisible();
    await page.getByRole("gridcell", { name: "**/*.py", exact: true }).click();
    await expect(page.getByRole("textbox", { name: /を編集する$/ })).toHaveCount(0);
  });
});

test.describe("編集・差分確認・コミット", () => {
  // 修正をトップバーの件数に出し、差分確認で差分を出してから、コミットで説明と変更を送信してレビュー中のパネルを空にする（正常系）
  test("commit_edits", async ({ page }) => {
    // 準備
    const api = await open(page);
    await editTag(page, "topic:a, topic:b");
    await expect(page.getByRole("button", { name: "レビュー中 1 件" })).toBeVisible();
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    // 実行（差分確認）
    await panel(page).getByRole("button", { name: "差分確認" }).click();
    // 検証（差分確認）
    await expect(panel(page)).toContainText("+   - topic:b");
    expect(api.commits[0]).toMatchObject({ dryRun: true });
    // 実行（コミット）
    const before = api.metadataCalls();
    await commitFromPanel(page, "タグを追加する");
    // 検証（コミット）
    await expect(panel(page).getByRole("status").getByText(`develop にコミットしました（${SHA.slice(0, 7)}）`)).toBeVisible();
    expect(api.commits[1]).toMatchObject({
      dryRun: false,
      message: "タグを追加する",
      baseCommit: BASE_COMMIT,
      edits: [
        {
          key: "tags:n1:update",
          kind: "tags",
          op: "update",
          docId: "n1",
          docKind: "note",
          expectedVersion: "v-n1",
          docPath: "docs/note/n1.yaml",
          values: { tags: ["topic:a", "topic:b"] },
        },
      ],
    });
    await expect(page.getByRole("button", { name: "レビュー中", exact: true })).toBeVisible();
    await expect.poll(api.metadataCalls).toBeGreaterThan(before);
  });

  // 行の追加と削除を編集中の変更にし、元に戻すで変更から除く（正常系）
  test("add_and_delete_rows", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "行追加" }).click();
    await expect(page.getByRole("textbox", { name: "ID" })).toBeFocused();
    await page.getByRole("textbox", { name: "ID" }).fill("kind");
    await page.getByRole("textbox", { name: "用語" }).fill("種類");
    await page.getByRole("button", { name: "追加", exact: true }).click();
    await page.getByRole("button", { name: "旧称 を削除" }).click();
    await expect(page.getByRole("button", { name: "レビュー中 2 件" })).toBeVisible();
    await page.getByRole("button", { name: "旧称 を元に戻す" }).click();
    await expect(page.getByRole("button", { name: "レビュー中 1 件" })).toBeVisible();
  });

  // 追加の行の ID の入力チェックに当たると変更にしない（異常系）
  test("add_row_invalid_id", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "行追加" }).click();
    await page.getByRole("textbox", { name: "ID" }).fill("Bad ID");
    await page.getByRole("button", { name: "追加", exact: true }).click();
    await expect(page.getByRole("button", { name: "レビュー中", exact: true })).toBeVisible();
  });

  // 索引の行の追加は、ID の代わりに規約を入力し、識別用の ID の変更として送信する（正常系）
  test("add_rule_row", async ({ page }) => {
    // 準備
    const api = await open(page, { metadata: metadataResponse({ rules: editableRules(["docs/rule/a.yaml"]) }) });
    await page.getByRole("tab", { name: /rule-inject の索引/ }).click();
    // 実行（追加の行を開く）
    await page.getByRole("button", { name: "行追加" }).click();
    // 検証（入力欄）
    const rule = page.getByRole("textbox", { name: "規約", exact: true });
    await expect(rule).toBeFocused();
    await expect(rule).toHaveValue("");
    await expect(page.getByRole("textbox", { name: "ID", exact: true })).toHaveCount(0);
    // 実行（追加と差分確認）
    await rule.fill("  docs/rule/c.yaml  ");
    await page.getByRole("textbox", { name: "適用するパス", exact: true }).fill("**/*.ts, **/*.tsx");
    await page.getByRole("button", { name: "追加", exact: true }).click();
    await expect(kindTable(page, "rule-inject の索引").getByRole("gridcell", { name: "docs/rule/c.yaml", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    await panel(page).getByRole("button", { name: "差分確認" }).click();
    // 検証（送信した変更）
    await expect.poll(() => api.commits.length).toBe(1);
    expect(api.commits[0]?.["edits"]).toMatchObject([
      {
        kind: "rules",
        op: "add",
        docId: "new-1",
        docKind: "rule_index",
        values: { rule: "docs/rule/c.yaml", paths: ["**/*.ts", "**/*.tsx"] },
      },
    ]);
  });

  // 空と空白のみの規約は入力欄の下に入力エラーを出し、変更にしない（異常系）
  test("add_rule_row_blank", async ({ page }) => {
    // 準備
    await open(page, { metadata: metadataResponse({ rules: editableRules(["docs/rule/a.yaml"]) }) });
    await page.getByRole("tab", { name: /rule-inject の索引/ }).click();
    await page.getByRole("button", { name: "行追加" }).click();
    const rule = page.getByRole("textbox", { name: "規約", exact: true });
    const error = page.getByText("規約を入力してください", { exact: true });
    // 実行・検証（空）
    await page.getByRole("button", { name: "追加", exact: true }).click();
    await expect(error).toBeVisible();
    // 実行・検証（空白のみ）
    await rule.fill("   ");
    await page.getByRole("button", { name: "追加", exact: true }).click();
    await expect(error).toBeVisible();
    await expect(page.getByRole("button", { name: "レビュー中", exact: true })).toBeVisible();
    // 検証（エラーの位置と、文字のコントラスト）
    const input = await boxOf(rule);
    expect((await boxOf(error)).y).toBeGreaterThanOrEqual(input.y + input.height);
    const result = await new AxeBuilder({ page }).include("mdmark-table").withRules(["color-contrast"]).analyze();
    expect(result.violations.map((violation) => violation.id)).toEqual([]);
  });

  // 編集中の変更を再読み込みしても残す（正常系）
  test("keep_edits_on_reload", async ({ page }) => {
    await open(page);
    await editTag(page, "topic:b");
    await page.reload();
    await expect(page.getByRole("button", { name: "レビュー中 1 件" })).toBeVisible();
  });
});

/** 種類の表の、レビュー中のパネルから移動した先の行 */
const locatedRow = (page: Page, title: string) => kindTable(page, title).locator("tr.is-located");

/** レビュー中のパネルの変更の行へ移動のボタン */
const locateButton = (page: Page, label: string) => panel(page).getByRole("button", { name: `${label} の行へ移動`, exact: true });

/** 移動の結果の読み上げ */
const locateStatus = (page: Page, label: string) => page.getByRole("status").filter({ hasText: `${label} の行を表示しました` });

/** 用語集の表の、`row` 行目（見出しの行を除いて 0 から）の `column` 列目のセル */
const termCell = (page: Page, row: number, column: number) =>
  kindTable(page, "用語集").getByRole("row").nth(row + 1).getByRole("gridcell").nth(column);

const TAG_EDIT = "タグ: docs/note/n1.yaml";

test.describe("変更の行へ移動", () => {
  /** タグの値を修正し、別の種類のタブに切り替えてから、パネルの変更の行へ移動する */
  const locateTag = async (page: Page) => {
    await editTag(page, "topic:b");
    await page.getByRole("tab", { name: /用語集/ }).click();
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    await locateButton(page, TAG_EDIT).click();
    await expect(locatedRow(page, "タグ")).toHaveCount(1);
  };

  // その種類のタブに切り替え、移動先の行を輪郭で囲んで通知し、フォーカスは押したボタンに残す（正常系）
  test("locate_edit", async ({ page }) => {
    await open(page);
    await locateTag(page);
    await expect(page.getByRole("tab", { name: /タグ/, selected: true })).toBeVisible();
    const row = locatedRow(page, "タグ");
    await expect(row).toContainText("topic:b");
    await expect(row).toBeInViewport();
    await expect(row).toHaveCSS("outline-style", "solid");
    await expect(row).toHaveCSS("outline-width", "2px");
    const linkColor = await row.getByRole("link").evaluate((link) => getComputedStyle(link).color);
    await expect(row).toHaveCSS("outline-color", linkColor);
    await expect(locateStatus(page, TAG_EDIT)).toHaveCount(1);
    await expect(locateButton(page, TAG_EDIT)).toBeFocused();
  });

  // 追加の行と削除の行へ続けて移動すると、輪郭と通知が移動先へ移り、削除の行は移動先の間だけ半透明にしない（正常系）
  test("locate_added_and_deleted_rows", async ({ page }) => {
    // 準備
    await open(page);
    await page.getByRole("button", { name: "行追加" }).click();
    await page.getByRole("textbox", { name: "ID" }).fill("kind");
    await page.getByRole("textbox", { name: "用語" }).fill("種類");
    await page.getByRole("button", { name: "追加", exact: true }).click();
    await page.getByRole("button", { name: "旧称 を削除" }).click();
    await page.getByRole("button", { name: "レビュー中 2 件" }).click();
    const located = locatedRow(page, "用語集");
    const deleted = kindTable(page, "用語集").getByRole("row").filter({ hasText: "旧称" });
    await expect(deleted).toHaveCSS("opacity", "0.6");
    // 実行・検証（削除の行）
    await locateButton(page, "用語集: 旧称").click();
    await expect(located).toHaveCount(1);
    await expect(located).toContainText("旧称");
    await expect(located).toHaveCSS("opacity", "1");
    await expect(located).toHaveCSS("text-decoration-line", "line-through");
    await expect(locateStatus(page, "用語集: 旧称")).toHaveCount(1);
    await expect(locateButton(page, "用語集: 旧称")).toBeFocused();
    // 実行・検証（追加の行）
    await locateButton(page, "用語集: 種類").click();
    await expect(located).toHaveCount(1);
    await expect(located).toContainText("種類");
    await expect(deleted).toHaveCSS("opacity", "0.6");
    await expect(locateStatus(page, "用語集: 種類")).toHaveCount(1);
    await expect(locateStatus(page, "用語集: 旧称")).toHaveCount(0);
    await expect(locateButton(page, "用語集: 種類")).toBeFocused();
  });

  // 絞り込みで隠れた行へ移動すると、絞り込みを空にして行までスクロールし、続く Tab で入るセルを移動先の行にする（正常系）
  test("locate_filtered_row", async ({ page }) => {
    // 準備
    await open(page, { metadata: manyTerms(80) });
    const filter = page.getByRole("searchbox", { name: "絞り込み" });
    await filter.fill("用語 79");
    await kindTable(page, "用語集").getByRole("gridcell", { name: "用語 79 の説明", exact: true }).click();
    const input = page.getByRole("textbox", { name: /を編集する$/ });
    await input.fill("修正した説明");
    await input.press("Enter");
    await filter.fill("用語 1");
    await expect(kindTable(page, "用語集")).not.toContainText("修正した説明");
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    // 実行
    await locateButton(page, "用語集: 用語 79").click();
    // 検証
    await expect(filter).toHaveValue("");
    const row = locatedRow(page, "用語集");
    await expect(row).toContainText("修正した説明");
    await expect(row).toBeInViewport();
    await expect(kindTable(page, "用語集").locator('td[tabindex="0"]')).toHaveCount(1);
    await expect(row.getByRole("gridcell").first()).toHaveAttribute("tabindex", "0");
    // パネルを閉じても、Tab で入るセルを移動先の行に残す
    await panel(page).getByRole("button", { name: "閉じる" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(row.getByRole("gridcell").first()).toHaveAttribute("tabindex", "0");
  });

  type CellPosition = [row: number, column: number];
  const NEAREST_CELLS: { name: string; deleted: string; first: CellPosition; key: string; before: CellPosition; expected: CellPosition }[] = [
    { name: "following", deleted: "配信元", first: [1, 0], key: "End", before: [1, 2], expected: [1, 0] },
    { name: "preceding", deleted: "旧称", first: [0, 0], key: "ArrowRight", before: [0, 1], expected: [0, 2] },
  ];
  for (const { name, deleted, first, key, before, expected } of NEAREST_CELLS) {
    // 削除の行へ移動すると、後ろにある最初の編集できるセル、無ければ前にある最も近い編集できるセルを Tab 停止位置にする（正常系）
    test(`locate_deleted_row_tab_stop_${name}`, async ({ page }) => {
      // 準備（Tab 停止位置を、キー操作で期待値と異なるセルにする）
      await open(page);
      await page.getByRole("button", { name: `${deleted} を削除` }).click();
      await expect(termCell(page, ...first)).toHaveAttribute("tabindex", "0");
      await termCell(page, ...first).focus();
      await page.keyboard.press(key);
      await expect(termCell(page, ...before)).toHaveAttribute("tabindex", "0");
      await page.getByRole("button", { name: "レビュー中 1 件" }).click();
      // 実行
      await locateButton(page, `用語集: ${deleted}`).click();
      // 検証
      await expect(locatedRow(page, "用語集")).toContainText(deleted);
      await expect(termCell(page, ...expected)).toHaveAttribute("tabindex", "0");
      await expect(kindTable(page, "用語集").locator('td[tabindex="0"]')).toHaveCount(1);
    });
  }

  // 列をピン止めした狭い幅でも、ピン止めした列のセルの上に輪郭の線を描く（正常系）
  test("locate_outline_on_pinned_column", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await page.getByRole("button", { name: "旧称 を削除" }).click();
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    await locateButton(page, "用語集: 旧称").click();
    const pinned = locatedRow(page, "用語集").locator("td.is-pinned-col").first();
    await expect(pinned).toBeVisible();
    const line = await pinned.evaluate((cell) => {
      const { borderTopWidth, borderBottomWidth, borderLeftWidth } = getComputedStyle(cell, "::after");
      return [borderTopWidth, borderBottomWidth, borderLeftWidth];
    });
    expect(line).toEqual(["2px", "2px", "2px"]);
  });

  // レビュー中のパネルを閉じても、移動先の行の輪郭を残す（正常系）
  test("locate_kept_when_panel_closed", async ({ page }) => {
    await open(page);
    await locateTag(page);
    await panel(page).getByRole("button", { name: "閉じる" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(locatedRow(page, "タグ")).toHaveCount(1);
  });

  const CLEAR_OPERATIONS: Record<string, (page: Page) => Promise<void>> = {
    tab: async (page) => {
      await page.getByRole("tab", { name: /用語集/ }).click();
      await expect(page.getByRole("tab", { name: /用語集/, selected: true })).toBeVisible();
      await page.getByRole("tab", { name: /タグ/ }).click();
    },
    undo: async (page) => {
      await panel(page).getByRole("button", { name: `${TAG_EDIT} を元に戻す` }).click();
    },
    commit: async (page) => {
      await commitFromPanel(page, "タグを修正する");
      await expect(panel(page).getByText(/^develop にコミットしました/)).toBeVisible();
    },
    reload: async (page) => {
      await page.reload();
    },
  };
  for (const [name, clear] of Object.entries(CLEAR_OPERATIONS)) {
    // 種類のタブの切り替え・元に戻す・コミット・再読み込みで、移動先の行の輪郭と通知を消す（正常系）
    test(`locate_cleared_by_${name}`, async ({ page }) => {
      await open(page);
      await locateTag(page);
      await clear(page);
      await expect(kindTable(page, "タグ")).toContainText("topic:");
      await expect(locatedRow(page, "タグ")).toHaveCount(0);
      await expect(locateStatus(page, TAG_EDIT)).toHaveCount(0);
    });
  }
});

test.describe("種類の表のキーボード", () => {
  // 編集できるセルを 1 つの Tab 停止位置にし、行にはフォーカスを移さない（正常系）
  test("grid_single_tab_stop", async ({ page }) => {
    await open(page);
    const table = kindTable(page, "用語集");
    await expect(termCell(page, 0, 0)).toHaveAttribute("tabindex", "0");
    await expect(table.locator('td[tabindex="0"]')).toHaveCount(1);
    await expect(table.locator("tbody tr[tabindex]")).toHaveCount(0);
  });

  // Tab で、ほかの編集できるセルを経由せずに、セルの中のボタンへ移る（正常系）
  test("grid_tab_to_actions", async ({ page }) => {
    await open(page);
    await termCell(page, 0, 0).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "配信元 を削除" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "旧称 を削除" })).toBeFocused();
  });

  // Tab で、文書のリンクから Tab 停止位置のセルへ移る（正常系）
  test("grid_tab_from_link", async ({ page }) => {
    await open(page, { url: `/${SOURCE}/_metadata?tab=tags` });
    await page.getByRole("link", { name: "docs/note/n1.yaml" }).focus();
    await page.keyboard.press("Tab");
    await expect(tagCell(page)).toBeFocused();
  });

  // 矢印・Home・End・Ctrl+Home・Ctrl+End で、編集できるセルの間を移る（正常系）
  test("grid_arrow_keys", async ({ page }) => {
    await open(page);
    await termCell(page, 0, 0).focus();
    const steps: [key: string, row: number, column: number][] = [
      ["ArrowRight", 0, 1],
      ["ArrowDown", 1, 1],
      ["ArrowLeft", 1, 0],
      ["ArrowUp", 0, 0],
      ["End", 0, 2],
      ["Home", 0, 0],
      ["Control+End", 1, 2],
      ["Control+Home", 0, 0],
    ];
    for (const [key, row, column] of steps) {
      await page.keyboard.press(key);
      await expect(termCell(page, row, column), key).toBeFocused();
    }
  });

  // 編集を Enter で確定すると、変更した値をセルに表示する（正常系）
  test("grid_edit_enter", async ({ page }) => {
    // 準備
    await open(page);
    await termCell(page, 0, 2).focus();
    await page.keyboard.press("F2");
    const input = page.getByRole("textbox", { name: "説明（1 行目）を編集する" });
    await input.fill("修正した説明");
    // 実行
    await page.keyboard.press("Enter");
    // 検証
    await expect(input).toHaveCount(0);
    await expect(termCell(page, 0, 2)).toHaveText("修正した説明");
  });

  // 値を変えずに Enter で確定すると、編集したセルへフォーカスを戻す（正常系）
  test("grid_focus_after_unchanged_enter", async ({ page }) => {
    // 準備
    await open(page);
    await termCell(page, 0, 2).focus();
    await page.keyboard.press("F2");
    const input = page.getByRole("textbox", { name: "説明（1 行目）を編集する" });
    await expect(input).toBeFocused();
    // 実行
    await page.keyboard.press("Enter");
    // 検証
    await expect(input).toHaveCount(0);
    await expect(termCell(page, 0, 2)).toHaveText("フォルダ");
    await expect(termCell(page, 0, 2)).toBeFocused();
  });

  // 編集を Esc で取り消すと、編集したセルへフォーカスを戻す（正常系）
  test("grid_focus_after_edit_escape", async ({ page }) => {
    // 準備
    await open(page);
    await termCell(page, 0, 2).focus();
    await page.keyboard.press("F2");
    const input = page.getByRole("textbox", { name: "説明（1 行目）を編集する" });
    await input.fill("修正した説明");
    // 実行
    await page.keyboard.press("Escape");
    // 検証
    await expect(input).toHaveCount(0);
    await expect(termCell(page, 0, 2)).toHaveText("フォルダ");
    await expect(termCell(page, 0, 2)).toBeFocused();
  });

  // 編集できる列を持つ種類は grid にして編集できないセルを読み取り専用にし、持たない種類はセルにフォーカスを移さない（正常系）
  test("grid_role", async ({ page }) => {
    await open(page, { url: `/${SOURCE}/_metadata?tab=tags` });
    await expect(kindTable(page, "タグ").getByRole("grid")).toBeVisible();
    await expect(tagCell(page)).not.toHaveAttribute("aria-readonly", "true");
    await expect(page.getByRole("gridcell").filter({ has: page.getByRole("link") })).toHaveAttribute("aria-readonly", "true");
    await page.getByRole("tab", { name: /配信元の設定/ }).click();
    const config = kindTable(page, "配信元の設定");
    await expect(config.getByRole("table")).toBeVisible();
    await expect(config.locator("td[tabindex]")).toHaveCount(0);
  });
});

test.describe("種類の表と種類のタブのカーソル", () => {
  // 編集できるセルは文字の入力、セルの中のボタンは押せるカーソルにし、動作の無い余白ではカーソルと面の色を変えない（正常系）
  test("table_cursor", async ({ page }) => {
    await open(page);
    const cells = kindTable(page, "用語集").getByRole("row").nth(1).getByRole("gridcell");
    const actions = cells.last();
    const before = await backgroundOf(actions);
    expect(await cursorAt(cells.first())).toBe("text");
    expect(await cursorAt(actions.getByRole("button"))).toBe("pointer");
    expect(await cursorAt(actions, { x: -4, y: 4 })).not.toBe("pointer");
    expect(await backgroundOf(actions)).toBe(before);
  });

  // 文書のリンクは押せるカーソルにし、リンクの周りの余白は押せるカーソルにしない（正常系）
  test("table_link_cursor", async ({ page }) => {
    await open(page, { url: `/${SOURCE}/_metadata?tab=tags` });
    const link = page.getByRole("link", { name: "docs/note/n1.yaml" });
    expect(await cursorAt(link)).toBe("pointer");
    expect(await cursorAt(page.getByRole("gridcell").filter({ has: link }), { x: -4, y: 4 })).not.toBe("pointer");
  });

  // 種類のタブは、件数のバッジの上も押せるカーソルにする（正常系）
  test("kind_tab_badge_cursor", async ({ page }) => {
    await open(page);
    const tab = page.getByRole("tab", { name: /タグ/ });
    expect(await cursorAt(tab.getByText("1", { exact: true }))).toBe("pointer");
  });
});

test.describe("閉じたテーブル設定のパネル", () => {
  for (const width of SETTINGS_WIDTHS) {
    // 開く前と閉じた後のどちらも、パネルを表示しない（正常系）
    test(`table_settings_hidden_when_closed_${String(width)}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await open(page);
      await expectSettingsHiddenWhenClosed(page, kindTable(page, "用語集"));
    });
  }
});

test.describe("送信の失敗", () => {
  // 422 の理由を変更の行の下に出し、編集中の変更を残して再試行にする（異常系）
  test("validation_failed", async ({ page }) => {
    // 準備
    await open(page, {
      commit: () =>
        problem(422, {
          title: "EditsRejectedError",
          detail: "検査に合格しませんでした",
          errors: [{ key: "tags:n1:update", path: "tags[1]", reason: "topic: で始まりません" }],
        }) as CommitReply,
    });
    await editTag(page, "topic:a, 使用できないタグ");
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    // 実行
    await commitFromPanel(page, "タグを追加する");
    // 検証
    const alert = panel(page).getByRole("alert");
    await expect(alert).toContainText("コミットできませんでした");
    await expect(alert).toContainText("変更ごとの理由を確認してください。");
    await expect(alert).not.toContainText("EditsRejectedError");
    await expect(alert).toContainText("編集中の変更はそのままです。");
    await expect(panel(page)).toContainText("tags[1]: topic: で始まりません");
    await expect(panel(page).getByRole("button", { name: "再試行" })).toBeVisible();
    await expect(page.getByRole("button", { name: "レビュー中 1 件" })).toBeVisible();
  });

  // 編集を始めたときのコミットを使えない 409 で「最新の内容で続ける」を出し、押すと最新の内容で再取得して食い違う変更を取り消す（異常系）
  test("base_commit_unusable", async ({ page }) => {
    // 準備
    const api = await open(page, {
      latest: metadataResponse({ baseCommit: LATEST_COMMIT, tags: ["topic:x"] }),
      commit: () =>
        problem(409, {
          title: "BaseCommitUnusableError",
          detail: "編集を始めたときのコミットがありません",
          errors: [],
        }) as CommitReply,
    });
    await editTag(page, "topic:b");
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    await commitFromPanel(page, "タグを修正する");
    await expect(panel(page).getByRole("alert")).toContainText("コミットできませんでした");
    await expect(panel(page).getByRole("alert")).toContainText("「最新の内容で続ける」を押すと");
    // 実行
    await panel(page).getByRole("button", { name: "最新の内容で続ける" }).click();
    // 検証
    const dropped = panel(page).getByRole("status");
    await expect(dropped).toContainText("最新の内容と食い違うため、次の変更を取り消しました");
    await expect(dropped).toContainText("タグ: docs/note/n1.yaml");
    await expect(dropped).toContainText("最新の値を確認して、もう一度編集してください。");
    expect(api.metadataRefs).toContain(null);
    expect(api.commits[0]?.["baseCommit"]).toBe(BASE_COMMIT);
  });

  const KEPT = "編集中の変更はそのままです。";
  const UNKNOWN_COMMIT = "コミットされたかが分かりません。メタデータを再読み込みし、変更が反映されたかを確認してください。";
  const failureOf = (page: Page) => panel(page).getByRole("alert");

  // 書き込みの API の待ちの上限の 504 は、コミットでは確認の方法を続け、差分確認では理由のみを出す（異常系）
  test("write_timed_out", async ({ page }) => {
    // 準備
    const limit = "上限は、端末の設定の timeouts.project_index.write_sec で変更できます。";
    const diffDetail = `project-index の応答を待つ上限の 90 秒を超えました。${limit}`;
    const commitDetail = `project-index の応答を待つ上限の 90 秒を超えたため、コミットされたかが分かりません。${limit}`;
    const nextStep = "メタデータを再読み込みし、変更が反映されたかを確認してください。";
    await open(page, {
      commit: (dryRun) =>
        problem(504, {
          title: "EditsRejectedError",
          detail: dryRun ? diffDetail : commitDetail,
          nextSteps: dryRun ? [] : [nextStep],
          errors: [],
          ...(dryRun ? {} : { outcomeUnknown: true }),
        }) as CommitReply,
    });
    await editTag(page, "topic:b");
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    // 実行（差分確認）
    await panel(page).getByRole("button", { name: "差分確認" }).click();
    // 検証（差分確認）
    await expect(failureOf(page)).toContainText("差分を確認できませんでした");
    await expect(failureOf(page)).not.toContainText("EditsRejectedError");
    await expect(failureOf(page)).toContainText(diffDetail);
    await expect(failureOf(page)).toContainText(KEPT);
    await expect(failureOf(page)).not.toContainText(nextStep);
    // 実行（コミット）
    await commitFromPanel(page, "タグを修正する");
    // 検証（コミット）
    await expect(failureOf(page)).toContainText("コミットされたかを確認できませんでした");
    await expect(failureOf(page)).toContainText(commitDetail);
    await expect(failureOf(page)).toContainText(nextStep);
    await expect(failureOf(page)).toContainText(KEPT);
  });

  // コミットの送信後に project-index との接続が切れると、コミットされたかが分からないことと確認の方法を出す（異常系）
  test("commit_disconnected", async ({ page }) => {
    // 準備
    const detail = "project-index との接続が切れたため、コミットされたかが分かりません。通信に失敗しました（ReadError）";
    const nextStep = "メタデータを再読み込みし、変更が反映されたかを確認してください。";
    await open(page, {
      commit: () =>
        problem(503, {
          title: "ProjectIndexUnreachableError",
          detail,
          nextSteps: [nextStep],
          outcomeUnknown: true,
        }) as CommitReply,
    });
    await editTag(page, "topic:b");
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    // 実行
    await commitFromPanel(page, "タグを修正する");
    // 検証
    await expect(failureOf(page)).toContainText("コミットされたかを確認できませんでした");
    await expect(failureOf(page)).not.toContainText("ProjectIndexUnreachableError");
    await expect(failureOf(page)).toContainText(detail);
    await expect(failureOf(page)).toContainText(nextStep);
    await expect(failureOf(page)).toContainText(KEPT);
    await expect(page.getByRole("button", { name: "レビュー中 1 件" })).toBeVisible();
  });

  // project-index が配信元を読み込み中だと、差分確認とコミットのどちらも、時間を空けた再実行のみを出す（異常系）
  test("commit_source_loading", async ({ page }) => {
    // 準備
    const detail = "project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。";
    const api = await open(page, {
      commit: () => problem(503, { title: "ProjectIndexUnreachableError", detail, nextSteps: [] }) as CommitReply,
    });
    await editTag(page, "topic:b");
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    // 実行（差分確認）
    await panel(page).getByRole("button", { name: "差分確認" }).click();
    // 検証（差分確認）
    await expect(failureOf(page)).toContainText("差分を確認できませんでした");
    await expect(failureOf(page)).toContainText(detail);
    await expect(failureOf(page)).toContainText(KEPT);
    // 実行（コミット）
    await commitFromPanel(page, "タグを修正する");
    // 検証（コミット）
    await expect.poll(() => api.commits.length).toBe(2);
    expect(api.commits[1]?.["dryRun"]).not.toBe(true);
    await expect(failureOf(page)).toContainText("コミットできませんでした");
    await expect(failureOf(page)).not.toContainText("ProjectIndexUnreachableError");
    await expect(failureOf(page)).toContainText(detail);
    await expect(failureOf(page)).toContainText(KEPT);
    await expect(failureOf(page)).not.toContainText("コミットされたかが分かりません");
  });

  for (const { name, reason } of NO_RESPONSES) {
    // 送信の応答が無いと、差分確認では理由のみを、コミットではコミットされたかの確認の方法も出す（異常系）
    test(`commit_no_response_${name}`, async ({ page }) => {
      // 準備
      if (name === "timeout") await setScreenTimeouts(page, { apiSec: 3, mdmarkSec: 15 });
      await open(page);
      await editTag(page, "topic:b");
      await page.getByRole("button", { name: "レビュー中 1 件" }).click();
      await dropResponse(page, { path: /\/_api\/sources\/sample\/commits$/, method: "POST", how: name });
      // 実行（差分確認）
      await panel(page).getByRole("button", { name: "差分確認" }).click();
      // 検証（差分確認）
      await expect(failureOf(page)).toContainText("サーバーから応答がありませんでした");
      await expect(failureOf(page)).toContainText(reason);
      await expect(failureOf(page)).toContainText(KEPT);
      await expect(failureOf(page)).not.toContainText("コミットされたかが分かりません");
      // 実行（コミット）
      await commitFromPanel(page, "タグを修正する");
      // 検証（コミット）
      await expect(failureOf(page)).toContainText(`${reason}${UNKNOWN_COMMIT}`);
      await expect(failureOf(page)).toContainText(KEPT);
      await expect(page.getByRole("button", { name: "レビュー中 1 件" })).toBeVisible();
    });
  }

  // 最新の内容で続けるための再取得の応答が無いと、理由のみを出して編集中の変更を残す（異常系）
  test("latest_no_response", async ({ page }) => {
    // 準備
    await open(page, {
      commit: () => problem(409, { title: "BaseCommitUnusableError", detail: "編集を始めたときのコミットがありません", errors: [] }) as CommitReply,
    });
    await editTag(page, "topic:b");
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    await commitFromPanel(page, "タグを修正する");
    await expect(failureOf(page)).toContainText("「最新の内容で続ける」を押すと");
    await dropResponse(page, { path: /\/_api\/sources\/sample\/metadata$/, method: "GET", how: "disconnected" });
    // 実行
    await panel(page).getByRole("button", { name: "最新の内容で続ける" }).click();
    // 検証
    await expect(failureOf(page)).toContainText("サーバーから応答がありませんでした");
    await expect(failureOf(page)).toContainText("サーバーとの通信に失敗しました。");
    await expect(failureOf(page)).not.toContainText("コミットされたかが分かりません");
    await expect(failureOf(page)).toContainText(KEPT);
    await expect(page.getByRole("button", { name: "レビュー中 1 件" })).toBeVisible();
  });

  // 衝突してブランチに残した結果を出し、編集中の変更を空にしてメタデータを再取得する（正常系）
  test("conflict_kept_on_branch", async ({ page }) => {
    // 準備
    const api = await open(page, {
      commit: (dryRun) =>
        dryRun
          ? committed(true)
          : {
              status: 200,
              body: {
                applied: false,
                results: [],
                commit: null,
                conflict: {
                  branch: "project-index/conflict/20261123-142916-5765b2e",
                  baseCommit: BASE_COMMIT,
                  reasons: [{ key: "tags:n1:update", reason: "n1 は参照した後に変わっています" }],
                  script: { exitCode: 0, timedOut: false, prUrl: "https://github.com/o/r/pull/9", stderr: "" },
                },
              },
            },
    });
    await editTag(page, "topic:b");
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    const before = api.metadataCalls();
    // 実行
    await commitFromPanel(page, "タグを修正する");
    // 検証
    const result = panel(page).getByRole("status");
    await expect(result).toContainText("ほかの変更と衝突したため、修正をブランチに残しました");
    await expect(result).toContainText("project-index/conflict/20261123-142916-5765b2e");
    await expect(result).toContainText("5765b2e");
    await expect(result.getByRole("link", { name: "PR を開く" })).toHaveAttribute("href", "https://github.com/o/r/pull/9");
    await expect(result).toContainText("タグ: docs/note/n1.yaml");
    await expect(result).toContainText("n1 は参照した後に変わっています");
    await expect(result).toContainText("ブランチに残した変更は、編集中の変更から除きました。");
    await expect(page.getByRole("button", { name: "レビュー中", exact: true })).toBeVisible();
    await expect.poll(() => api.metadataCalls()).toBeGreaterThan(before);
    expect(api.commits[0]).toMatchObject({ baseCommit: BASE_COMMIT });
    expect(api.commits[0]?.["edits"]).toEqual([expect.objectContaining({ docPath: "docs/note/n1.yaml" })]);
  });

  // 差分確認が衝突を返却したら、コミットすると衝突することと変更ごとの理由を出す（正常系）
  test("dry_run_conflicted", async ({ page }) => {
    // 準備
    await open(page, {
      commit: () => ({
        status: 200,
        body: {
          applied: false,
          results: [],
          commit: null,
          conflict: {
            branch: null,
            baseCommit: BASE_COMMIT,
            reasons: [{ key: "tags:n1:update", reason: "n1 は参照した後に変わっています" }],
            script: null,
          },
        },
      }),
    });
    await editTag(page, "topic:b");
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    // 実行
    await panel(page).getByRole("button", { name: "差分確認" }).click();
    // 検証
    await expect(panel(page).getByRole("alert")).toContainText("コミットすると、ほかの変更と衝突して修正がブランチに残ります");
    await expect(panel(page)).toContainText("n1 は参照した後に変わっています");
    await expect(page.getByRole("button", { name: "レビュー中 1 件" })).toBeVisible();
  });
});

/** メタデータの取得を失敗の応答に差し替えて画面を開く */
const openFailed = async (page: Page, status: number, extra: Record<string, unknown>) => {
  await mockApi(page);
  await page.route(`**${METADATA_PATH}`, (route) =>
    route.fulfill({ status, contentType: "application/problem+json", body: JSON.stringify(problem(status, extra).body) }),
  );
  await page.goto(`/${SOURCE}/_metadata`);
};

test.describe("行が指す文書のリンク", () => {
  // 押すとその文書の文書の画面を開き、戻ると直前の種類のタブを選ぶ（正常系）
  test("open_row_document", async ({ page }) => {
    await open(page, { url: `/${SOURCE}/_metadata?tab=tags` });
    await page.getByRole("link", { name: "docs/note/n1.yaml" }).click();
    await expect(page).toHaveURL(new RegExp(`/${SOURCE}/docs/note/n1\\.yaml`));
    await page.goBack();
    await expect(page.getByRole("tab", { name: /タグ/, selected: true })).toBeVisible();
  });
});

test.describe("取得の失敗", () => {
  // メタデータの取得が 404 のとき、URL を変えずに見つからない画面を出す（異常系）
  test("source_not_found", async ({ page }) => {
    await openFailed(page, 404, { title: "UnknownSourceError", missing: "source", value: SOURCE });
    await expect(page.getByRole("heading", { name: `配信元 ${SOURCE} はありません` })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${SOURCE}/_metadata$`));
  });

  // 404・503 以外の失敗で、取得できなかったことと再読み込みを出す（異常系）
  test("fetch_failed", async ({ page }) => {
    await openFailed(page, 500, { title: "InternalError" });
    await expect(page.getByText("メタデータを取得できませんでした")).toBeVisible();
    await expect(page.getByRole("button", { name: "再読み込み" })).toBeVisible();
  });

  for (const { name, reason } of NO_RESPONSES) {
    // 応答が無いと理由を出し、再読み込みで取得を再度呼び出す（異常系）
    test(`fetch_no_response_${name}`, async ({ page }) => {
      // 準備
      await mockApi(page);
      await page.route(`**${METADATA_PATH}*`, (route) => route.fulfill({ json: metadataResponse() }));
      const server = await dropResponse(page, { path: /\/_api\/sources\/sample\/metadata$/, method: "GET", how: name });
      // 実行
      await page.goto(`/${SOURCE}/_metadata`);
      // 検証
      const alert = page.getByRole("main").getByRole("alert").filter({ hasText: "メタデータを取得できませんでした" });
      await expect(alert).toContainText(reason);
      // 実行（再読み込み）
      server.recover();
      await alert.getByRole("button", { name: "再読み込み" }).click();
      // 検証（再読み込み）
      await expect(kindTable(page, "用語集")).toBeVisible();
      await expect(alert).toHaveCount(0);
    });
  }
});

test.describe("キャンセル", () => {
  for (const how of ["button", "escape"] as const) {
    // 追加の行はキャンセルか Esc で閉じ、変更を作らずに行追加ボタンへフォーカスを戻す（正常系）
    test(`cancel_new_row_${how}`, async ({ page }) => {
      await open(page);
      await page.getByRole("button", { name: "行追加" }).click();
      await page.getByRole("textbox", { name: "ID" }).fill("kind");
      if (how === "button") await page.getByRole("button", { name: "キャンセル" }).click();
      else await page.keyboard.press("Escape");
      await expect(page.getByRole("textbox", { name: "ID" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "行追加" })).toBeFocused();
      await expect(page.getByRole("button", { name: "レビュー中", exact: true })).toBeVisible();
    });
  }

  for (const how of ["button", "escape"] as const) {
    // 未入力のコミットの確認はキャンセルか Esc で閉じ、送信せずにコミットボタンへフォーカスを戻す（正常系）
    test(`cancel_commit_${how}`, async ({ page }) => {
      const api = await open(page);
      await editTag(page, "topic:b");
      await page.getByRole("button", { name: "レビュー中 1 件" }).click();
      await panel(page).getByRole("button", { name: "コミット" }).click();
      const dialog = page.getByRole("dialog", { name: "コミットしますか?" });
      await expect(dialog).toBeVisible();
      if (how === "button") await dialog.getByRole("button", { name: "キャンセル" }).click();
      else await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(panel(page).getByRole("button", { name: "コミット" })).toBeFocused();
      await expect(page.getByRole("button", { name: "レビュー中 1 件" })).toBeVisible();
      expect(api.commits).toHaveLength(0);
    });
  }
});

test.describe("コミットの確認のダイアログ", () => {
  const commitDialog = (page: Page) => page.getByRole("dialog", { name: "コミットしますか?", exact: true });
  const messageInput = (page: Page) => commitDialog(page).getByRole("textbox", { name: /^コミットの説明/ });
  const commitButton = (page: Page) => panel(page).getByRole("button", { name: "コミット", exact: true });

  /** タグを修正し、レビュー中のパネルからコミットの確認を開く */
  const openCommit = async (page: Page) => {
    await editTag(page, "topic:b");
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    await commitButton(page).click();
    await expect(commitDialog(page)).toBeVisible();
  };

  // 説明の入力欄は必須の表示と補助文を出し、空のまま初期フォーカスを持つ（正常系）
  test("commit_message_initial", async ({ page }) => {
    await open(page);
    await openCommit(page);
    await expect(commitDialog(page).getByRole("heading", { name: "コミットしますか?", exact: true })).toBeVisible();
    await expect(messageInput(page)).toBeFocused();
    await expect(messageInput(page)).toHaveValue("");
    await expect(messageInput(page)).toHaveAttribute("aria-required", "true");
    await expect(commitDialog(page).locator("label", { hasText: "コミットの説明" })).toHaveText("コミットの説明 *");
    await expect(commitDialog(page).getByText("コミットの説明を入力するとコミットできます。")).toBeVisible();
  });

  for (const operation of ["outside", "close_button"] as const) {
    // 説明が空白のみなら未入力の扱いで、確認を挟まずに閉じてコミットボタンへフォーカスを戻す（正常系）
    test(`commit_close_when_blank_${operation}`, async ({ page }) => {
      // 準備
      const api = await open(page);
      await openCommit(page);
      await messageInput(page).fill("  ");
      // 実行
      await closeBy(commitDialog(page), operation);
      await settle(page);
      // 検証
      await expect(commitDialog(page)).toHaveCount(0);
      await expect(discardConfirm(page)).toHaveCount(0);
      await expect(commitButton(page)).toBeFocused();
      expect(api.commits).toHaveLength(0);
    });
  }

  for (const operation of CLOSE_OPERATIONS) {
    // 入力済みで閉じようとすると破棄の確認を出し、取り消すと説明を残して元の要素へフォーカスを戻す（正常系）
    test(`commit_discard_cancel_${operation}`, async ({ page }) => {
      // 準備
      await open(page);
      await openCommit(page);
      await messageInput(page).fill("タグを修正する");
      // 実行
      await closeBy(commitDialog(page), operation);
      // 検証
      const confirm = discardConfirm(page);
      await expect(confirm).toContainText("入力したコミットの説明は保存されません。編集中の変更はそのまま残ります。");
      await expect(confirm.getByRole("button", { name: "破棄して閉じる" })).toBeVisible();
      await expect(confirm.getByRole("button", { name: "キャンセル" })).toBeFocused();
      await closeBy(confirm, "cancel_button");
      await expect(confirm).toHaveCount(0);
      await expect(messageInput(page)).toHaveValue("タグを修正する");
      await expect(focusedBefore(commitDialog(page), operation, messageInput(page))).toBeFocused();
    });
  }

  for (const operation of DISMISS_OPERATIONS) {
    // 破棄の確認を取り消した後に続けて Esc を押すと、確認を再び出し、レビュー中のパネルは閉じない（正常系）
    test(`commit_discard_dismiss_${operation}`, async ({ page }) => {
      // 準備
      await open(page);
      await openCommit(page);
      await messageInput(page).fill("タグを修正する");
      await closeBy(commitDialog(page), "escape");
      await expect(discardConfirm(page)).toBeVisible();
      // 実行
      await closeBy(discardConfirm(page), operation);
      await settle(page);
      // 検証
      await expect(discardConfirm(page)).toHaveCount(0);
      await expect(messageInput(page)).toBeFocused();
      await closeBy(commitDialog(page), "escape");
      await expect(discardConfirm(page)).toBeVisible();
      await settle(page);
      await expect(commitDialog(page)).toBeVisible();
      await expect(panel(page)).toBeVisible();
    });
  }

  // 「破棄して閉じる」で 2 つとも閉じ、編集中の変更を残してコミットボタンへフォーカスを戻し、次は空から始める（正常系）
  test("commit_discard_confirm", async ({ page }) => {
    // 準備
    const api = await open(page);
    await openCommit(page);
    await messageInput(page).fill("タグを修正する");
    await closeBy(commitDialog(page), "cancel_button");
    // 実行
    await discardConfirm(page).getByRole("button", { name: "破棄して閉じる" }).click();
    // 検証
    await expect(discardConfirm(page)).toHaveCount(0);
    await expect(commitDialog(page)).toHaveCount(0);
    await expect(commitButton(page)).toBeFocused();
    await expect(page.getByRole("button", { name: "レビュー中 1 件" })).toBeVisible();
    expect(api.commits).toHaveLength(0);
    await commitButton(page).click();
    await expect(messageInput(page)).toHaveValue("");
  });

  // コミットが失敗した後に開き直しても、説明を空から始める（異常系）
  test("commit_message_empty_after_failure", async ({ page }) => {
    // 準備
    await open(page, {
      commit: () => problem(422, { title: "EditsRejectedError", detail: "検査に合格しませんでした", errors: [] }) as CommitReply,
    });
    await openCommit(page);
    await messageInput(page).fill("タグを修正する");
    await commitDialog(page).getByRole("button", { name: "コミット", exact: true }).click();
    // 実行
    await panel(page).getByRole("button", { name: "再試行" }).click();
    // 検証
    await expect(messageInput(page)).toHaveValue("");
  });

  // 破棄の確認を開いたままブラウザの戻るを押すと、画面と一緒に確認も閉じる（正常系）
  test("commit_discard_closed_on_back", async ({ page }) => {
    // 準備（文書の画面からメタデータの画面へ移り、戻る先を文書の画面にする）
    await open(page, { url: `/${SOURCE}/_metadata?tab=tags` });
    await page.getByRole("link", { name: "docs/note/n1.yaml" }).click();
    await expect(page).toHaveURL(new RegExp(`/${SOURCE}/docs/note/n1\\.yaml`));
    await page.getByRole("banner").getByRole("link", { name: "メタデータ", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${SOURCE} のメタデータ`);
    await openCommit(page);
    await messageInput(page).fill("タグを修正する");
    await closeBy(commitDialog(page), "escape");
    await expect(discardConfirm(page)).toBeVisible();
    // 実行
    await page.goBack();
    // 検証
    await expect(page).toHaveURL(new RegExp(`/${SOURCE}/docs/note/n1\\.yaml`));
    await expect(discardConfirm(page)).toHaveCount(0);
    await expect(commitDialog(page)).toHaveCount(0);
  });
});

test.describe("project-index から受け取れない", () => {
  // メタデータの取得の 503 で接続先と理由と再読み込みを出す（異常系）
  test("project_index_unreachable", async ({ page }) => {
    await mockApi(page);
    await page.route(`**${METADATA_PATH}`, (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/problem+json",
        body: JSON.stringify(
          problem(503, {
            title: "ProjectIndexUnreachableError",
            projectIndex: { address: "http://127.0.0.1:8786", reason: "接続を拒否されました", kind: "unreachable" },
          }).body,
        ),
      }),
    );
    await page.goto(`/${SOURCE}/_metadata`);
    await expect(page.getByText("http://127.0.0.1:8786")).toBeVisible();
    await expect(page.getByText("接続を拒否されました")).toBeVisible();
    await expect(page.getByRole("button", { name: "再読み込み" })).toBeVisible();
  });

  // メタデータの取得の 503 の loading で、読み込み中の見出しと説明・理由・再読み込みを出す（異常系）
  test("project_index_loading", async ({ page }) => {
    // 準備・実行
    const reason = "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）";
    await openFailed(page, 503, {
      title: "ProjectIndexUnreachableError",
      projectIndex: { address: "http://127.0.0.1:8786", reason, kind: "loading" },
    });
    // 検証
    const alert = page.getByRole("alert", { name: "project-index が配信元を読み込み中です" });
    await expect(alert).toContainText("読み込みが終わると表示できます。しばらく待ってから、再読み込みしてください。");
    await expect(alert).toContainText(reason);
    await expect(alert.getByRole("button", { name: "再読み込み" })).toBeVisible();
  });
});

/** タグの n1 の値のセルで、`index` 文字目の直前の点（文字の間）の座標 */
const pointBefore = async (page: Page, index: number) =>
  tagCell(page).evaluate((cell, at) => {
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode();
    if (node === null) throw new Error("値の文字がありません");
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + 1, y: rect.top + rect.height / 2 };
  }, index);

test.describe("行の値の入力位置", () => {
  // 値の文字の間を押すと、その間に入力位置を配置する（正常系）
  test("row_value_caret_at_click", async ({ page }) => {
    await open(page, { url: `/${SOURCE}/_metadata?tab=tags` });
    const { x, y } = await pointBefore(page, 5);

    await page.mouse.click(x, y);

    const input = tagInput(page);
    await expect(input).toBeFocused();
    expect(await input.evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd])).toEqual([5, 5]);
  });

  // 値の右の余白を押すと末尾に入力位置を配置する（正常系）
  test("row_value_caret_at_right_space", async ({ page }) => {
    await open(page, { url: `/${SOURCE}/_metadata?tab=tags` });
    const box = await tagCell(page).boundingBox();
    if (box === null) throw new Error("値のセルが画面に出ていません");

    await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);

    const input = tagInput(page);
    await expect(input).toBeFocused();
    expect(await input.evaluate((element: HTMLInputElement) => element.selectionStart)).toBe("topic:a".length);
  });

  for (const key of ["Enter", "F2"]) {
    // 値のセルにフォーカスして Enter か F2 で始めると、末尾に入力位置を配置する（正常系）
    test(`row_value_caret_on_${key.toLowerCase()}`, async ({ page }) => {
      await open(page, { url: `/${SOURCE}/_metadata?tab=tags` });
      await tagCell(page).focus();

      await page.keyboard.press(key);

      const input = tagInput(page);
      await expect(input).toBeFocused();
      expect(await input.evaluate((element: HTMLInputElement) => element.selectionStart)).toBe("topic:a".length);
    });
  }
});

test.describe("本文の幅", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  // 種類の表を、画面の横幅から左右の余白を除いた幅（上限なし）で出す（正常系）
  test("table_width_without_cap", async ({ page }) => {
    await open(page);
    const main = await page.getByRole("main").boundingBox();
    const table = await kindTable(page, "用語集").boundingBox();
    if (main === null || table === null) throw new Error("本文か表が画面に出ていません");

    // 本文は画面の横幅いっぱいで、表は左右 1rem ずつの余白と表の枠線を除いた幅。72rem（1152px）の上限を超えて広がる
    expect(main.width).toBe(1920);
    expect(table.width).toBeGreaterThan(1152);
    expect(table.width).toBeGreaterThanOrEqual(1920 - 32 - 4);
    expect(table.width).toBeLessThanOrEqual(1920 - 32);
  });

  // 201 行目以降の切れ目の無い長い値は、セルの中で折り返して隣の列に重ねない（正常系）
  test("long_value_after_measured_rows", async ({ page }) => {
    // 準備
    const long = `docs/rule/${"r".repeat(600)}.yaml`;
    const rules = [...Array.from({ length: 200 }, (_, index) => `docs/rule/${String(index)}.yaml`), long];
    await open(page, { metadata: metadataResponse({ rules: editableRules(rules) }) });
    // 実行
    await page.getByRole("tab", { name: /rule-inject の索引/ }).click();
    const cell = kindTable(page, "rule-inject の索引").getByRole("gridcell", { name: long, exact: true });
    await cell.scrollIntoViewIfNeeded();
    // 検証
    const overflow = await cell.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  // 絞り込みの入力欄は 24rem までの幅にする（正常系）
  test("filter_width", async ({ page }) => {
    await open(page);
    const filter = await page.getByRole("searchbox", { name: "絞り込み" }).or(page.getByRole("textbox", { name: "絞り込み" })).boundingBox();
    if (filter === null) throw new Error("絞り込みの入力欄が画面に出ていません");

    expect(filter.width).toBeLessThanOrEqual(384);
  });
});

/** 用語集の行を `count` 件にしたメタデータ（画面全体を縦にスクロールさせる） */
const manyTerms = (count: number) => {
  const metadata = metadataResponse();
  const [terms] = metadata.kinds;
  if (terms === undefined) throw new Error("メタデータの応答に種類がありません");
  metadata.kinds[0] = {
    ...terms,
    rows: Array.from({ length: count }, (_, index) =>
      row(`term-${index}`, { name: `用語 ${index}`, aliases: [], description: `用語 ${index} の説明` }, { docKind: "terms", docPath: "glossary.yaml" }),
    ),
  };
  return metadata;
};

/** 画面を一番下までスクロールし、表の見出しの行の上端とトップバーの下端の差を返却する関数を返却する */
const headerGapAfterScroll = async (page: Page, table: ReturnType<typeof kindTable>) => {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  return async () => {
    const header = await table.locator("th").first().boundingBox();
    const topbar = await page.getByRole("banner").boundingBox();
    if (header === null || topbar === null) throw new Error("表の見出しの行かトップバーが画面に出ていません");
    return Math.abs(header.y - (topbar.y + topbar.height));
  };
};

test.describe("表の見出しの行の位置", () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    // 画面全体をスクロールした後も、種類の表の見出しの行をトップバーの下端に留める（正常系）
    test(`table_header_below_topbar_${viewport.width}`, async ({ page }) => {
      // 準備
      await page.setViewportSize(viewport);
      await open(page, { metadata: manyTerms(80) });
      const table = kindTable(page, "用語集");
      await expect(table.getByRole("gridcell", { name: "用語 79", exact: true })).toBeAttached();
      // 実行
      const gap = await headerGapAfterScroll(page, table);
      // 検証（mdmark はスクロールの後の描画で見出しの行を移すため、移るのを待つ）
      await expect.poll(gap).toBeLessThanOrEqual(1);
    });
  }
});

/** 用語集の表の `用語 {index}` の行 */
const termRow = (page: Page, index: number) => kindTable(page, "用語集").locator(`tr[data-key="term-${String(index)}"]`);

/** 下から出るパネルが動き終わり、下端が画面の下端に一致するまで待つ */
const waitPanelOpened = async (page: Page) => {
  await expect
    .poll(async () => { const box = await boxOf(panel(page)); return Math.abs(box.y + box.height - viewportOf(page).height); })
    .toBeLessThanOrEqual(0.5);
};

/** 用語 80 件の行のうち `deleted` の行を削除し、レビュー中のパネルを開き終わるまで待つ */
const openDeletedTerms = async (page: Page, deleted: number[]) => {
  await open(page, { metadata: manyTerms(80) });
  for (const index of deleted) await page.getByRole("button", { name: `用語 ${String(index)} を削除`, exact: true }).click();
  await page.getByRole("button", { name: `レビュー中 ${String(deleted.length)} 件` }).click();
  await waitPanelOpened(page);
};

/** パネルの変更の行へ移動する。低い画面ではボタンがパネルの見出しに隠れるため、キーで押す */
const locateTerm = async (page: Page, index: number) => {
  const button = locateButton(page, `用語集: 用語 ${String(index)}`);
  await button.press("Enter");
  await expect(termRow(page, index)).toHaveClass(/is-located/);
  await expect(button).toBeFocused();
};

/** トップバーの下に留めた見出しの行の下端と、画面の下に重なるパネルの上端 */
const visibleRange = async (page: Page) => {
  const topbar = await boxOf(page.getByRole("banner"));
  const header = await boxOf(kindTable(page, "用語集").locator("th").first());
  const { y: bottom } = await boxOf(panel(page));
  return { top: topbar.y + topbar.height + header.height, bottom };
};

/** 要素が、見出しの行の下端とパネルの上端の間からはみ出す長さ（収まっていれば 0 以下） */
const overflowOfRange = async (page: Page, target: Locator) => {
  const { top, bottom } = await visibleRange(page);
  const box = await boxOf(target);
  return Math.max(top - box.y, box.y + box.height - bottom);
};

const expectInRange = async (page: Page, target: Locator, message?: string) => {
  await expect.poll(() => overflowOfRange(page, target), message).toBeLessThanOrEqual(1);
};

/** 行の上端が画面の `y` の位置に来るまでスクロールする */
const scrollRowTo = async (page: Page, row: Locator, y: number) => {
  const box = await boxOf(row);
  await page.evaluate((top) => { window.scrollBy({ top, behavior: "instant" }); }, box.y - y);
  await expect.poll(async () => Math.abs((await boxOf(row)).y - y)).toBeLessThanOrEqual(1);
};

const scrollYOf = (page: Page) => page.evaluate(() => window.scrollY);

/** スクロールの処理が終わるまで、描画を 2 回待つ */
const waitFrames = (page: Page) =>
  page.evaluate(() => new Promise<void>((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve(); }); }); }));

/** 画面全体のスクロールの下端の余白 */
const scrollPaddingBottom = (page: Page) =>
  page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0);

const contentHeight = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight);

test.describe("画面の下に重なるパネルと変更の行へ移動", () => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 667, height: 375 },
  ]) {
    test.describe(`${String(viewport.width)}x${String(viewport.height)}`, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize(viewport);
      });

      // 中間の行・末尾の行へ下に移動した場合と、中間の行へ上に移動した場合に、行の全体を見出しの行とパネルの間に表示する（正常系）
      test("locate_row_above_panel", async ({ page }) => {
        await openDeletedTerms(page, [40, 79]);
        await page.evaluate(() => { window.scrollTo(0, 0); });
        for (const index of [40, 79, 40]) {
          await locateTerm(page, index);
          await expectInRange(page, termRow(page, index), `用語 ${String(index)}`);
        }
      });

      // 移動の前から画面内にありパネルに隠れている行を、パネルより上に表示する（正常系）
      test("locate_row_hidden_by_panel", async ({ page }) => {
        // 準備
        await openDeletedTerms(page, [40]);
        const row = termRow(page, 40);
        await scrollRowTo(page, row, viewport.height - (await boxOf(row)).height - 10);
        expect((await boxOf(row)).y).toBeGreaterThanOrEqual((await visibleRange(page)).bottom);
        // 実行・検証
        await locateTerm(page, 40);
        await expectInRange(page, row);
      });

      // 見出しの行の直下に全体が表示されている行へ移動しても、スクロールしない（正常系）
      test("locate_visible_row_without_scroll", async ({ page }) => {
        // 準備
        await openDeletedTerms(page, [40]);
        await scrollRowTo(page, termRow(page, 40), (await visibleRange(page)).top + 2);
        const before = await scrollYOf(page);
        // 実行
        await locateTerm(page, 40);
        await waitFrames(page);
        // 検証
        expect(await scrollYOf(page)).toBe(before);
      });

      for (const { name, extra } of [
        { name: "fits", extra: -20 },
        { name: "exceeds", extra: 200 },
      ]) {
        // 見出しの行とパネルの間に収まる高い行は全体を、収まらない行はその間を埋めて表示する（正常系）
        test(`locate_tall_row_${name}`, async ({ page }) => {
          // 準備
          await openDeletedTerms(page, [40]);
          const { top, bottom } = await visibleRange(page);
          await page.addStyleTag({ content: `tr[data-key="term-40"] > td { height: ${String(bottom - top + extra)}px; }` });
          const row = termRow(page, 40);
          await expect.poll(async () => (await boxOf(row)).height).toBeGreaterThan(bottom - top + extra - 2);
          await page.evaluate(() => { window.scrollTo(0, 0); });
          // 実行
          await locateTerm(page, 40);
          // 検証
          if (extra < 0) {
            await expectInRange(page, row);
            return;
          }
          await expect.poll(async () => (await boxOf(row)).y).toBeLessThanOrEqual(top + 1);
          await expect.poll(async () => { const box = await boxOf(row); return box.y + box.height; }).toBeGreaterThanOrEqual(bottom - 1);
        });
      }

      // 矢印キー・Tab で移ったセルとボタンを、見出しの行とパネルの間に表示する（正常系）
      test("focus_cell_above_panel", async ({ page }) => {
        await openDeletedTerms(page, [0]);
        await termCell(page, 40, 0).focus();
        await expectInRange(page, page.locator(":focus"), "focus");
        // 見出しの行の直下から上へ、パネルの直上から下へ移る
        await scrollRowTo(page, termRow(page, 40), (await visibleRange(page)).top + 2);
        for (const key of ["ArrowUp", "ArrowUp"]) {
          await page.keyboard.press(key);
          await expectInRange(page, page.locator(":focus"), key);
        }
        await expect(termCell(page, 38, 0)).toBeFocused();
        const { bottom } = await visibleRange(page);
        await scrollRowTo(page, termRow(page, 38), bottom - (await boxOf(termRow(page, 38))).height - 2);
        for (const key of ["ArrowDown", "ArrowDown", "Tab", "Tab", "Tab"]) {
          await page.keyboard.press(key);
          await expectInRange(page, page.locator(":focus"), key);
        }
        await expect(page.getByRole("button", { name: "用語 42 を削除", exact: true })).toBeFocused();
      });

      // 移動した後にパネルの中を Tab で移っても、表の位置を変えない（正常系）
      test("locate_kept_while_tabbing_in_panel", async ({ page }) => {
        await openDeletedTerms(page, [40, 79]);
        await locateTerm(page, 40);
        await expectInRange(page, termRow(page, 40));
        const before = await scrollYOf(page);
        const names = ["用語集: 用語 40 を元に戻す", "用語集: 用語 79 の行へ移動", "用語集: 用語 79 を元に戻す", "差分確認", "コミット"];
        for (const name of names) {
          await page.keyboard.press("Tab");
          await expect(panel(page).getByRole("button", { name, exact: true })).toBeFocused();
          await waitFrames(page);
          expect(await scrollYOf(page), name).toBe(before);
        }
      });
    });
  }

  // パネルを開いたまま画面の高さが変わると、余白をパネルの高さに合わせ、移動先の行をパネルより上に表示する（正常系）
  test("locate_after_panel_resized", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDeletedTerms(page, [40, 79]);
    const { height: before } = await boxOf(panel(page));
    await expect.poll(() => scrollPaddingBottom(page)).toBeCloseTo(before, 0);
    await page.setViewportSize({ width: 390, height: 1200 });
    await expect.poll(async () => (await boxOf(panel(page))).height).toBeGreaterThan(before);
    const { height: after } = await boxOf(panel(page));
    await expect.poll(() => scrollPaddingBottom(page)).toBeCloseTo(after, 0);
    await locateTerm(page, 79);
    await expectInRange(page, termRow(page, 79));
  });

  // 狭い幅でパネルを開いている間のみ、パネルの高さの分の余白と末尾の余地を確保する（正常系）
  test("bottom_space_only_while_panel_open", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, { metadata: manyTerms(80) });
    await expect(termRow(page, 79)).toBeAttached();
    const closed = await contentHeight(page);
    expect(await scrollPaddingBottom(page)).toBe(0);
    await page.getByRole("button", { name: "レビュー中", exact: true }).click();
    const { height } = await boxOf(panel(page));
    await expect.poll(() => scrollPaddingBottom(page)).toBeCloseTo(height, 0);
    await expect.poll(async () => Math.abs((await contentHeight(page)) - closed - height)).toBeLessThanOrEqual(1);
    await panel(page).getByRole("button", { name: "閉じる" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(() => scrollPaddingBottom(page)).toBe(0);
    await expect.poll(() => contentHeight(page)).toBe(closed);
  });

  // 幅 48rem 以上では、パネルを開いても余白と末尾の余地を確保しない（正常系）
  test("bottom_space_none_when_wide", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await open(page, { metadata: manyTerms(80) });
    await expect(termRow(page, 79)).toBeAttached();
    const closed = await contentHeight(page);
    await page.getByRole("button", { name: "レビュー中", exact: true }).click();
    await expect(panel(page)).toHaveAttribute("data-position", "right");
    await waitFrames(page);
    expect(await scrollPaddingBottom(page)).toBe(0);
    expect(await contentHeight(page)).toBe(closed);
  });
});

test.describe("狭い幅とアクセシビリティ", () => {
  // 狭い幅で種類のタブを折り返さず、タブの行の高さをタブ 1 つ分に収める（正常系）
  test("kind_tabs_single_row", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    const list = await page.getByRole("tablist").boundingBox();
    const tab = await page.getByRole("tab", { name: /用語集/ }).boundingBox();
    if (list === null || tab === null) throw new Error("種類のタブが画面に出ていません");

    expect(Math.abs(list.height - tab.height)).toBeLessThanOrEqual(1);
  });

  // 狭い幅で行に収まらない種類を選んで開くと、そのタブをタブの行の中の見える位置へ移す（正常系）
  test("selected_kind_tab_in_view", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, { url: `/${SOURCE}/_metadata?tab=files` });
    const tab = page.getByRole("tab", { name: /管理用の YAML/, selected: true });
    await expect(tab).toBeVisible();

    const list = await page.getByRole("tablist").boundingBox();
    const box = await tab.boundingBox();
    if (list === null || box === null) throw new Error("種類のタブが画面に出ていません");
    expect(box.x).toBeGreaterThanOrEqual(list.x - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(list.x + list.width + 1);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  // 狭い幅で画面を横にスクロールさせず、表の領域だけを横にスクロールする（正常系）
  test("narrow_viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  // 表とレビュー中のパネルを開いた画面に axe の違反が無い（正常系）
  test("axe", async ({ page }) => {
    await open(page);
    await editTag(page, "topic:b");
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    await expect(panel(page)).toBeVisible();
    // パネルの開くアニメーションの途中の色で判定しない
    // スクロールに連動するアニメーション（表の見出しの影）は常に running のため、時間で進むアニメーションだけを待つ
    await page.waitForFunction(() =>
      document
        .getAnimations()
        .every((animation) => !(animation.timeline instanceof DocumentTimeline) || animation.playState !== "running"),
    );
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(result.violations.map((violation) => violation.id)).toEqual([]);
  });
});

/** 文書の本文の変更 1 件をブラウザのタブの編集中の変更に入れる */
const seedBodyEdit = async (page: Page, path: string, before: string, value: string) => {
  const edit = {
    key: `body:rule-sample:${path}`,
    kind: "body",
    op: "update",
    docId: "rule-sample",
    docKind: "rule",
    expectedVersion: "a1b2c3",
    docPath: "docs/rule/rule-sample.yaml",
    values: { [path]: value },
    before: { [path]: before },
    label: `${path === "@file" ? "ファイル全体" : "説明"}（docs/rule/rule-sample.yaml）`,
  };
  await page.addInitScript((stored) => {
    window.sessionStorage.setItem("dev-docs:v2:shared:pending-edits", stored);
  }, JSON.stringify({ state: { bySource: { [SOURCE]: [edit] }, baseCommitBySource: { [SOURCE]: BASE_COMMIT } }, version: 2 }));
};

test.describe("文書の本文の変更", () => {
  // 本文の変更の行は `{項目の名前}（{文書のパス}）` を出し、押すとその文書を編集の表示で開いてパネルを開いたままにする（正常系）
  test("locate_body_edit", async ({ page }) => {
    await seedBodyEdit(page, "description", "本文を編集する決まり", "修正後の説明");
    await open(page);
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    const row = panel(page).getByRole("button", { name: "説明（docs/rule/rule-sample.yaml） の行へ移動" });
    await expect(row).toContainText("本文を編集する決まり → 修正後の説明");
    await row.click();
    await expect(page).toHaveURL(/\/sample\/docs\/rule\/rule-sample\.yaml\?.*edit=fields/);
    await expect(panel(page)).toBeVisible();
  });

  // ファイル全体の変更の行は `edit=file` で開く（正常系）
  test("locate_whole_file_edit", async ({ page }) => {
    await seedBodyEdit(page, "@file", "id: rule-sample\n", "id: rule-sample\nname: 修正後\n");
    await open(page);
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    await panel(page).getByRole("button", { name: "ファイル全体（docs/rule/rule-sample.yaml） の行へ移動" }).click();
    await expect(page).toHaveURL(/\/sample\/docs\/rule\/rule-sample\.yaml\?.*edit=file/);
  });

  // 「最新の内容で続ける」で、本文の変更は文書を再取得し、変更前の値と食い違えば取り消す（異常系）
  test("restart_with_body_edit", async ({ page }) => {
    await seedBodyEdit(page, "description", "本文を編集する決まり", "修正後の説明");
    const api = await open(page, {
      commit: () =>
        problem(409, { title: "BaseCommitUnusableError", detail: "編集を始めたときのコミットがありません", errors: [] }) as CommitReply,
    });
    const documents: string[] = [];
    await page.route("**/_api/sources/sample/docs/**", async (route) => {
      documents.push(decodeURIComponent(new URL(route.request().url()).pathname));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          source: SOURCE,
          ref: "develop",
          path: "docs/rule/rule-sample",
          markdown: "# 文書の編集",
          edit: {
            docId: "rule-sample",
            kind: "rule",
            filePath: "docs/rule/rule-sample.yaml",
            version: "b2c3d4",
            baseCommit: LATEST_COMMIT,
            language: "yaml",
            source: "id: rule-sample\n",
            blocks: [{ path: "description", label: "説明", type: "string", value: "ほかの変更の説明", markdown: "ほかの変更の説明", options: null, columns: null }],
            titleBlock: null,
          },
        }),
      });
    });
    await page.getByRole("button", { name: "レビュー中 1 件" }).click();
    await commitFromPanel(page, "説明を修正する");
    await panel(page).getByRole("button", { name: "最新の内容で続ける" }).click();
    const dropped = panel(page).getByRole("status");
    await expect(dropped).toContainText("最新の内容と食い違うため、次の変更を取り消しました");
    await expect(dropped).toContainText("説明（docs/rule/rule-sample.yaml）");
    expect(documents.some((path) => path.endsWith("/docs/docs/rule/rule-sample.yaml"))).toBe(true);
    expect(api.commits[0]?.["edits"]).toMatchObject([{ kind: "body", values: { description: "修正後の説明" } }]);
  });
});

test.describe("絞り込みの URL", () => {
  // 絞り込みの文字を URL の `q` に保ち、開き直しても同じ絞り込みで始める（正常系）
  test("filter_query_in_url", async ({ page }) => {
    await open(page, { url: `/${SOURCE}/_metadata?q=${encodeURIComponent("旧称")}` });
    const input = page.getByLabel("絞り込み");
    await expect(input).toHaveValue("旧称");
    const table = kindTable(page, "用語集");
    await expect(table).toContainText("旧称");
    await expect(table).not.toContainText("フォルダ");

    await input.fill("配信元");

    await expect(page).toHaveURL(/[?&]q=%E9%85%8D%E4%BF%A1%E5%85%83/);
    await expect(table).toContainText("配信元");
  });
});

test.describe("トップバーの明暗", () => {
  // `colorSchemeToggle` で明暗を OS に従う → ライト → ダーク → OS に従うの順で切り替え、ブラウザに保存する（正常系）
  test("topbar_color_scheme_toggle", async ({ page }) => {
    // 準備（OS の明暗をダークにして、OS に従う状態とライト・ダークに固定した状態を区別する）
    await page.emulateMedia({ colorScheme: "dark" });
    await open(page);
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
});

test.describe("検索とショートカットの一覧", () => {
  // トップバーの検索のボタンと `Control+K` で検索のダイアログ、`Shift+/` でショートカットの一覧を開く（正常系）
  test("search_and_shortcut_dialogs", async ({ page }) => {
    await open(page);
    const search = page.getByRole("dialog").filter({ has: page.getByPlaceholder("文書を検索") });

    await page.getByRole("button", { name: "検索 Ctrl K" }).click();
    await expect(search).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(search).toBeHidden();

    await page.keyboard.press("Control+k");
    await expect(search).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(search).toBeHidden();

    await page.keyboard.press("Shift+/");
    await expect(page.getByRole("dialog", { name: "キーボードのショートカット" })).toBeVisible();
  });
});

test.describe("レビュー中のパネルを閉じる", () => {
  // トップバーのボタンのツールチップが出ていても、Esc 1 回でパネルを閉じる（正常系）
  test("pending_panel_close_with_tooltip", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await open(page);
    const button = page.getByRole("button", { name: "レビュー中", exact: true });
    await button.click();
    await expect(panel(page)).toBeVisible();
    await expect(page.getByRole("tooltip", { name: "レビュー中" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(button).toBeFocused();
  });
});

test.describe("離脱の警告", () => {
  // 編集中の変更があるときは、タブを閉じる前にブラウザの確認を出す（正常系）
  test("leave_guard_on_unload", async ({ page }) => {
    await seedBodyEdit(page, "description", "本文を編集する決まり", "修正後の説明");
    await open(page);
    await page.getByLabel("絞り込み").click();
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.type());
      void dialog.dismiss();
    });

    await page.close({ runBeforeUnload: true });

    await expect.poll(() => dialogs).toContain("beforeunload");
  });
});

test.describe("行の削除のツールチップ", () => {
  // アイコンだけの行の削除のボタンにポインタを合わせると、読み上げ名と同じ文言のツールチップを出す（正常系）
  test("delete_button_tooltip", async ({ page }) => {
    await open(page);
    const button = page.getByRole("button", { name: /^用語 配信元 .*を削除$|配信元 を削除$/ }).first();

    await button.hover();

    await expect(page.getByText(await button.getAttribute("aria-label") ?? "", { exact: true }).last()).toBeVisible();
  });
});

test.describe("CSS の応答が遅れた場合の列幅", () => {
  // 種類の表の列幅が、CSS の応答が JS より遅れても、遅れが無い場合と同じになる（正常系）
  test("table_widths_when_stylesheet_delayed", async ({ page }) => {
    // 準備
    await open(page);
    const table = kindTable(page, "用語集");
    await expect(table).toContainText("旧称");
    const expected = await columnWidths(table);
    const stylesheet = await holdStylesheet(page);
    // 実行
    await page.reload({ waitUntil: "commit" });
    await stylesheet.release();
    // 検証
    await expect(table).toContainText("旧称");
    expect(await columnWidths(table)).toEqual(expected);
  });
});

test.describe("表の部品の読み込みの失敗", () => {
  const alertOf = (page: Page) => page.getByRole("tabpanel").getByRole("alert");
  const openWithoutTable = (page: Page) => open(page);

  // CSS の応答が無いまま上限が過ぎると、原因に上限の秒数と設定のキーを出す（異常系）
  test("table_load_failed_when_no_response", async ({ page }) => {
    // 準備
    await page.clock.install();
    await mockApi(page);
    await page.route(`**${METADATA_PATH}*`, (route) => route.fulfill({ json: metadataResponse() }));
    const stylesheet = await holdStylesheet(page);
    // 実行（CSS の応答を保留している間は画面の読み込みが終わらないため、読み込みの完了を待たずに開く）
    await page.goto(`/${SOURCE}/_metadata`, { waitUntil: "commit" });
    await stylesheet.requested;
    await page.clock.fastForward(15_000);
    // 検証
    await expectLoadTimedOut(alertOf(page), "css", 15);
  });

  for (const file of ["css", "js"] as const) {
    // 表の代わりに警告を出し、「再読み込み」で画面を再読み込みして表を描く（異常系）
    test(`table_load_failed_${file}`, async ({ page }) => {
      // 準備
      const mdmark = await failMdmarkFile(page, file);
      // 実行
      await openWithoutTable(page);
      // 検証
      await expectLoadFailedAlert(alertOf(page), "表を表示できませんでした", file);
      await expect(page.getByRole("grid")).toHaveCount(0);
      // 実行（再読み込み）
      mdmark.recover();
      await alertOf(page).getByRole("button", { name: "再読み込み" }).click();
      // 検証（再読み込み）
      await expect(page.getByRole("grid")).toBeVisible();
      await expect(alertOf(page)).toHaveCount(0);
    });
  }

  // スマホ幅でも、長い URL を持つ原因が横にはみ出さない（異常系）
  test("table_load_failed_when_narrow", async ({ page }) => {
    // 準備
    await page.setViewportSize({ width: 390, height: 844 });
    await failMdmarkFile(page, "css");
    // 実行
    await openWithoutTable(page);
    // 検証
    await expectLoadFailedAlert(alertOf(page), "表を表示できませんでした", "css");
    const box = await boxOf(alertOf(page));
    expect(box.x + box.width).toBeLessThanOrEqual(viewportOf(page).width);
    expect(await alertOf(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  });

  // 印刷では、見出し・説明・原因を出力し、「再読み込み」を出力しない（正常系）
  test("table_load_failed_print", async ({ page }) => {
    // 準備
    await failMdmarkFile(page, "css");
    await openWithoutTable(page);
    await expectLoadFailedAlert(alertOf(page), "表を表示できませんでした", "css");
    // 実行
    await page.emulateMedia({ media: "print" });
    // 検証
    await expectLoadFailedPrinted(alertOf(page), "表を表示できませんでした");
  });

  for (const file of ["css", "js"] as const) {
    // 別の種類のタブに切り替えると再取得し、失敗しない場合と同じ列幅の表を描いて、元のタブも表に戻す（正常系）
    test(`table_load_failed_recovered_by_tab_${file}`, async ({ page }) => {
      // 準備
      await open(page);
      const terms = kindTable(page, "用語集");
      const tags = kindTable(page, "タグ");
      const selectTab = (name: RegExp) => page.getByRole("tab", { name }).click();
      await expect(terms).toContainText("旧称");
      const expectedTerms = await columnWidths(terms);
      await selectTab(/^タグ/);
      await expect(tags).toContainText("topic:a");
      const expectedTags = await columnWidths(tags);
      const mdmark = await failMdmarkFile(page, file);
      await page.goto(`/${SOURCE}/_metadata`);
      await expectLoadFailedAlert(alertOf(page), "表を表示できませんでした", file);
      mdmark.recover();
      // 実行
      await selectTab(/^タグ/);
      // 検証
      await expect(tags).toContainText("topic:a");
      expect(await columnWidths(tags)).toEqual(expectedTags);
      await expect(alertOf(page)).toHaveCount(0);
      await selectTab(/用語集/);
      await expect(terms).toContainText("旧称");
      expect(await columnWidths(terms)).toEqual(expectedTerms);
      await expect(alertOf(page)).toHaveCount(0);
    });
  }
});
