import type { Page } from "@playwright/test";

import { boxOf, viewportOf } from "./support/geometry";
import { axeViolations, openStory } from "./support/storybook";
import { expect, test } from "./support/test";

const panel = (page: Page) =>
  page.getByRole("dialog", { name: "レビュー中" }).or(page.getByRole("complementary", { name: "レビュー中" }));

const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** 結果を読み上げる要素。結果が無い間も配置する */
const resultStatus = (page: Page) => panel(page).getByRole("status");

/** 読み上げの要素が、続く要素を下へずらす量（px）。開くアニメーションの影響を受けないよう、レイアウトの位置で比べる */
const statusShift = (page: Page) =>
  resultStatus(page).evaluate((status) => {
    const next = status.nextElementSibling;
    if (!(status instanceof HTMLElement) || !(next instanceof HTMLElement)) {
      throw new Error("読み上げの要素に続く要素がありません");
    }
    const shown = next.offsetTop;
    status.style.display = "none";
    const hidden = next.offsetTop;
    status.style.display = "";
    return shown - hidden;
  });

test.describe("MetadataEdits", () => {
  // メタデータの変更 3 件を、操作の種類・変更前と変更後・移動と取り消しのボタンと並べる（正常系）
  test("metadata_edits", async ({ page }) => {
    // 準備・実行
    await openStory(page, "layout-pendingpanel--metadata-edits");
    // 検証
    await expect(panel(page)).toContainText("sample の develop へ、3 件の変更をまとめてコミットします。");
    await expect(panel(page).getByRole("listitem")).toHaveCount(3);
    await expect(panel(page).getByRole("button", { name: "タグ: n1 の行へ移動" })).toContainText("topic:a → topic:a, topic:b");
    await expect(panel(page).getByRole("button", { name: "用語集: 旧名 を元に戻す" })).toBeVisible();
    await expect(panel(page).getByRole("button", { name: "差分確認" })).toBeEnabled();
    await expect(panel(page).getByRole("button", { name: "コミット" })).toBeEnabled();
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("BodyEdits", () => {
  // 文書の本文の変更は `{項目の名前}（{文書のパス}）` で並べ、ファイル全体の変更は差分確認で出す旨にする（正常系）
  test("body_edits", async ({ page }) => {
    // 準備・実行
    await openStory(page, "layout-pendingpanel--body-edits");
    // 検証
    const summary = panel(page).getByRole("button", { name: "概要（notes/n1.yaml） の行へ移動" });
    await expect(summary).toContainText("概要 → 修正後の概要");
    const file = panel(page).getByRole("button", { name: "ファイル全体（notes/n2.yaml） の行へ移動" });
    await expect(file).toContainText("差分確認で表示します");
    await expect(panel(page).getByRole("button", { name: "タグ: n1 の行へ移動" })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("DryRunDiff", () => {
  // 差分確認を押した後、変更ごとに差分を出し、削除の行と追加の行を分ける（正常系）
  test("dry_run_diff", async ({ page }) => {
    // 準備・実行（ストーリーの play が差分確認を押す）
    await openStory(page, "layout-pendingpanel--dry-run-diff");
    // 検証
    const items = panel(page).getByRole("listitem");
    await expect(items.filter({ hasText: "概要（notes/n1.yaml）" })).toContainText("+summary: 修正後の概要");
    await expect(items.filter({ hasText: "タグ: n1" })).toContainText("+    - name: topic:b");
    expect(await axeViolations(page)).toEqual([]);
  });

  // 差分を表示したことを、読み上げの要素の中の、画面に表示しない文で伝える（正常系）
  test("dry_run_diff_announced", async ({ page }) => {
    // 準備・実行（ストーリーの play が差分確認を押す）
    await openStory(page, "layout-pendingpanel--dry-run-diff");
    // 検証
    const message = resultStatus(page).getByText("2 件の変更の差分を表示しました", { exact: true });
    await expect(message).toHaveCount(1);
    const box = await boxOf(message);
    expect(box.width).toBeLessThanOrEqual(1);
    expect(box.height).toBeLessThanOrEqual(1);
  });
});

test.describe("BodyEditInvalid", () => {
  // 差分確認で本文の変更が検査に合格しないと、その変更の行に違反した項目のパスと理由を出す（異常系）
  test("body_edit_invalid", async ({ page }) => {
    // 準備・実行（ストーリーの play が差分確認を押す）
    await openStory(page, "layout-pendingpanel--body-edit-invalid");
    // 検証
    await expect(panel(page).getByRole("alert")).toContainText("差分を確認できませんでした");
    await expect(panel(page).getByRole("alert")).toContainText("変更ごとの理由を確認してください。");
    const item = panel(page).getByRole("listitem").filter({ hasText: "概要（notes/n1.yaml）" });
    await expect(item).toContainText("summary: 1 文字以上の文字列にしてください");
    await expect(panel(page).getByRole("button", { name: "再試行" })).toBeVisible();
  });
});

test.describe("Conflict", () => {
  // コミットで衝突すると、修正を残したブランチ・PR の URL・衝突した理由を出す（正常系）
  test("conflict", async ({ page }) => {
    // 準備・実行（ストーリーの play がコミットの確認を経てコミットする）
    await openStory(page, "layout-pendingpanel--conflict");
    // 検証
    const status = panel(page).getByRole("status");
    await expect(status).toContainText("ほかの変更と衝突したため、修正をブランチに残しました");
    await expect(status).toContainText("project-index/conflict/20261127-101500-00b7c00");
    await expect(status.getByRole("link", { name: "PR を開く" })).toHaveAttribute(
      "href",
      "https://github.com/o/r/pull/9",
    );
    await expect(status).toContainText("summary はほかの変更で変わっています");
    await expect(status.getByRole("group")).toHaveAccessibleName("ほかの変更と衝突したため、修正をブランチに残しました");
    await expect(panel(page).getByRole("alert")).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe("読み上げの要素の余白", () => {
  for (const { state, story, ready } of [
    { state: "no_result", story: "layout-pendingpanel--metadata-edits", ready: "タグ: n1" },
    { state: "dry_run_diff", story: "layout-pendingpanel--dry-run-diff", ready: "+summary: 修正後の概要" },
    { state: "failed", story: "layout-pendingpanel--base-commit-unusable", ready: "コミットできませんでした" },
  ]) {
    // 結果を画面に表示しない間は、読み上げの要素を配置していても、パネルの余白を増やさない（正常系）
    test(`status_without_space_${state}`, async ({ page }) => {
      // 準備・実行
      await openStory(page, story);
      await expect(panel(page)).toContainText(ready);
      // 検証
      await expect(resultStatus(page)).toHaveCount(1);
      expect(await statusShift(page)).toBe(0);
    });
  }

  // 結果を表示すると、続く要素との間に余白を配置する（正常系）
  test("status_with_space_conflict", async ({ page }) => {
    // 準備・実行（ストーリーの play がコミットの確認を経てコミットする）
    await openStory(page, "layout-pendingpanel--conflict");
    const result = resultStatus(page).getByRole("group");
    await expect(result).toBeVisible();
    // 検証
    expect(await statusShift(page)).toBeGreaterThan((await boxOf(result)).height);
  });
});

test.describe("CommitDisconnected", () => {
  const RELOAD_STEP = "メタデータを再読み込みし、変更が反映されたかを確認してください。";

  for (const { name, viewport } of [
    { name: "wide", viewport: { width: 1280, height: 800 } },
    { name: "narrow", viewport: { width: 390, height: 844 } },
  ]) {
    // コミットの送信後に接続が切れると、コミットされたかが分からないことと確認の方法を出し、最後の案内までスクロールで参照できる（異常系）
    test(`commit_disconnected_${name}`, async ({ page }) => {
      // 準備
      await page.setViewportSize(viewport);
      // 実行（ストーリーの play がコミットの確認を経てコミットする）
      await openStory(page, "layout-pendingpanel--commit-disconnected");
      const alert = panel(page).getByRole("alert");
      await expect(alert).toContainText("コミットされたかを確認できませんでした");
      await expect(alert).toContainText(
        "project-index との接続が切れたため、コミットされたかが分かりません。通信に失敗しました（ReadError）",
      );
      const step = alert.getByText(RELOAD_STEP);
      await step.scrollIntoViewIfNeeded();
      // 検証
      await expect(step).toBeInViewport({ ratio: 1 });
      expect(await alert.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
      expect(await noHorizontalScroll(page)).toBe(true);
    });
  }
});

test.describe("CommitSourceLoading", () => {
  // コミットで project-index が配信元を読み込み中だと、時間を空けた再実行のみを出す（異常系）
  test("commit_source_loading", async ({ page }) => {
    // 準備・実行（ストーリーの play がコミットの確認を経てコミットする）
    await openStory(page, "layout-pendingpanel--commit-source-loading");
    // 検証
    const alert = panel(page).getByRole("alert");
    await expect(alert).toContainText("コミットできませんでした");
    await expect(alert).toContainText("project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。");
    await expect(alert).not.toContainText("コミットされたかが分かりません");
    await expect(panel(page).getByRole("button", { name: "再試行" })).toBeVisible();
  });
});

test.describe("DryRunSourceLoading", () => {
  // 差分確認で project-index が配信元を読み込み中だと、差分を確認できなかったことと、時間を空けた再実行を出す（異常系）
  test("dry_run_source_loading", async ({ page }) => {
    // 準備・実行（ストーリーの play が差分確認を押す）
    await openStory(page, "layout-pendingpanel--dry-run-source-loading");
    // 検証
    const alert = panel(page).getByRole("alert");
    await expect(alert).toContainText("差分を確認できませんでした");
    await expect(alert).toContainText("project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。");
    await expect(alert).toContainText("編集中の変更はそのままです。");
  });
});

test.describe("CommitFailedLongDetail", () => {
  for (const { name, viewport } of [
    { name: "wide", viewport: { width: 1280, height: 800 } },
    { name: "narrow", viewport: { width: 390, height: 844 } },
  ]) {
    // 切れ目の無い長いパスと URL を含む理由を折り返し、パネルの幅を超えない（異常系）
    test(`commit_failed_long_detail_${name}`, async ({ page }) => {
      // 準備
      await page.setViewportSize(viewport);
      // 実行（ストーリーの play がコミットの確認を経てコミットする）
      await openStory(page, "layout-pendingpanel--commit-failed-long-detail");
      // 検証
      const alert = panel(page).getByRole("alert");
      await expect(alert).toContainText("コミットできませんでした");
      await expect(alert).toContainText("Could not resolve host: github.com");
      expect(await alert.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      const panelBox = await boxOf(panel(page));
      const alertBox = await boxOf(alert);
      expect(alertBox.x + alertBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);
      expect(await noHorizontalScroll(page)).toBe(true);
    });
  }
});

test.describe("BaseCommitUnusable", () => {
  // 編集を始めたときのコミットを使用できない 409 で、コミットできなかったことと「最新の内容で続ける」を出す（異常系）
  test("base_commit_unusable", async ({ page }) => {
    // 準備・実行（ストーリーの play がコミットの確認を経てコミットする）
    await openStory(page, "layout-pendingpanel--base-commit-unusable");
    // 検証
    const alert = panel(page).getByRole("alert");
    await expect(alert).toContainText("コミットできませんでした");
    await expect(alert).toContainText("編集を始めたときのコミットがありません（not_ancestor）");
    await expect(alert).toContainText("「最新の内容で続ける」を押すと、最新の内容を再取得し、変更を残したまま送信できます。");
    await expect(panel(page).getByRole("button", { name: "最新の内容で続ける" })).toBeEnabled();
  });
});

test.describe("RestartFailed", () => {
  // 「最新の内容で続ける」の再取得が失敗すると、最新の内容を取得できなかったことと理由を出す（異常系）
  test("restart_failed", async ({ page }) => {
    // 準備・実行（ストーリーの play がコミットし、「最新の内容で続ける」を押す）
    await openStory(page, "layout-pendingpanel--restart-failed");
    // 検証
    const alert = panel(page).getByRole("alert");
    await expect(alert).toContainText("最新の内容を取得できませんでした");
    await expect(alert).toContainText("接続を拒否されました（Connection refused）");
    await expect(alert).toContainText("編集中の変更はそのままです。");
  });
});

test.describe("ErrorToastOverPanel・ErrorToastManyEdits", () => {
  /** 残ったエラーの通知。パネルの中の警告と分けるため、通知の文で絞る */
  const errorToast = (page: Page) => page.getByRole("alert").filter({ hasText: "列の表示を保存できませんでした。" });

  for (const { state, story } of [
    { state: "error_toast_over_panel", story: "layout-pendingpanel--error-toast-over-panel" },
    { state: "error_toast_many_edits", story: "layout-pendingpanel--error-toast-many-edits" },
  ]) {
    // 広い幅では、残ったエラーの通知をパネルの左に出し、差分確認・コミットのボタンを隠さない（正常系）
    test(`${state}_wide`, async ({ page }) => {
      // 準備・実行（ストーリーの play がエラーの通知を出す）
      await page.setViewportSize({ width: 1280, height: 800 });
      await openStory(page, story);
      await expect(errorToast(page)).toBeVisible();
      // 検証（通知とパネルの開くアニメーションが終わるまで待つ）
      await expect(async () => {
        const toastBox = await boxOf(errorToast(page));
        expect(toastBox.x + toastBox.width).toBeLessThanOrEqual((await boxOf(panel(page))).x + 1);
      }).toPass();
      await panel(page).getByRole("button", { name: "差分確認" }).click({ trial: true });
      await panel(page).getByRole("button", { name: "コミット", exact: true }).click({ trial: true });
    });

    // 狭い幅では、残ったエラーの通知をパネルの上に出し、差分確認・コミットのボタンを隠さない（正常系）
    test(`${state}_narrow`, async ({ page }) => {
      // 準備・実行（ストーリーの play がエラーの通知を出す）
      await page.setViewportSize({ width: 390, height: 844 });
      await openStory(page, story);
      await expect(errorToast(page)).toBeVisible();
      // 検証（通知とパネルの開くアニメーションが終わるまで待つ）
      await expect(async () => {
        const toastBox = await boxOf(errorToast(page));
        expect(toastBox.y + toastBox.height).toBeLessThanOrEqual((await boxOf(panel(page))).y + 1);
      }).toPass();
      await panel(page).getByRole("button", { name: "差分確認" }).click({ trial: true });
      await panel(page).getByRole("button", { name: "コミット", exact: true }).click({ trial: true });
    });
  }
});

test.describe("Empty", () => {
  // 編集中の変更が 0 件のときは、その旨だけを出し、差分確認とコミットのボタンを出さない（正常系）
  test("empty", async ({ page }) => {
    // 準備・実行
    await openStory(page, "layout-pendingpanel--empty");
    // 検証
    await expect(panel(page)).toContainText("編集中の変更はありません。");
    await expect(panel(page).getByRole("button", { name: "差分確認" })).toHaveCount(0);
    await expect(panel(page).getByRole("button", { name: "コミット" })).toHaveCount(0);
  });
});

test.describe("LongLabels", () => {
  // 長い項目の名前と文書のパスを折り返し、パネルの幅を超えない（正常系）
  test("long_labels", async ({ page }) => {
    // 準備・実行
    await openStory(page, "layout-pendingpanel--long-labels");
    // 検証
    const item = panel(page).getByRole("listitem").first();
    await expect(item).toContainText("IF-155-10.yaml");
    const panelBox = await boxOf(panel(page));
    const itemBox = await boxOf(item);
    expect(itemBox.x + itemBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);
    expect(
      await item.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    ).toBe(true);
  });
});

test.describe("Narrow", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  /** 要素がパネルの見えている範囲に収まっているか */
  const insidePanel = async (page: Page, name: string, role: "heading" | "button") => {
    const area = await boxOf(panel(page));
    const box = await page.getByRole(role, { name, exact: true }).boundingBox();
    return box !== null && box.y >= area.y - 1 && box.y + box.height <= area.y + area.height + 1;
  };

  /**
   * タイトルとボタンの行を上限（画面の高さの 25%）に収める最も低い画面の高さ。
   * 高い画面で開いて、パネルの高さからスクロールする本文の領域の高さを除いた行の高さから求める
   */
  const switchHeight = async (page: Page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openStory(page, "layout-pendingpanel--narrow");
    const fixed = (await boxOf(panel(page))).height - (await boxOf(panel(page).locator(".mantine-Drawer-body"))).height;
    return Math.ceil(fixed / 0.25);
  };

  /** パネルの高さが画面の高さの 25% 以内か */
  const withinQuarter = async (page: Page) => (await boxOf(panel(page))).height <= viewportOf(page).height * 0.25 + 1;

  // 幅 48rem 未満では画面の下から、画面の高さの 25% 以内で出し、横にスクロールさせない（正常系）
  test("narrow", async ({ page }) => {
    // 準備・実行
    await openStory(page, "layout-pendingpanel--narrow");
    // 検証
    const box = await boxOf(panel(page));
    const viewport = viewportOf(page);
    expect(box.width).toBeGreaterThanOrEqual(viewport.width - 1);
    expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(viewport.height - 1);
    expect(await withinQuarter(page)).toBe(true);
    expect(await insidePanel(page, "レビュー中", "heading")).toBe(true);
    expect(await insidePanel(page, "コミット", "button")).toBe(true);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // 360x640 でも、タイトルと差分確認・コミットのボタンを残したまま、画面の高さの 25% 以内で出す（正常系）
  test("narrow_small_screen", async ({ page }) => {
    // 準備
    await page.setViewportSize({ width: 360, height: 640 });
    // 実行
    await openStory(page, "layout-pendingpanel--narrow");
    // 検証
    expect(await withinQuarter(page)).toBe(true);
    expect(await insidePanel(page, "レビュー中", "heading")).toBe(true);
    expect(await insidePanel(page, "差分確認", "button")).toBe(true);
    expect(await insidePanel(page, "コミット", "button")).toBe(true);
  });

  // 切り替えの境界のすぐ上では、タイトルとボタンの行を残す（境界値）
  test("narrow_above_switch_height", async ({ page }) => {
    // 準備
    const height = (await switchHeight(page)) + 1;
    await page.setViewportSize({ width: 390, height });
    // 実行
    await openStory(page, "layout-pendingpanel--narrow");
    // 検証
    expect(await withinQuarter(page)).toBe(true);
    expect(await insidePanel(page, "レビュー中", "heading")).toBe(true);
    expect(await insidePanel(page, "コミット", "button")).toBe(true);
  });

  // タイトルとボタンの行が 25% に収まらない高さでは、パネル全体のスクロールでボタンへ届く（境界値）
  test("narrow_below_switch_height", async ({ page }) => {
    // 準備
    await page.setViewportSize({ width: 390, height: (await switchHeight(page)) - 10 });
    await openStory(page, "layout-pendingpanel--narrow");
    expect(await withinQuarter(page)).toBe(true);
    expect(await insidePanel(page, "コミット", "button")).toBe(false);
    // 実行
    await panel(page).getByRole("button", { name: "コミット", exact: true }).scrollIntoViewIfNeeded();
    // 検証
    expect(await insidePanel(page, "コミット", "button")).toBe(true);
    expect(await withinQuarter(page)).toBe(true);
  });
});
