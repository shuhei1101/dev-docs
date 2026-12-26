import type { Page } from "@playwright/test";

import { boxOf, viewportOf } from "./support/geometry";
import { axeViolations, openStory } from "./support/storybook";
import { expect, test } from "./support/test";

const bar = (page: Page) => page.getByRole("banner");

const noHorizontalScroll = (page: Page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );

const LONG_BRANCH = "feat/screen/metadata-only-kinds-and-excluded-docs";

const LONG_SOURCE = "mindstella-nandemo-kaiwa-74ba1a";

/** 配信元・リビジョンのメニューの高さの上限（px） */
const MENU_MAX_HEIGHT = 384;

/** 明暗のボタンの読み上げ名（今の明暗と押した後の明暗） */
const SCHEME_LABEL = {
  auto: "明暗: OS に従う（押すとライト）",
  light: "明暗: ライト（押すとダーク）",
  dark: "明暗: ダーク（押すと OS に従う）",
} as const;

/** 操作をまとめたメニューを開くボタン */
const overflowButton = (page: Page) => bar(page).getByRole("button", { name: /^その他の操作/ });

/** 操作をまとめたメニューを開くボタンの、編集中の変更があることを示す点 */
const overflowDot = (page: Page) => overflowButton(page).locator(".mantine-Indicator-indicator");

/** トップバーに表示している全てのボタンとリンクが、画面の中に収まることを確認する */
const expectAllActionsInViewport = async (page: Page) => {
  const actions = bar(page).getByRole("button").or(bar(page).getByRole("link"));
  await expect(actions.first()).toBeVisible();
  for (const action of await actions.all()) await expect(action).toBeInViewport({ ratio: 1 });
};

/** メニューを開いたボタンの幅以上で、画面の中に収まり、項目を全て 1 行で出すことを確認する */
const expectMenuFitsOnOneLine = async (page: Page, buttonName: RegExp) => {
  const button = bar(page).getByRole("button", { name: buttonName });
  await button.click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  // 開くときの拡大の動きが終わってから寸法を測る
  await menu.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)),
  );
  const menuBox = await boxOf(menu);
  // 幅は整数の px に丸めて描かれるため、端数の 1px は許容する
  expect(menuBox.width).toBeGreaterThanOrEqual((await boxOf(button)).width - 1);
  expect(menuBox.x).toBeGreaterThanOrEqual(0);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(viewportOf(page).width);
  // 高さの上限（384px）を超える項目はメニューの中でスクロールする
  expect(menuBox.height).toBeLessThanOrEqual(MENU_MAX_HEIGHT + 1);
  const heights = await page
    .getByRole("menuitem")
    .evaluateAll((items) =>
      items
        .filter((item) => item.querySelector("svg") === null)
        .map((item) => Math.round(item.getBoundingClientRect().height)),
    );
  expect(new Set(heights).size).toBe(1);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
};

test.describe("DocView", () => {
  // 文書の画面。配信元 3 件・リビジョン・コメント 2 件を出す（正常系）
  test("doc_view", async ({ page }) => {
    // 準備・実行
    await openStory(page, "layout-topbar--doc-view");
    // 検証
    await expect(bar(page).getByRole("button", { name: "配信元を切り替える。今は sample" })).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "リビジョンを切り替える。今は develop" })).toBeVisible();
    const search = bar(page).getByRole("button", { name: "検索 Ctrl K" });
    await expect(search).toHaveAttribute("aria-keyshortcuts", "Control+K /");
    await expect(search.locator("kbd")).toHaveText("Ctrl K");
    const comment = bar(page).getByRole("button", { name: "コメント 2 件" });
    await expect(comment).toContainText("2");
    await expect(bar(page).getByLabel("設定", { exact: true })).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "文書の一覧を開く" })).toBeHidden();
    expect(await axeViolations(page)).toEqual([]);
  });

  // 配信元のメニューに 3 件を並べ、書き込み権限を添えて今の項目に aria-current を付ける（正常系）
  test("doc_view_source_menu", async ({ page }) => {
    await openStory(page, "layout-topbar--doc-view");
    await bar(page).getByRole("button", { name: /配信元を切り替える/ }).click();
    const items = page.getByRole("menuitem");
    await expect(items).toHaveCount(3);
    await expect(items.filter({ hasText: "sample" })).toContainText("読み書き");
    await expect(items.filter({ hasText: "knowledge" })).toContainText("読み取りだけ");
    await expect(items.filter({ hasText: "sample" })).toHaveAttribute("aria-current", "true");
  });

  // リビジョンのメニューにブランチ・タグ・最近の commit・比較を並べる（正常系）
  test("doc_view_ref_menu", async ({ page }) => {
    await openStory(page, "layout-topbar--doc-view");
    await bar(page).getByRole("button", { name: /リビジョンを切り替える/ }).click();
    await expect(page.getByRole("menuitem", { name: "develop" })).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("menuitem", { name: "feat/frontend/react-spa" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "v0.1.0" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /8b1d4e0/ })).toContainText("docs: 文書を追加");
    await expect(page.getByRole("menuitem", { name: "別のリビジョンと比較" })).toBeVisible();
  });

  // メニューをキーボードだけで開閉し、Esc で閉じてボタンへフォーカスを戻す（正常系）
  test("doc_view_menu_keyboard", async ({ page }) => {
    await openStory(page, "layout-topbar--doc-view");
    const button = bar(page).getByRole("button", { name: /配信元を切り替える/ });
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(button).toBeFocused();
  });
});

test.describe("DocViewNarrow", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // 場所の幅が 48rem 未満。サイドバーを開くボタンを出し、リビジョンと画面名をアイコンだけにする（正常系）
  test("doc_view_narrow", async ({ page }) => {
    await openStory(page, "layout-topbar--doc-view-narrow");
    await expect(bar(page).getByRole("button", { name: "文書の一覧を開く" })).toBeVisible();
    await expect(bar(page).getByText("dev-docs", { exact: true })).not.toBeInViewport();
    await expect(bar(page).getByText("develop", { exact: true })).toBeHidden();
    await expect(bar(page).getByRole("button", { name: /リビジョンを切り替える/ })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await axeViolations(page)).toEqual([]);
  });

  // 幅 420px 未満では、メタデータ・レビュー中・設定・明暗のボタンを出さず、「その他の操作」のボタンを出す（正常系）
  test("doc_view_narrow_collapsed", async ({ page }) => {
    // 準備・実行
    await openStory(page, "layout-topbar--doc-view-narrow");
    // 検証
    await expect(overflowButton(page)).toBeVisible();
    await expect(overflowButton(page)).toHaveAttribute("aria-haspopup", "menu");
    await expect(overflowButton(page)).toHaveAttribute("aria-expanded", "false");
    for (const name of [/^メタデータ/, /^レビュー中/, /^設定/, /^明暗: /])
      await expect(bar(page).getByRole("button", { name }).or(bar(page).getByRole("link", { name }))).toHaveCount(0);
    await expect(bar(page).getByRole("button", { name: /^検索/ })).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "コメント 2 件" })).toBeVisible();
  });

  for (const [width, collapsed] of [
    [419, true],
    [420, false],
  ] as const) {
    // 画面の幅が 420px 未満の場合のみ、操作をメニューへまとめる（正常系）
    test(`doc_view_collapsed_boundary_${String(width)}`, async ({ page }) => {
      // 準備
      await page.setViewportSize({ width, height: 844 });
      // 実行
      await openStory(page, "layout-topbar--doc-view-narrow");
      // 検証
      await expect(bar(page).getByRole("button", { name: /^検索/ })).toBeVisible();
      await expect(overflowButton(page)).toBeVisible({ visible: collapsed });
      await expect(bar(page).getByRole("button", { name: /^明暗: /, includeHidden: true })).toBeVisible({ visible: !collapsed });
    });
  }

  for (const trigger of ["hover", "focus"] as const) {
    // 「その他の操作」のボタンの名前を、ホバーとフォーカスのどちらでもツールチップに出す（正常系）
    test(`doc_view_overflow_tooltip_${trigger}`, async ({ page }) => {
      // 準備
      await openStory(page, "layout-topbar--doc-view-narrow");
      // 実行
      if (trigger === "hover") await overflowButton(page).hover();
      else {
        await bar(page).getByRole("button", { name: /^コメント/ }).focus();
        await page.keyboard.press("Tab");
        await expect(overflowButton(page)).toBeFocused();
      }
      // 検証
      await expect(page.getByRole("tooltip", { name: "その他の操作" })).toBeVisible();
    });
  }
});

test.describe("DocViewNoComments", () => {
  // コメントが 0 件で、件数を出さない（正常系）
  test("doc_view_no_comments", async ({ page }) => {
    await openStory(page, "layout-topbar--doc-view-no-comments");
    const comment = bar(page).getByRole("button", { name: "コメント 0 件" });
    await expect(comment).toBeVisible();
    await expect(comment).not.toContainText("0");
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("NonGitSource", () => {
  // Git 管理外の配信元。リビジョンのボタンを出さない（正常系）
  test("non_git_source", async ({ page }) => {
    await openStory(page, "layout-topbar--non-git-source");
    await expect(bar(page).getByRole("button", { name: "配信元を切り替える。今は notes" })).toBeVisible();
    await expect(bar(page).getByRole("button", { name: /リビジョンを切り替える/ })).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("Settings", () => {
  // 設定画面。画面名と明暗のボタンだけを出す（正常系）
  test("settings", async ({ page }) => {
    await openStory(page, "layout-topbar--settings");
    await expect(bar(page).getByRole("button")).toHaveCount(1);
    await expect(bar(page).getByRole("button", { name: /^明暗: / })).toBeVisible();
    await expect(bar(page).getByText("設定", { exact: true })).toBeVisible();
    await expect(bar(page).getByRole("link", { name: "dev-docs" })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("NotFound", () => {
  // 見つからない画面。コメントを出さない（正常系）
  test("not_found", async ({ page }) => {
    await openStory(page, "layout-topbar--not-found");
    await expect(bar(page).getByRole("button", { name: /^コメント/ })).toHaveCount(0);
    await expect(bar(page).getByRole("button", { name: /配信元を切り替える/ })).toBeVisible();
    await expect(bar(page).getByRole("button", { name: /リビジョンを切り替える/ })).toBeVisible();
    await expect(bar(page).getByRole("button", { name: /^検索/ })).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "文書の一覧を開く" })).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("NotFoundNarrow", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // 見つからない画面を幅 48rem 未満の場所に配置する（正常系）
  test("not_found_narrow", async ({ page }) => {
    await openStory(page, "layout-topbar--not-found-narrow");
    await expect(bar(page).getByRole("button", { name: "文書の一覧を開く" })).toHaveCount(0);
    await expect(bar(page).getByRole("button", { name: /^検索/ })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("NotFoundWithoutSource", () => {
  // 無い配信元を開いた見つからない画面。配信元のボタンに今の配信元を出さず、リビジョンのボタンを出さない（正常系）
  test("not_found_without_source", async ({ page }) => {
    await openStory(page, "layout-topbar--not-found-without-source");
    const source = bar(page).getByRole("button", { name: "配信元を切り替える" });
    await expect(source).toBeVisible();
    await expect(source).toContainText("配信元");
    await expect(bar(page).getByRole("button", { name: /リビジョンを切り替える/ })).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("AutoScheme", () => {
  // 明暗が OS に従う状態。明暗のボタンの読み上げ名とツールチップに今の明暗と押した後の明暗を出す（正常系）
  test("auto_scheme", async ({ page }) => {
    await openStory(page, "layout-topbar--auto-scheme");
    const toggle = bar(page).getByRole("button", { name: SCHEME_LABEL.auto });
    await expect(toggle).toBeVisible();
    await toggle.hover();
    await expect(page.getByRole("tooltip")).toHaveText(SCHEME_LABEL.auto);
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("LightScheme", () => {
  // 明暗をライトに固定した状態（正常系）
  test("light_scheme", async ({ page }) => {
    await openStory(page, "layout-topbar--light-scheme");
    await expect(bar(page).getByRole("button", { name: SCHEME_LABEL.light })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("DarkScheme", () => {
  // 明暗をダークに固定した状態（正常系）
  test("dark_scheme", async ({ page }) => {
    await openStory(page, "layout-topbar--dark-scheme");
    await expect(bar(page).getByRole("button", { name: SCHEME_LABEL.dark })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("LongItems", () => {
  // 長い配信元の ID・ブランチ名・commit の題名を、ボタンの幅以上の中身の幅のメニューに 1 行で出す（正常系）
  test("long_items", async ({ page }) => {
    await openStory(page, "layout-topbar--long-items");
    await expectMenuFitsOnOneLine(page, /配信元を切り替える/);
    await expectMenuFitsOnOneLine(page, /リビジョンを切り替える/);
    await bar(page).getByRole("button", { name: /リビジョンを切り替える/ }).click();
    await expect(page.getByRole("menuitem", { name: LONG_BRANCH }).getByTitle(LONG_BRANCH)).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("LongItemsNarrow", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // 幅 48rem 未満の場所でも、メニューを画面の幅に収めて項目を 1 行で出す。配信元のボタンだけが縮み、ID を省略して全文を読み上げ名に出す（正常系）
  test("long_items_narrow", async ({ page }) => {
    await openStory(page, "layout-topbar--long-items-narrow");
    const source = bar(page).getByRole("button", { name: `配信元を切り替える。今は ${LONG_SOURCE}` });
    const truncated = await source
      .getByText(LONG_SOURCE, { exact: true })
      .evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(truncated).toBe(true);
    await expect(overflowButton(page)).toBeInViewport({ ratio: 1 });
    await expectMenuFitsOnOneLine(page, /配信元を切り替える/);
    await expectMenuFitsOnOneLine(page, /リビジョンを切り替える/);
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("DocViewWithPendingEdits", () => {
  // 文書の画面で、編集中の変更が 3 件ある。レビュー中のボタンに件数を出す（正常系）
  test("doc_view_with_pending_edits", async ({ page }) => {
    await openStory(page, "layout-topbar--doc-view-with-pending-edits");
    const pending = bar(page).getByRole("button", { name: "レビュー中 3 件" });
    await expect(pending).toContainText("3");
    await expect(bar(page).getByLabel("メタデータ", { exact: true })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("DocViewWithPendingEditsNarrow", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // コメントの件数をボタンに、編集中の変更があることを「その他の操作」のボタンの点と読み上げ名に出し、横にはみ出さない（正常系）
  test("doc_view_with_pending_edits_narrow", async ({ page }) => {
    await openStory(page, "layout-topbar--doc-view-with-pending-edits-narrow");
    await expect(bar(page).getByRole("button", { name: "コメント 2 件" })).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "その他の操作。レビュー中 3 件", exact: true })).toBeInViewport({ ratio: 1 });
    await expect(overflowDot(page)).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await axeViolations(page)).toEqual([]);
  });

  // 幅 420px 以上 48rem 未満では、コメントと編集中の変更の件数を両方並べる（正常系）
  test("doc_view_with_pending_edits_side_by_side", async ({ page }) => {
    // 準備
    await page.setViewportSize({ width: 420, height: 844 });
    // 実行
    await openStory(page, "layout-topbar--doc-view-with-pending-edits-narrow");
    // 検証
    await expect(bar(page).getByRole("button", { name: "コメント 2 件" })).toContainText("2");
    await expect(bar(page).getByRole("button", { name: "レビュー中 3 件", exact: true })).toContainText("3");
    await expect(overflowButton(page)).toHaveCount(0);
  });
});

test.describe("Metadata", () => {
  // メタデータの画面。メタデータのボタンを今の画面にし、レビュー中の件数を出す（正常系）
  test("metadata", async ({ page }) => {
    await openStory(page, "layout-topbar--metadata");
    await expect(bar(page).getByLabel("メタデータ", { exact: true })).toHaveAttribute("aria-current", "page");
    await expect(bar(page).getByRole("button", { name: "レビュー中 3 件" })).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "検索 Ctrl K" })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("MetadataNarrow", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // 幅 md（62em）未満。メタデータとレビュー中のボタンをアイコンと件数だけにする（正常系）
  test("metadata_narrow", async ({ page }) => {
    await openStory(page, "layout-topbar--metadata-narrow");
    await expect(bar(page).getByText("メタデータ", { exact: true })).toBeHidden();
    await expect(bar(page).getByRole("button", { name: "レビュー中 3 件" })).toContainText("3");
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("OverflowMenu", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  // まとめたメニューを開いた状態。編集中の変更の点をボタンに、件数を `レビュー中` の項目に出し、項目を決めた順で並べる（正常系）
  test("overflow_menu", async ({ page }) => {
    // 準備・実行（ストーリーがメニューを開く）
    await openStory(page, "layout-topbar--overflow-menu");
    // 検証
    const menu = page.getByRole("menu", { name: "その他の操作。レビュー中 3 件" });
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(overflowButton(page)).toHaveAttribute("aria-expanded", "true");
    await expect(overflowButton(page)).toHaveAttribute("aria-controls", (await menu.getAttribute("id")) ?? "");
    await expect(overflowDot(page)).toBeVisible();
    const items = menu.getByRole("menuitem");
    await expect(items).toHaveCount(4);
    await expect(items.nth(0)).toHaveAccessibleName("メタデータ");
    await expect(items.nth(1)).toHaveAccessibleName("レビュー中 3 件");
    await expect(items.nth(1)).toContainText("3");
    await expect(items.nth(2)).toHaveAccessibleName("設定");
    await expect(items.nth(3)).toHaveAccessibleName(SCHEME_LABEL.auto);
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await axeViolations(page)).toEqual([]);
  });

  // メニューをキーボードのみで開閉し、矢印キーで項目を移り、Esc で閉じてボタンへフォーカスを戻す（正常系）
  test("overflow_menu_keyboard", async ({ page }) => {
    // 準備
    await openStory(page, "layout-topbar--overflow-menu");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    // 実行・検証
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(overflowButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "メタデータ" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "レビュー中 3 件" })).toBeFocused();
  });

  // `レビュー中` の項目を押すと、メニューを閉じ、フォーカスを「その他の操作」のボタンへ移す（正常系）
  test("overflow_menu_pending_focus", async ({ page }) => {
    // 準備
    await openStory(page, "layout-topbar--overflow-menu");
    // 実行
    await page.getByRole("menuitem", { name: "レビュー中 3 件" }).click();
    // 検証
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(overflowButton(page)).toBeFocused();
  });

  // 明暗の項目を押しても、メニューを閉じない（正常系）
  test("overflow_menu_kept_on_scheme", async ({ page }) => {
    // 準備
    await openStory(page, "layout-topbar--overflow-menu");
    const item = page.getByRole("menuitem", { name: SCHEME_LABEL.auto });
    // 実行
    await item.click();
    // 検証（閉じる動きが終わる時間を待っても残る）
    await page.waitForTimeout(500);
    await expect(item).toBeVisible();
  });
});

test.describe("OverflowMenuEmpty", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  // 編集中の変更が 0 件のとき、ボタンの点と `レビュー中` の項目の件数を出さない（正常系）
  test("overflow_menu_empty", async ({ page }) => {
    // 準備・実行
    await openStory(page, "layout-topbar--overflow-menu-empty");
    // 検証
    await expect(page.getByRole("menu", { name: "その他の操作", exact: true })).toBeVisible();
    await expect(overflowDot(page)).toHaveCount(0);
    const pending = page.getByRole("menuitem", { name: "レビュー中", exact: true });
    await expect(pending).toHaveText("レビュー中");
    await expect(bar(page).getByRole("button", { name: "コメント 0 件" })).toHaveText("");
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("OverflowMenuMany", () => {
  test.use({ viewport: { width: 320, height: 568 } });

  // 件数が 3 桁で、長い配信元の ID とリビジョンを持つ場合も、全てのボタンとメニューを画面の中に収める（正常系）
  test("overflow_menu_many", async ({ page }) => {
    // 準備・実行
    await openStory(page, "layout-topbar--overflow-menu-many");
    // 検証
    await expect(page.getByRole("menu")).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("menuitem", { name: "レビュー中 500 件" })).toContainText("500");
    await expect(bar(page).getByRole("button", { name: "コメント 500 件" })).toContainText("500");
    await expectAllActionsInViewport(page);
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("狭い幅で全ての操作を画面の中に収める", () => {
  for (const width of [320, 360, 390]) {
    for (const count of [0, 3, 12, 120]) {
      // 文書の画面で、件数の桁数によらず、全てのボタンが画面の中に収まる（正常系）
      test(`actions_in_viewport_doc_view_${String(width)}_${String(count)}`, async ({ page }) => {
        // 準備
        await page.setViewportSize({ width, height: 844 });
        const args = `commentCount:${String(count)};pendingEditCount:${String(count)}`;
        // 実行
        await openStory(page, `layout-topbar--doc-view-with-pending-edits-narrow&args=${args}`);
        // 検証
        await expect(bar(page).getByRole("button", { name: `コメント ${String(count)} 件`, exact: true })).toBeVisible();
        await expect(overflowButton(page)).toHaveAccessibleName(
          count === 0 ? "その他の操作" : `その他の操作。レビュー中 ${String(count)} 件`,
        );
        await expectAllActionsInViewport(page);
      });

      // メタデータの画面で、件数の桁数によらず、全てのボタンがメニューへまとめずに画面の中に収まる（正常系）
      test(`actions_in_viewport_metadata_${String(width)}_${String(count)}`, async ({ page }) => {
        // 準備
        await page.setViewportSize({ width, height: 844 });
        // 実行
        await openStory(page, `layout-topbar--metadata-narrow&args=pendingEditCount:${String(count)}`);
        // 検証
        await expect(
          bar(page).getByRole("button", { name: count === 0 ? "レビュー中" : `レビュー中 ${String(count)} 件`, exact: true }),
        ).toBeVisible();
        await expect(overflowButton(page)).toHaveCount(0);
        await expect(bar(page).getByRole("button", { name: /^明暗: / })).toBeVisible();
        await expectAllActionsInViewport(page);
      });
    }

    for (const [name, story] of [
      ["not_found", "layout-topbar--not-found-narrow"],
      ["settings", "layout-topbar--settings"],
    ] as const) {
      // 見つからない画面・設定画面で、全てのボタンがメニューへまとめずに画面の中に収まる（正常系）
      test(`actions_in_viewport_${name}_${String(width)}`, async ({ page }) => {
        // 準備
        await page.setViewportSize({ width, height: 844 });
        // 実行
        await openStory(page, story);
        // 検証
        await expect(bar(page).getByRole("button", { name: /^明暗: / })).toBeVisible();
        await expect(overflowButton(page)).toHaveCount(0);
        await expectAllActionsInViewport(page);
      });
    }
  }
});
