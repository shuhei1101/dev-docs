import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";

import { mockApi, problem } from "./support/api-mock";
import type { Handler } from "./support/api-mock";
import { backgroundOf, cursorAt } from "./support/cursor";
import { CLOSE_OPERATIONS, DISMISS_OPERATIONS, closeBy, discardConfirm, focusedBefore, settle } from "./support/dialog";
import { boxOf, viewportOf } from "./support/geometry";
import {
  documentResponse,
  settingsSource,
  settingsView,
} from "./support/fixtures";
import { MDMARK_FILES, columnWidths, expectLoadFailedAlert, expectLoadFailedPrinted, expectLoadTimedOut, failMdmarkFile, holdStylesheet } from "./support/mdmark-files";
import { NO_RESPONSES, dropResponse } from "./support/no-response";
import { SETTINGS_WIDTHS, expectSettingsHiddenWhenClosed } from "./support/table-settings";
import { expect, test } from "./support/test";

const TOAST = "端末の設定を保存し、配信元を再読み込みしました。";

const open = async (
  page: Page,
  overrides: Parameters<typeof mockApi>[1] = {},
) => {
  const api = await mockApi(page, overrides);
  await page.goto("/_settings");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("設定");
  await expect(
    page.getByRole("table").or(page.getByText("配信元はありません。")),
  ).toBeVisible();
  return api;
};

const withSources =
  (...rows: ReturnType<typeof settingsSource>[]): Handler =>
  () => ({ body: settingsView(rows) });

const dialog = (page: Page) => page.getByRole("dialog");

const contrastViolations = async (page: Page, selector: string) => {
  const result = await new AxeBuilder({ page })
    .include(selector)
    .withRules(["color-contrast"])
    .analyze();
  return result.violations.map((violation) => violation.id);
};

/** 配信元の削除の確認のダイアログ */
const deleteConfirm = (page: Page, id = "sample") =>
  page.getByRole("dialog", { name: `${id} を削除しますか?` });

/** 配信元のダイアログ。破棄・移動の確認が上に重なっているときも、配信元のダイアログのみを指す */
const sourceDialog = (page: Page) => page.getByRole("dialog", { name: /^配信元を(追加|編集)$/ });

/** 端末の設定の保存の応答を、返却した関数を呼ぶまで待たせる */
const holdSave = async (page: Page) => {
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/_api/settings/sources", async (route) => {
    if (route.request().method() !== "PUT") {
      await route.fallback();
      return;
    }
    await held;
    await route.fulfill({ json: { sources: [] } });
  });
  return () => {
    release?.();
  };
};

/** 必須の入力欄が、ラベルの後ろに `*` を出し、必須を支援技術へ伝えるか */
const expectRequired = async (page: Page, input: Locator, label: string) => {
  await expect(dialog(page).locator("label", { hasText: label })).toHaveText(`${label} *`);
  await expect(input).toHaveAttribute("aria-required", "true");
};

/** 移動の確認のダイアログのタイトル */
const LEAVE_CONFIRM = "入力した内容を破棄して移動しますか?";

const openAdd = async (page: Page) => {
  await page.getByRole("button", { name: "配信元を追加" }).click();
  await expect(dialog(page)).toBeVisible();
};

const openEdit = async (page: Page, id: string) => {
  await page.getByRole("button", { name: `${id} を編集` }).click();
  await expect(dialog(page)).toBeVisible();
};

const fillValid = async (page: Page, id = "extra") => {
  await page.getByLabel("配信元の ID").fill(id);
  await page.getByRole("textbox", { name: /^設定ファイル/ }).fill("/home/me/extra/dev-docs.yaml");
  await page.getByLabel("読み取りの範囲").fill("/home/me/**");
};

test.describe("ページのタイトル", () => {
  // 設定画面のタイトルを `設定 | dev-docs` にする（正常系）
  test("page_title", async ({ page }) => {
    await open(page);
    await expect(page).toHaveTitle("設定 | dev-docs");
  });
});

test.describe("本文へスキップ", () => {
  // キーボードでフォーカスしたときに見え、クリックで本文へフォーカスを移す（正常系）
  test("skip_link", async ({ page }) => {
    // 準備
    await open(page);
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
  // 画面名のクリックで配信中の配信元の先頭のトップを開く（正常系）
  test("topbar_home_link", async ({ page }) => {
    await open(page);
    await page.getByRole("banner").getByRole("link", { name: "dev-docs" }).click();
    await expect(page).toHaveURL(/\/sample$/);
  });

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

  // 画面名と明暗のボタンだけを出す（正常系）
  test("topbar_only_title_and_color_scheme", async ({ page }) => {
    await open(page);
    const bar = page.getByRole("banner");
    await expect(bar.getByRole("button")).toHaveCount(1);
    await expect(bar.getByText("設定", { exact: true })).toBeVisible();
  });
});

test.describe("文書の画面に戻る", () => {
  // 直前に開いていた文書の画面へ戻る（正常系）
  test("back_link_to_previous_doc", async ({ page }) => {
    // 準備
    await mockApi(page, {
      document: ({ path }) => ({ body: documentResponse({ path }) }),
    });
    await page.goto("/sample/docs/doc-2?rev=develop");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.getByLabel("設定", { exact: true }).click();
    // 実行
    await page.getByRole("link", { name: "文書の画面に戻る" }).click();
    // 検証
    await expect(page).toHaveURL(/\/sample\/docs\/doc-2\?rev=develop$/);
  });

  // 直前の文書が無ければ配信中の配信元の先頭のトップを開く（正常系）
  test("back_link_without_previous_doc", async ({ page }) => {
    await open(page);
    await page.getByRole("link", { name: "文書の画面に戻る" }).click();
    await expect(page).toHaveURL(/\/sample$/);
  });

  // 配信中の配信元が無いときは出さない（正常系）
  test("back_link_when_none_serving", async ({ page }) => {
    await open(page, { settings: () => ({ body: settingsView([]) }) });
    await expect(page.getByRole("link", { name: "文書の画面に戻る" })).toHaveCount(0);
  });
});

test.describe("見出し", () => {
  // 画面の見出し 1 に `設定` を出す（正常系）
  test("heading", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("設定");
  });

  // 配信元のセクションの見出しに `配信元` を出す（正常系）
  test("sources_heading", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("heading", { level: 2, name: "配信元" })).toBeVisible();
  });

  // キーボードのセクションの見出しに `キーボード` を出す（正常系）
  test("keyboard_heading", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("heading", { level: 2, name: "キーボード" })).toBeVisible();
  });
});

test.describe("配信元の読み込み中の表示", () => {
  // 端末の設定の取得が 1 秒を超えたときだけ、表の行のスケルトンを出す（正常系）
  test("loading_skeleton", async ({ page }) => {
    // 準備
    await mockApi(page, {
      settings: () => ({ body: settingsView(), delayMs: 2500 }),
    });
    // 実行
    await page.goto("/_settings");
    // 検証
    const skeleton = page.locator('[aria-busy="true"]');
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("設定");
    await expect(skeleton).toHaveCount(0);
    await expect(page.getByRole("button", { name: "配信元を追加" })).toBeDisabled();
    await expect(skeleton).toBeVisible();
    await expect(page.getByRole("table")).toBeVisible();
    await expect(page.getByRole("button", { name: "配信元を追加" })).toBeEnabled();
    await expect(skeleton).toHaveCount(0);
  });
});

test.describe("配信元が無いことの表示", () => {
  // 配信元が 0 件のとき `配信元はありません。` を出し、表を出さない（正常系）
  test("empty_message", async ({ page }) => {
    await open(page, { settings: () => ({ body: settingsView([]) }) });
    await expect(page.getByText("配信元はありません。")).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
  });
});

test.describe("配信元の一覧", () => {
  // 列を `配信元`・`設定ファイル`・`状態`・`操作` の順に出し、端末の設定の並び順で行を並べる（正常系）
  test("table_columns_and_order", async ({ page }) => {
    // 準備・実行
    await open(page, {
      settings: withSources(settingsSource("zeta"), settingsSource("alpha")),
    });
    // 検証
    const headers = page.getByRole("columnheader");
    await expect(headers).toHaveText(["配信元", "設定ファイル", "状態", "操作"]);
    const rows = page.getByRole("row");
    await expect(rows.nth(1)).toContainText("zeta");
    await expect(rows.nth(2)).toContainText("alpha");
  });

  // セルの中のリンクとボタンは押せるカーソルにし、動作の無い状態のバッジと余白ではカーソルと面の色を変えない（正常系）
  test("table_cursor", async ({ page }) => {
    await open(page, { settings: withSources(settingsSource("sample")) });
    const cells = page.getByRole("row").nth(1).getByRole("cell");
    const status = cells.nth(2);
    const before = await backgroundOf(status);
    expect(await cursorAt(cells.first().getByRole("link"))).toBe("pointer");
    expect(await cursorAt(page.getByRole("button", { name: "sample を編集" }))).toBe("pointer");
    expect(await cursorAt(status.locator(".mantine-Badge-root"))).not.toBe("pointer");
    expect(await cursorAt(status, { x: -4, y: 4 })).not.toBe("pointer");
    expect(await backgroundOf(status)).toBe(before);
    await expect(page.locator("tbody tr[tabindex]")).toHaveCount(0);
  });

  // Tab で、行にフォーカスを移さずに、セルの中のリンクとボタンを順に移る（正常系）
  test("table_tab_order", async ({ page }) => {
    await open(page, { settings: withSources(settingsSource("sample"), settingsSource("other")) });
    await page.getByRole("link", { name: "sample", exact: true }).focus();
    const following = [
      page.getByRole("button", { name: "sample を編集" }),
      page.getByRole("button", { name: "sample を削除" }),
      page.getByRole("link", { name: "other", exact: true }),
    ];
    for (const target of following) {
      await page.keyboard.press("Tab");
      await expect(target).toBeFocused();
    }
  });
});

test.describe("閉じたテーブル設定のパネル", () => {
  for (const width of SETTINGS_WIDTHS) {
    // 開く前と閉じた後のどちらも、パネルを表示しない（正常系）
    test(`table_settings_hidden_when_closed_${String(width)}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await open(page);
      await expectSettingsHiddenWhenClosed(page, page.getByRole("main"));
    });
  }
});

test.describe("配信元の一覧の見出しの行の位置", () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    // 画面全体をスクロールした後も、配信元の一覧の見出しの行をトップバーの下端に留める（正常系）
    test(`table_header_below_topbar_${viewport.width}`, async ({ page }) => {
      // 準備
      await page.setViewportSize(viewport);
      await open(page, {
        settings: withSources(...Array.from({ length: 60 }, (_, index) => settingsSource(`source-${index}`))),
      });
      await expect(page.getByRole("table").getByRole("link", { name: "source-59", exact: true })).toBeAttached();
      // 実行
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      // 検証（mdmark はスクロールの後の描画で見出しの行を移すため、移るのを待つ）
      await expect
        .poll(async () => {
          const header = await page.getByRole("columnheader", { name: "配信元" }).boundingBox();
          const topbar = await page.getByRole("banner").boundingBox();
          if (header === null || topbar === null) throw new Error("表の見出しの行かトップバーが画面に出ていません");
          return Math.abs(header.y - (topbar.y + topbar.height));
        })
        .toBeLessThanOrEqual(1);
    });
  }
});

test.describe("配信元の ID", () => {
  // 配信中の行だけ ID をリンクにし、クリックでその配信元のトップを開く（正常系）
  test("id_link_when_serving", async ({ page }) => {
    // 準備
    await open(page);
    // 実行
    await page.getByRole("table").getByRole("link", { name: "knowledge" }).click();
    // 検証
    await expect(page).toHaveURL(/\/knowledge$/);
  });

  // 配信していない行の ID はリンクにしない（正常系）
  test("id_not_link_when_not_serving", async ({ page }) => {
    await open(page, {
      settings: withSources(settingsSource("broken", { status: "not_served" })),
    });
    await expect(page.getByRole("table").getByRole("link")).toHaveCount(0);
    const id = page.getByRole("table").getByText("broken", { exact: true });
    await expect(id).toBeVisible();
    await expect(id).toHaveCSS("font-family", /monospace/);
  });
});

test.describe("設定ファイル", () => {
  // 設定ファイルのパスを 1 行に 1 つ、等幅で出す（正常系）
  test("config_paths", async ({ page }) => {
    await open(page, {
      settings: withSources(
        settingsSource("sample", {
          config: ["/home/me/a/dev-docs.yaml", "/home/me/b/dev-docs.local.yaml"],
        }),
      ),
    });
    const first = page.getByText("/home/me/a/dev-docs.yaml");
    const second = page.getByText("/home/me/b/dev-docs.local.yaml");
    await expect(first).toHaveCSS("font-family", /monospace/);
    await expect(second).toHaveCSS("font-family", /monospace/);
  });
});

test.describe("状態", () => {
  // 配信中をアイコンと `配信中` で出す（正常系）
  test("status_serving", async ({ page }) => {
    await open(page, { settings: withSources(settingsSource("a")) });
    await expect(page.getByText("配信中", { exact: true })).toBeVisible();
  });

  // 配信していない行を `配信停止` で出す（正常系）
  test("status_not_served", async ({ page }) => {
    await open(page, {
      settings: withSources(settingsSource("a", { status: "not_served" })),
    });
    await expect(page.getByText("配信停止", { exact: true })).toBeVisible();
  });

  // 無効の行を `無効` で出す（正常系）
  test("status_disabled", async ({ page }) => {
    await open(page, {
      settings: withSources(settingsSource("a", { status: "disabled", enabled: false })),
    });
    await expect(page.getByText("無効", { exact: true })).toBeVisible();
  });

  // 再読み込みしていない行を `再読み込み待ち` で出す（正常系）
  test("status_pending_reload", async ({ page }) => {
    await open(page, {
      settings: withSources(settingsSource("fresh", { id: null, status: "pending_reload" })),
    });
    await expect(page.getByText("再読み込み待ち", { exact: true })).toBeVisible();
  });

  for (const colorScheme of ["light", "dark"] as const) {
    // 全ての状態のバッジの文字と背景が axe の color-contrast を満たす（正常系）
    test(`status_contrast_${colorScheme}`, async ({ page }) => {
      // 準備
      await page.emulateMedia({ colorScheme });
      await open(page, {
        settings: withSources(
          settingsSource("serving"),
          settingsSource("stopped", { status: "not_served" }),
          settingsSource("off", { status: "disabled", enabled: false }),
          settingsSource("fresh", { id: null, status: "pending_reload" }),
        ),
      });
      await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", colorScheme);
      // 実行
      const badges = page.locator(".mantine-Badge-root");
      await expect(badges).toHaveText(["配信中", "配信停止", "無効", "再読み込み待ち"]);
      // 検証
      expect(await contrastViolations(page, ".mantine-Badge-root")).toEqual([]);
    });
  }

  // 幅 768px でも、状態のバッジの文言を省略せずに折り返して全て出す（正常系）
  test("status_wrapped_at_768", async ({ page }) => {
    // 準備
    await page.setViewportSize({ width: 768, height: 1024 });
    await open(page, {
      settings: withSources(
        settingsSource("serving"),
        settingsSource("stopped", { status: "not_served" }),
        settingsSource("off", { status: "disabled", enabled: false }),
        settingsSource("fresh", { id: null, status: "pending_reload" }),
      ),
    });
    // 実行
    const labels = page.locator(".mantine-Badge-label");
    await expect(labels).toHaveText(["配信中", "配信停止", "無効", "再読み込み待ち"]);
    const clipped = await labels.evaluateAll((elements) =>
      elements
        .filter((element) => {
          const style = getComputedStyle(element);
          return style.textOverflow === "ellipsis" || element.scrollWidth > element.clientWidth;
        })
        .map((element) => element.textContent),
    );
    // 検証
    expect(clipped).toEqual([]);
  });

  // 状態のバッジと操作のボタンが高さ・幅を transition の対象にしない（正常系）
  test("no_layout_transition", async ({ page }) => {
    // 準備
    await open(page, {
      settings: withSources(settingsSource("a", { status: "not_served" })),
    });
    // 実行
    // 時間が 0 秒より長い動きの対象だけを集める（動きを指定しない要素の既定値は all・0 秒）
    const properties = await page
      .locator(".mantine-Badge-root, .mantine-Button-root, .mantine-ActionIcon-root, .mantine-Switch-track")
      .evaluateAll((elements) =>
        elements.map((element) => {
          const style = getComputedStyle(element);
          const durations = style.transitionDuration.split(", ");
          return style.transitionProperty
            .split(", ")
            .filter((_, index) => parseFloat(durations[index % durations.length] ?? "0") > 0);
        }),
      );
    // 検証
    expect(properties.length).toBeGreaterThan(0);
    for (const animated of properties) {
      expect(animated).not.toEqual(expect.arrayContaining(["all"]));
      expect(animated).not.toEqual(expect.arrayContaining(["height"]));
      expect(animated).not.toEqual(expect.arrayContaining(["width"]));
    }
  });
});

test.describe("状態の補足", () => {
  // 配信していないとき、除外した旨と errors[] ごとの `{path} {reason}` を出す（正常系）
  test("status_note_when_not_served", async ({ page }) => {
    await open(page, {
      settings: withSources(
        settingsSource("a", {
          status: "not_served",
          errors: [{ path: "documents[0].paths", reason: "必須のキーがありません" }],
        }),
      ),
    });
    await expect(page.getByText("project-index が起動時の検証で除外しました。")).toBeVisible();
    await expect(page.getByText("documents[0].paths 必須のキーがありません")).toBeVisible();
  });

  // 設定のバージョンが古いとき、設定とサーバーのバージョンを出す（正常系）
  test("status_note_when_config_version_old", async ({ page }) => {
    await open(page, {
      settings: withSources(
        settingsSource("a", { configVersion: { config: "0", server: "3" } }),
      ),
    });
    await expect(page.getByText("設定のバージョン 0（project-index が読み込めるのは 3）")).toBeVisible();
  });

  // 無効のとき `enabled が false です` を出す（正常系）
  test("status_note_when_disabled", async ({ page }) => {
    await open(page, {
      settings: withSources(settingsSource("a", { status: "disabled", enabled: false })),
    });
    await expect(page.getByText("enabled が false です")).toBeVisible();
  });

  // 再読み込みしていないとき、ファイルにあるが再読み込みしていない旨を出す（正常系）
  test("status_note_when_pending_reload", async ({ page }) => {
    await open(page, {
      settings: withSources(settingsSource("a", { status: "pending_reload" })),
    });
    await expect(page.getByText("ファイルにありますが、まだ再読み込みしていません。")).toBeVisible();
  });

  // 配信中で設定のバージョンも古くないとき補足を出さない（正常系）
  test("status_note_when_serving", async ({ page }) => {
    await open(page, { settings: withSources(settingsSource("a")) });
    await expect(page.getByText("起動時の検証で除外しました。")).toHaveCount(0);
    await expect(page.getByText("enabled が false です")).toHaveCount(0);
  });
});

test.describe("配信元を追加", () => {
  // クリックで追加のダイアログを開く（正常系）
  test("add_button", async ({ page }) => {
    await open(page);
    await openAdd(page);
    await expect(dialog(page).getByRole("heading", { name: "配信元を追加" })).toBeVisible();
  });
});

test.describe("編集ボタン", () => {
  // クリックでその行の値を入れたダイアログを編集で開く（正常系）
  test("edit_button", async ({ page }) => {
    // 準備
    await open(page, {
      settings: withSources(
        settingsSource("sample", {
          scope: { read: ["/home/me/**"], write: ["/home/me/sample/**"] },
        }),
      ),
    });
    // 実行
    await openEdit(page, "sample");
    // 検証
    await expect(dialog(page).getByRole("heading", { name: "配信元を編集" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: /^設定ファイル/ })).toHaveValue("/home/me/sample/dev-docs.yaml");
    await expect(page.getByLabel("読み取りの範囲")).toHaveValue("/home/me/**");
    await expect(page.getByLabel("書き込みの範囲")).toHaveValue("/home/me/sample/**");
  });
});

test.describe("削除ボタン", () => {
  // クリックで削除の確認のダイアログを開く（正常系）
  test("delete_button", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "sample を削除" }).click();
    await expect(deleteConfirm(page)).toBeVisible();
  });
});

test.describe("1 文字のショートカットのスイッチ", () => {
  // 初期値をオンにし、補助文を出す（正常系）
  test("single_key_switch_initial", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("switch", { name: "1 文字のショートカットを使用する" })).toBeChecked();
    await expect(
      page.getByText("この端末のブラウザに保存します。"),
    ).toBeVisible();
  });

  // 見出しと補足の文の上も、押せるカーソルにする（正常系）
  test("single_key_switch_cursor", async ({ page }) => {
    await open(page);
    expect(await cursorAt(page.getByText("1 文字のショートカットを使用する", { exact: true }))).toBe("pointer");
    expect(await cursorAt(page.getByText("この端末のブラウザに保存します。"))).toBe("pointer");
  });

  // 切り替えでブラウザの localStorage に保存し、`?` を受けなくする（正常系）
  test("single_key_switch_toggle", async ({ page }) => {
    // 準備
    await open(page);
    const toggle = page.getByRole("switch", { name: "1 文字のショートカットを使用する" });
    // 実行
    await toggle.click();
    await page.getByRole("heading", { level: 1 }).click();
    await page.keyboard.press("Shift+/");
    // 検証
    await expect(toggle).not.toBeChecked();
    const stored = await page.evaluate(() =>
      localStorage.getItem("dev-docs:v1:shared:preferences"),
    );
    expect(stored).toContain('"singleKeyShortcuts":false');
    await expect(page.getByRole("dialog", { name: "キーボードのショートカット" })).toHaveCount(0);
  });
});

test.describe("ショートカットの一覧", () => {
  // `ショートカットの一覧を開く` で設定画面のキーを出す（正常系）
  test("shortcut_open_button", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "ショートカットの一覧を開く" }).click();
    await expect(page.getByRole("dialog", { name: "キーボードのショートカット" })).toBeVisible();
  });

  // `?` を押すと設定画面のキーを出す（正常系）
  test("shortcut_key", async ({ page }) => {
    await open(page);
    await page.keyboard.press("Shift+/");
    await expect(page.getByRole("dialog", { name: "キーボードのショートカット" })).toBeVisible();
  });
});

test.describe("配信元のダイアログのタイトル", () => {
  // 追加は `配信元を追加` を出す（正常系）
  test("dialog_title_when_add", async ({ page }) => {
    await open(page);
    await openAdd(page);
    await expect(dialog(page).getByRole("heading", { name: "配信元を追加" })).toBeVisible();
  });

  // 編集は `配信元を編集` とその下に `配信元 {id}` を出す（正常系）
  test("dialog_title_when_edit", async ({ page }) => {
    await open(page);
    await openEdit(page, "sample");
    await expect(dialog(page).getByRole("heading", { name: "配信元を編集" })).toBeVisible();
    await expect(dialog(page).getByText("配信元 sample", { exact: true })).toBeVisible();
  });
});

test.describe("配信元の ID の入力欄", () => {
  // 追加のとき、必須の表示・補助文・オフの入力の目的・初期フォーカスで出す（正常系）
  test("id_input_when_add", async ({ page }) => {
    // 準備・実行
    await open(page);
    await openAdd(page);
    // 検証
    const input = page.getByLabel("配信元の ID");
    await expect(input).toHaveValue("");
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute("autocomplete", "off");
    await expectRequired(page, input, "配信元の ID");
    await expect(
      dialog(page).getByText("画面の URL と文書の MCP の source に使用します。英小文字・数字・ハイフンで入力します。"),
    ).toBeVisible();
  });

  // 編集のとき入力欄を出さない（正常系）
  test("id_input_when_edit", async ({ page }) => {
    await open(page);
    await openEdit(page, "sample");
    await expect(page.getByLabel("配信元の ID")).toHaveCount(0);
  });

  // 入力した値を変換しない（正常系）
  test("id_input_keeps_value", async ({ page }) => {
    await open(page);
    await openAdd(page);
    await page.getByLabel("配信元の ID").fill("Sample_1");
    await expect(page.getByLabel("配信元の ID")).toHaveValue("Sample_1");
  });
});

test.describe("設定ファイルの入力欄", () => {
  // プレースホルダ・必須の表示・補助文を出し、追加は空にする（正常系）
  test("config_input_when_add", async ({ page }) => {
    await open(page);
    await openAdd(page);
    const input = page.getByRole("textbox", { name: /^設定ファイル/ });
    await expect(input).toHaveValue("");
    await expect(input).toHaveAttribute("placeholder", "~/repo/sample-docs/project-index.yaml");
    await expectRequired(page, input, "設定ファイル");
    await expect(
      dialog(page).getByText("1 行に 1 つ。後のファイルが前のファイルの同じキーを上書きします。"),
    ).toBeVisible();
  });

  // 編集は行の config を 1 行に 1 つ入れ、初期フォーカスを設定する（正常系）
  test("config_input_when_edit", async ({ page }) => {
    // 準備
    await open(page, {
      settings: withSources(
        settingsSource("sample", { config: ["/home/me/a.yaml", "/home/me/b.yaml"] }),
      ),
    });
    // 実行
    await openEdit(page, "sample");
    // 検証
    const input = page.getByRole("textbox", { name: /^設定ファイル/ });
    await expect(input).toHaveValue("/home/me/a.yaml\n/home/me/b.yaml");
    await expect(input).toBeFocused();
  });
});

test.describe("配信のスイッチ", () => {
  // 項目の見出しに `配信` を出し、スイッチの横に `配信する` を出す（正常系）
  test("enabled_switch_heading", async ({ page }) => {
    await open(page);
    await openAdd(page);
    const group = dialog(page).getByRole("group", { name: "配信", exact: true });
    await expect(group).toBeVisible();
    await expect(group.getByRole("switch", { name: "配信する" })).toBeVisible();
  });

  // `配信する` の文字の上も、押せるカーソルにする（正常系）
  test("enabled_switch_cursor", async ({ page }) => {
    await open(page);
    await openAdd(page);
    expect(await cursorAt(dialog(page).getByText("配信する", { exact: true }))).toBe("pointer");
  });

  // 追加はオンで、補助文を出す（正常系）
  test("enabled_switch_when_add", async ({ page }) => {
    await open(page);
    await openAdd(page);
    await expect(dialog(page).getByRole("switch", { name: "配信する" })).toBeChecked();
    await expect(
      dialog(page).getByText("オフにすると、設定を残したまま配信を止めます。"),
    ).toBeVisible();
  });

  // 編集は行の enabled を初期値にする（正常系）
  test("enabled_switch_when_edit", async ({ page }) => {
    await open(page, {
      settings: withSources(settingsSource("sample", { enabled: false, status: "disabled" })),
    });
    await openEdit(page, "sample");
    await expect(dialog(page).getByRole("switch", { name: "配信する" })).not.toBeChecked();
  });
});

test.describe("読み取りの範囲の入力欄", () => {
  // プレースホルダ・必須の表示・補助文を出し、追加は空にする（正常系）
  test("read_input_when_add", async ({ page }) => {
    await open(page);
    await openAdd(page);
    const input = page.getByLabel("読み取りの範囲");
    await expect(input).toHaveValue("");
    await expect(input).toHaveAttribute("placeholder", "~/repo/**");
    await expectRequired(page, input, "読み取りの範囲");
    await expect(
      dialog(page).getByText("glob を 1 行に 1 つ。当たる作業場所から、この配信元の文書を参照できます。"),
    ).toBeVisible();
  });

  // 編集は行の scope.read を 1 行に 1 つ入れる（正常系）
  test("read_input_when_edit", async ({ page }) => {
    await open(page, {
      settings: withSources(
        settingsSource("sample", { scope: { read: ["/a/**", "/b/**"], write: null } }),
      ),
    });
    await openEdit(page, "sample");
    await expect(page.getByLabel("読み取りの範囲")).toHaveValue("/a/**\n/b/**");
  });
});

test.describe("書き込みの範囲の入力欄", () => {
  // 必須の表示を付けずに補助文を出し、追加は空にする（正常系）
  test("write_input_when_add", async ({ page }) => {
    await open(page);
    await openAdd(page);
    await expect(page.getByLabel("書き込みの範囲")).toHaveValue("");
    await expect(dialog(page).locator("label", { hasText: "書き込みの範囲" })).toHaveText("書き込みの範囲");
    await expect(page.getByLabel("書き込みの範囲")).not.toHaveAttribute("aria-required");
    await expect(
      dialog(page).getByText("glob を 1 行に 1 つ。当たる作業場所から、この配信元の文書へ書き込めます。"),
    ).toBeVisible();
  });

  // 編集は行の scope.write を 1 行に 1 つ入れ、空なら送信しない（正常系）
  test("write_input_when_edit", async ({ page }) => {
    // 準備
    const api = await open(page, {
      settings: withSources(
        settingsSource("sample", { scope: { read: ["/a/**"], write: ["/w/**", "/x/**"] } }),
      ),
    });
    await openEdit(page, "sample");
    await expect(page.getByLabel("書き込みの範囲")).toHaveValue("/w/**\n/x/**");
    // 実行
    await page.getByLabel("書き込みの範囲").fill("");
    await dialog(page).getByRole("button", { name: "保存" }).click();
    // 検証
    await expect(dialog(page)).toHaveCount(0);
    const body = api.callsOf("putSettings")[0]?.request.body as {
      sources: { scope: Record<string, unknown> }[];
    };
    expect(body.sources[0]?.scope).toEqual({ read: ["/a/**"] });
  });
});

test.describe("配信元のダイアログのキャンセル", () => {
  // 未入力ならクリックで確認を挟まずに閉じ、開いたボタンへフォーカスを戻す（正常系）
  test("cancel_button", async ({ page }) => {
    // 準備
    await open(page);
    await openAdd(page);
    // 実行
    await dialog(page).getByRole("button", { name: "キャンセル" }).click();
    // 検証
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "配信元を追加" })).toBeFocused();
  });

  // 未入力なら Esc で閉じ、開いたボタンへフォーカスを戻す（正常系）
  test("cancel_by_escape", async ({ page }) => {
    await open(page);
    await openAdd(page);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "配信元を追加" })).toBeFocused();
  });
});

test.describe("追加・保存ボタン", () => {
  // 追加は `追加`、編集は `保存` のラベルを出す（正常系）
  test("submit_label", async ({ page }) => {
    await open(page);
    await openAdd(page);
    await expect(dialog(page).getByRole("button", { name: "追加", exact: true })).toBeVisible();
    await dialog(page).getByRole("button", { name: "キャンセル" }).click();
    await openEdit(page, "sample");
    await expect(dialog(page).getByRole("button", { name: "保存", exact: true })).toBeVisible();
  });

  // 追加は今の一覧に入力を反映した sources[] を丸ごと送信し、200 でダイアログを閉じて一覧を再取得し通知を出す（正常系）
  test("submit_add_success", async ({ page }) => {
    // 準備
    let saved = false;
    const api = await open(page, {
      settings: () => ({
        body: settingsView(
          saved
            ? [settingsSource("sample"), settingsSource("knowledge"), settingsSource("extra")]
            : [settingsSource("sample"), settingsSource("knowledge")],
        ),
      }),
      putSettings: () => {
        saved = true;
        return { body: { sources: [] } };
      },
    });
    await openAdd(page);
    await fillValid(page);
    // 実行
    await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
    // 検証
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: TOAST })).toBeVisible();
    await expect(page.getByRole("link", { name: "extra" })).toBeVisible();
    const body = api.callsOf("putSettings")[0]?.request.body as {
      sources: { id: string }[];
    };
    expect(body.sources.map((row) => row.id)).toEqual(["sample", "knowledge", "extra"]);
  });

  // 保存の応答を待つ間はボタンを押せなくする（正常系）
  test("submit_disabled_while_saving", async ({ page }) => {
    // 準備
    await open(page, {
      putSettings: () => ({ body: { sources: [] }, delayMs: 1500 }),
    });
    await openAdd(page);
    await fillValid(page);
    const submit = dialog(page).getByRole("button", { name: "追加", exact: true });
    // 実行
    await submit.click();
    // 検証
    await expect(submit).toBeDisabled();
    await expect(dialog(page)).toHaveCount(0);
  });

  // 422 ならダイアログを開いたまま、保存の失敗のまとめと項目のエラーを出す（異常系）
  test("submit_failure_422", async ({ page }) => {
    // 準備
    await open(page, {
      putSettings: () =>
        problem(422, {
          errors: [{ path: "sources[2].config", reason: "設定ファイルが見つかりません" }],
        }),
    });
    await openAdd(page);
    await fillValid(page);
    // 実行
    await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
    // 検証
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByText("設定ファイルが見つかりません").first()).toBeVisible();
    await expect(page.getByText(TOAST)).toHaveCount(0);
  });
});

test.describe("保存の失敗のまとめ", () => {
  // 入力チェックに引っかかったとき、`保存できませんでした（{件数} 件）` を出す（異常系）
  test("failure_summary_when_invalid", async ({ page }) => {
    // 準備
    await open(page);
    await openAdd(page);
    // 実行
    await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
    // 検証
    await expect(dialog(page).getByRole("alert")).toContainText("保存できませんでした（3 件）");
  });

  // 422 のとき、違反ごとに項目のエラーの文言と path を出す（異常系）
  test("failure_summary_when_422", async ({ page }) => {
    // 準備
    await open(page, {
      putSettings: () =>
        problem(422, {
          errors: [
            { path: "sources[2].config", reason: "設定ファイルが見つかりません。" },
            { path: "sources[2].scope.read", reason: "空の文字列があります。" },
          ],
        }),
    });
    await openAdd(page);
    await fillValid(page);
    // 実行
    await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
    // 検証
    const alert = dialog(page).getByRole("alert");
    await expect(alert).toContainText("保存できませんでした（2 件）");
    await expect(alert).toContainText("設定ファイルが見つかりません");
    await expect(alert.locator("code", { hasText: "sources[2].config" })).toHaveCSS("font-family", /monospace/);
    await expect(alert).toBeFocused();
  });

  // 追加が 400 のときも、ダイアログを開いたまま違反をまとめに出す（異常系）
  test("failure_summary_when_400", async ({ page }) => {
    // 準備
    await open(page, {
      putSettings: () =>
        problem(400, { errors: [{ path: "sources[2].scope.read", reason: "空の文字列があります。" }] }),
    });
    await openAdd(page);
    await fillValid(page);
    // 実行
    await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
    // 検証
    const alert = dialog(page).getByRole("alert");
    await expect(alert).toContainText("保存できませんでした（1 件）");
    await expect(alert).toContainText("空の文字列があります");
  });

  for (const theme of ["light", "dark"] as const) {
    // 違反の行のリンクの文字が、ライトとダークで背景とのコントラストの基準を満たす（正常系）
    test(`failure_summary_link_contrast_${theme}`, async ({ page }) => {
      // 準備
      await page.emulateMedia({ colorScheme: theme });
      await open(page, {
        putSettings: () =>
          problem(422, {
            errors: [{ path: "sources[2].scope.read", reason: "空の文字列があります。" }],
          }),
      });
      await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", theme);
      await openAdd(page);
      await fillValid(page);
      // 実行
      await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
      // 検証
      await expect(dialog(page).getByRole("alert").getByRole("button").first()).toBeVisible();
      expect(await contrastViolations(page, '[role="dialog"] [role="alert"]')).toEqual([]);
    });
  }

  // 違反の行のクリックでその入力欄へフォーカスを移す（正常系）
  test("failure_summary_row_click", async ({ page }) => {
    // 準備
    await open(page, {
      putSettings: () =>
        problem(422, {
          errors: [{ path: "sources[2].scope.read", reason: "空の文字列があります。" }],
        }),
    });
    await openAdd(page);
    await fillValid(page);
    await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
    // 実行
    await dialog(page).getByRole("alert").getByText("空の文字列があります").click();
    // 検証
    await expect(page.getByLabel("読み取りの範囲")).toBeFocused();
  });
});

test.describe("削除の確認", () => {
  for (const colorScheme of ["light", "dark"] as const) {
    // 削除の確定ボタンの文字と背景が axe の color-contrast を満たす（正常系）
    test(`delete_confirm_contrast_${colorScheme}`, async ({ page }) => {
      // 準備
      await page.emulateMedia({ colorScheme });
      await open(page);
      await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", colorScheme);
      await page.getByRole("button", { name: "sample を削除" }).click();
      // 実行
      const confirm = deleteConfirm(page).getByRole("button", { name: "削除" });
      await expect(confirm).toBeVisible();
      // 検証
      expect(await contrastViolations(page, '[role="dialog"]')).toEqual([]);
    });
  }

  // タイトルに `{id} を削除しますか?` を出す（正常系）
  test("delete_title", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "sample を削除" }).click();
    await expect(deleteConfirm(page).getByRole("heading", { name: "sample を削除しますか?" })).toBeVisible();
  });

  // 説明に削除で起きることと起きないことを出す（正常系）
  test("delete_description", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "sample を削除" }).click();
    await expect(
      deleteConfirm(page).getByText(
        "端末の設定から sample の行を削除し、配信から除外します。フォルダ /home/me/sample と文書は削除しません。",
      ),
    ).toBeVisible();
  });

  // キャンセルに初期フォーカスがあり、クリックと Esc で閉じて削除ボタンへフォーカスを戻す（正常系）
  test("delete_cancel", async ({ page }) => {
    // 準備
    await open(page);
    const trigger = page.getByRole("button", { name: "sample を削除" });
    await trigger.click();
    const cancel = deleteConfirm(page).getByRole("button", { name: "キャンセル" });
    await expect(cancel).toBeFocused();
    // 実行
    await page.keyboard.press("Escape");
    // 検証
    await expect(deleteConfirm(page)).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  // 外側のクリックはキャンセルと同じで、削除せずに閉じて削除ボタンへフォーカスを戻す（正常系）
  test("delete_outside_click", async ({ page }) => {
    // 準備
    const api = await open(page);
    const trigger = page.getByRole("button", { name: "sample を削除" });
    await trigger.click();
    await expect(deleteConfirm(page)).toBeVisible();
    // 実行
    await closeBy(deleteConfirm(page), "outside");
    // 検証
    await expect(deleteConfirm(page)).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(api.callsOf("putSettings")).toHaveLength(0);
  });

  // 保存の応答を待つ間は、外側のクリックと Esc で閉じない（正常系）
  test("delete_not_closed_while_saving", async ({ page }) => {
    // 準備
    await open(page);
    const release = await holdSave(page);
    await page.getByRole("button", { name: "sample を削除" }).click();
    const confirm = deleteConfirm(page).getByRole("button", { name: "削除" });
    await confirm.click();
    await expect(confirm).toBeDisabled();
    // 実行
    await closeBy(deleteConfirm(page), "outside");
    await closeBy(deleteConfirm(page), "escape");
    await settle(page);
    // 検証
    await expect(deleteConfirm(page)).toBeVisible();
    release();
    await expect(deleteConfirm(page)).toHaveCount(0);
  });

  // 確定でその行を除いた sources[] を丸ごと送信し、200 で閉じて一覧を再取得し通知を出す（正常系）
  test("delete_confirm_success", async ({ page }) => {
    // 準備
    let removed = false;
    const api = await open(page, {
      settings: () => ({
        body: settingsView(
          removed ? [settingsSource("knowledge")] : [settingsSource("sample"), settingsSource("knowledge")],
        ),
      }),
      putSettings: () => {
        removed = true;
        return { body: { sources: [] } };
      },
    });
    await page.getByRole("button", { name: "sample を削除" }).click();
    // 実行
    await deleteConfirm(page).getByRole("button", { name: "削除" }).click();
    // 検証
    await expect(deleteConfirm(page)).toHaveCount(0);
    await expect(page.getByText(TOAST)).toBeVisible();
    await expect(page.getByRole("button", { name: "sample を削除" })).toHaveCount(0);
    const body = api.callsOf("putSettings")[0]?.request.body as {
      sources: { id: string }[];
    };
    expect(body.sources.map((row) => row.id)).toEqual(["knowledge"]);
  });

  // 失敗したらダイアログを開いたまま、保存できなかったことを出す（異常系）
  test("delete_confirm_failure", async ({ page }) => {
    // 準備
    await open(page, {
      putSettings: () => problem(500, { detail: "端末の設定を書き込めませんでした" }),
    });
    await page.getByRole("button", { name: "sample を削除" }).click();
    // 実行
    await deleteConfirm(page).getByRole("button", { name: "削除" }).click();
    // 検証
    await expect(deleteConfirm(page).getByRole("alert")).toHaveText("端末の設定を保存できませんでした。");
    await expect(deleteConfirm(page).getByRole("button", { name: "削除" })).toBeEnabled();
  });

  // 保存の応答を待つ間は削除ボタンを押せなくする（正常系）
  test("delete_confirm_disabled_while_saving", async ({ page }) => {
    await open(page, {
      putSettings: () => ({ body: { sources: [] }, delayMs: 1500 }),
    });
    await page.getByRole("button", { name: "sample を削除" }).click();
    const confirm = deleteConfirm(page).getByRole("button", { name: "削除" });
    await confirm.click();
    await expect(confirm).toBeDisabled();
  });
});

test.describe("入力チェック", () => {
  const submitEmpty = async (page: Page) => {
    await open(page);
    await openAdd(page);
  };
  const submit = (page: Page) =>
    dialog(page).getByRole("button", { name: "追加", exact: true }).click();

  // 配信元の ID が空のとき、入力欄の下にエラーを出す（異常系）
  test("id_input_check_when_empty", async ({ page }) => {
    await submitEmpty(page);
    await submit(page);
    await expect(dialog(page).getByText("配信元の ID を入力してください。")).toBeVisible();
  });

  // 英小文字・数字・ハイフン以外の文字があるとき、エラーを出す（異常系）
  test("id_input_check_when_invalid_char", async ({ page }) => {
    await submitEmpty(page);
    await page.getByLabel("配信元の ID").fill("Sample_1");
    await submit(page);
    await expect(
      dialog(page).getByText("配信元の ID に使用できない文字があります。英小文字・数字・ハイフンで入力してください。"),
    ).toBeVisible();
  });

  // 他の行の ID と重なるとき、エラーを出す（異常系）
  test("id_input_check_when_duplicated", async ({ page }) => {
    await submitEmpty(page);
    await page.getByLabel("配信元の ID").fill("sample");
    await submit(page);
    await expect(
      dialog(page).getByText("配信元の ID sample は既に使用されています。別の ID を入力してください。"),
    ).toBeVisible();
  });

  // 一度出た後は入力のたびに検証する（異常系）
  test("id_input_check_revalidates_on_input", async ({ page }) => {
    await submitEmpty(page);
    await submit(page);
    const message = dialog(page).getByText("配信元の ID を入力してください。");
    await expect(message).toBeVisible();
    await page.getByLabel("配信元の ID").fill("ok");
    await expect(message).toHaveCount(0);
  });

  // 設定ファイルが空の行しか無いとき、エラーを出す（異常系）
  test("config_input_check_when_blank", async ({ page }) => {
    await submitEmpty(page);
    await page.getByRole("textbox", { name: /^設定ファイル/ }).fill("\n  \n");
    await submit(page);
    await expect(dialog(page).getByText("設定ファイルを 1 つ以上入力してください。")).toBeVisible();
  });

  // 読み取りの範囲が空の行しか無いとき、エラーを出す（異常系）
  test("read_input_check_when_blank", async ({ page }) => {
    await submitEmpty(page);
    await submit(page);
    await expect(dialog(page).getByText("読み取りの範囲を 1 つ以上入力してください。")).toBeVisible();
  });

  // 読み取りの範囲に空の行を含むとき、エラーを出す（異常系）
  test("read_input_check_when_contains_blank", async ({ page }) => {
    await submitEmpty(page);
    await page.getByLabel("読み取りの範囲").fill("/a/**\n\n/b/**");
    await submit(page);
    await expect(
      dialog(page).getByText("読み取りの範囲に空の行があります。空の行を削除してください。"),
    ).toBeVisible();
  });

  // 書き込みの範囲に空の行を含むとき、エラーを出す（異常系）
  test("write_input_check_when_contains_blank", async ({ page }) => {
    await submitEmpty(page);
    await page.getByLabel("書き込みの範囲").fill("/a/**\n\n/b/**");
    await submit(page);
    await expect(
      dialog(page).getByText("書き込みの範囲に空の行があります。空の行を削除してください。"),
    ).toBeVisible();
  });
});

const UNREACHABLE = {
  detail: "project-index（http://127.0.0.1:8786）に接続できませんでした。接続を拒否されました（Connection refused）",
  projectIndex: {
    address: "http://127.0.0.1:8786",
    reason: "接続を拒否されました（Connection refused）",
  },
};

/** project-index が配信元を読み込み中の 503 の本文 */
const SOURCE_LOADING = {
  detail: "project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。",
  projectIndex: {
    address: "http://127.0.0.1:8786",
    reason: "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）",
    kind: "loading",
  },
};

test.describe("project-index から受け取れないときの表示", () => {
  // 端末の設定の取得が 503 のとき、配信元の一覧の代わりに接続先と理由を出し、配信元の追加を押せなくする（異常系）
  test("project_index_unreachable_alert", async ({ page }) => {
    // 準備
    const api = await mockApi(page, { settings: () => problem(503, UNREACHABLE) });
    // 実行
    await page.goto("/_settings");
    const alert = page.getByRole("alert").filter({ hasText: "project-index に接続できませんでした" });
    await expect(alert).toBeVisible();
    const before = api.callsOf("settings").length;
    await alert.getByRole("button", { name: "再読み込み" }).click();
    // 検証
    await expect(alert.locator("dd")).toHaveText([
      "http://127.0.0.1:8786",
      "接続を拒否されました（Connection refused）",
    ]);
    const add = page.getByRole("button", { name: "配信元を追加" });
    await expect(add).toBeDisabled();
    await expect(add).toHaveAccessibleDescription("project-index に接続できませんでした");
    await expect.poll(() => api.callsOf("settings").length).toBeGreaterThan(before);
  });

  for (const { status, kind, title } of [
    { status: 502, kind: "failed", title: "project-index が要求を処理できませんでした" },
    { status: 503, kind: "timeout", title: "project-index から応答がありませんでした" },
    { status: 503, kind: "loading", title: "project-index が配信元を読み込み中です" },
  ]) {
    // 端末の設定の取得が 502・503 の timeout ・loading のとき、理由の種類ごとの見出しを出し、起動の案内を出さない（異常系）
    test(`project_index_${kind}_alert`, async ({ page }) => {
      // 準備
      await mockApi(page, {
        settings: () =>
          problem(status, {
            detail: title,
            projectIndex: { address: "http://127.0.0.1:8786", reason: "x", kind },
          }),
      });
      // 実行
      await page.goto("/_settings");
      // 検証
      // 通知（role="alert"）にも同じ文言が出るため、見出しを読み上げ名に持つ案内で探す
      const alert = page.getByRole("alert", { name: title });
      await expect(alert).toBeVisible();
      await expect(alert).not.toContainText("project-index を起動してから");
      await expect(page.getByRole("button", { name: "配信元を追加" })).toHaveAccessibleDescription(title);
    });
  }
});

test.describe("配信元の一覧の取得の失敗", () => {
  const TITLE = "配信元の一覧を取得できませんでした";

  // 502・503 以外の失敗で、一覧の代わりに見出しと理由を出し、配信元の追加を押せなくし、再読み込みで一覧を出す（異常系）
  test("sources_fetch_failed", async ({ page }) => {
    // 準備
    let failing = true;
    await mockApi(page, {
      settings: () => (failing ? problem(500, { detail: "端末の設定の取得に失敗しました" }) : { body: settingsView() }),
    });
    // 実行
    await page.goto("/_settings");
    // 検証
    const alert = page.getByRole("main").getByRole("alert").filter({ hasText: TITLE });
    await expect(alert).toContainText("端末の設定の取得に失敗しました");
    await expect(page.getByRole("table")).toHaveCount(0);
    const add = page.getByRole("button", { name: "配信元を追加" });
    await expect(add).toBeDisabled();
    await expect(add).toHaveAccessibleDescription(TITLE);
    // 実行（再読み込み）
    failing = false;
    await alert.getByRole("button", { name: "再読み込み" }).click();
    // 検証（再読み込み）
    await expect(page.getByRole("table")).toBeVisible();
    await expect(alert).toHaveCount(0);
    await expect(add).toBeEnabled();
  });

  // Problem Details の無い失敗では、理由に状態コードを出す（異常系）
  test("sources_fetch_failed_without_detail", async ({ page }) => {
    // 準備
    await mockApi(page);
    await page.route("**/_api/settings/sources", (route) => route.fulfill({ status: 500, body: "error" }));
    // 実行
    await page.goto("/_settings");
    // 検証
    await expect(page.getByRole("main").getByRole("alert").filter({ hasText: TITLE })).toContainText("HTTP 500");
  });

  for (const { name, reason } of NO_RESPONSES) {
    // 応答が無いと、理由を出して配信元の追加を押せなくし、スマホ幅でも横にはみ出さない（異常系）
    test(`sources_fetch_no_response_${name}`, async ({ page }) => {
      // 準備
      await page.setViewportSize({ width: 390, height: 844 });
      await mockApi(page);
      await dropResponse(page, { path: /\/_api\/settings\/sources$/, method: "GET", how: name });
      // 実行
      await page.goto("/_settings");
      // 検証
      const alert = page.getByRole("main").getByRole("alert").filter({ hasText: TITLE });
      await expect(alert).toContainText(reason);
      await expect(page.getByRole("button", { name: "配信元を追加" })).toBeDisabled();
      expect(await alert.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    });
  }
});

test.describe("保存の失敗の表示", () => {
  const UNCONFIRMED = "端末の設定が保存されたかを確認できませんでした。";
  const TIMEOUT_DETAIL =
    "project-index（http://127.0.0.1:8786）から応答がありませんでした。待つ上限の 60 秒を超えました。上限は、端末の設定の timeouts.project_index.read_sec で変更できます。";

  /** 失敗を、開いたままのダイアログの中の警告 1 件のみに出し、画面の右下の通知には出さない */
  const expectOnlyInDialog = async (page: Page, text: string) => {
    await expect(dialog(page).getByRole("alert")).toHaveText(text);
    await expect(page.getByRole("alert")).toHaveCount(1);
  };

  /** 配信元の追加を保存する */
  const saveAdded = async (page: Page) => {
    await openAdd(page);
    await fillValid(page);
    await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
  };

  /** sample を削除して保存する */
  const saveDeleted = async (page: Page) => {
    await page.getByRole("button", { name: "sample を削除" }).click();
    await deleteConfirm(page).getByRole("button", { name: "削除" }).click();
  };

  for (const [operation, save] of [["add", saveAdded], ["delete", saveDeleted]] as const) {
    // 保存が時間切れの 503 のとき、保存されたかを確認できなかったことと、理由・再読み込みでの確認を出す（異常系）
    test(`save_unconfirmed_alert_when_${operation}_timed_out`, async ({ page }) => {
      // 準備
      await open(page, {
        putSettings: () =>
          problem(503, {
            detail: TIMEOUT_DETAIL,
            projectIndex: { address: "http://127.0.0.1:8786", reason: "待つ上限の 60 秒を超えました。", kind: "timeout" },
            outcomeUnknown: true,
          }),
      });
      // 実行
      await save(page);
      // 検証
      await expectOnlyInDialog(page, `${UNCONFIRMED}${TIMEOUT_DETAIL}再読み込みして確認してください。`);
    });

    // 保存の応答が無いとき、保存されたかを確認できなかったことと、理由・再読み込みでの確認を出す（異常系）
    test(`save_unconfirmed_alert_when_${operation}_no_response`, async ({ page }) => {
      // 準備
      await mockApi(page);
      await dropResponse(page, { path: /\/_api\/settings\/sources$/, method: "PUT", how: "timeout" });
      await page.goto("/_settings");
      // 実行
      await save(page);
      // 検証
      await expectOnlyInDialog(page, `${UNCONFIRMED}${NO_RESPONSES[0].reason}再読み込みして確認してください。`);
    });
  }

  for (const { name, status, kind, detail } of [
    {
      name: "disconnected",
      status: 503,
      kind: "unreachable",
      detail: "project-index（http://127.0.0.1:8786）に接続できませんでした。通信に失敗しました（ReadError）",
    },
    {
      name: "refetch_failed",
      status: 502,
      kind: "failed",
      detail: "project-index（http://127.0.0.1:8786）が要求を処理できませんでした。失敗しました。",
    },
  ]) {
    // 保存の送信後の切断と、保存の後の再取得の失敗のとき、保存されたかを確認できなかったことと、理由・再読み込みでの確認を出す（異常系）
    test(`save_unconfirmed_alert_when_${name}`, async ({ page }) => {
      // 準備
      await open(page, {
        putSettings: () =>
          problem(status, {
            detail,
            projectIndex: { address: "http://127.0.0.1:8786", reason: "x", kind },
            outcomeUnknown: true,
          }),
      });
      // 実行
      await saveAdded(page);
      // 検証
      await expectOnlyInDialog(page, `${UNCONFIRMED}${detail}再読み込みして確認してください。`);
    });
  }

  // 保存の後の再取得が読み込み中のとき、再保存を案内せず、待ってからの再読み込みでの確認を出す（異常系）
  test("save_unconfirmed_alert_when_refetch_source_loading", async ({ page }) => {
    // 準備
    await open(page, { putSettings: () => problem(503, { ...SOURCE_LOADING, outcomeUnknown: true }) });
    // 実行
    await saveAdded(page);
    // 検証
    await expectOnlyInDialog(
      page,
      `${UNCONFIRMED}project-index が配信元を読み込み中です。しばらく待ってから、再読み込みして確認してください。`,
    );
  });

  // 保存が読み込み中の 503 のとき、保存できなかったことと、時間を空けた再実行を出す（異常系）
  test("save_failure_alert_when_source_loading", async ({ page }) => {
    // 準備
    await open(page, { putSettings: () => problem(503, SOURCE_LOADING) });
    // 実行
    await saveAdded(page);
    // 検証
    await expectOnlyInDialog(page, `端末の設定を保存できませんでした。${SOURCE_LOADING.detail}`);
  });

  // 保存が 503 のとき、ダイアログを開いたまま入力を残し、失敗と接続先・理由を出す（異常系）
  test("save_failure_alert_when_unreachable", async ({ page }) => {
    // 準備
    await open(page, { putSettings: () => problem(503, UNREACHABLE) });
    await openAdd(page);
    await fillValid(page);
    // 実行
    await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
    // 検証
    await expectOnlyInDialog(page, `端末の設定を保存できませんでした。${UNREACHABLE.detail}`);
    await expect(page.getByLabel("配信元の ID")).toHaveValue("extra");
  });

  for (const status of [400, 422]) {
    // 削除が検証の違反で失敗したとき、違反したキーと理由を `、` でつないで出す（異常系）
    test(`delete_failure_alert_when_${String(status)}`, async ({ page }) => {
      // 準備
      await open(page, {
        putSettings: () =>
          problem(status, {
            errors: [
              { path: "sources[0].config", reason: "設定ファイルが見つかりません" },
              { path: "sources[0].scope.read", reason: "空の文字列があります" },
            ],
          }),
      });
      // 実行
      await saveDeleted(page);
      // 検証
      await expectOnlyInDialog(
        page,
        "端末の設定を保存できませんでした。sources[0].config: 設定ファイルが見つかりません、sources[0].scope.read: 空の文字列があります",
      );
    });
  }

  // 次に送信すると、前の失敗の表示を消す（正常系）
  test("save_failure_alert_cleared_on_resend", async ({ page }) => {
    // 準備
    const replies = [problem(503, UNREACHABLE), { body: { sources: [] }, delayMs: 1500 }];
    await open(page, { putSettings: () => replies.shift() ?? problem(500) });
    await saveAdded(page);
    await expect(dialog(page).getByRole("alert")).toBeVisible();
    // 実行
    await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
    // 検証
    await expect(dialog(page).getByRole("alert")).toHaveCount(0);
    await expect(page.getByText(TOAST)).toBeVisible();
  });

  // ダイアログを閉じて開き直すと、前の失敗の表示を出さない（正常系）
  test("save_failure_alert_cleared_on_close", async ({ page }) => {
    // 準備
    await open(page, { putSettings: () => problem(503, UNREACHABLE) });
    await saveDeleted(page);
    await expect(deleteConfirm(page).getByRole("alert")).toBeVisible();
    // 実行
    await closeBy(deleteConfirm(page), "cancel_button");
    await expect(deleteConfirm(page)).toHaveCount(0);
    await page.getByRole("button", { name: "sample を削除" }).click();
    // 検証
    await expect(deleteConfirm(page)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
});

test.describe("範囲の外からの参照の補足", () => {
  // outsideRead が false の行だけ、ID の下に `範囲の外から参照できません` を出す（正常系）
  test("outside_read_note", async ({ page }) => {
    await open(page, {
      settings: withSources(
        settingsSource("sample", { outsideRead: false }),
        settingsSource("knowledge"),
      ),
    });
    const rows = page.getByRole("row");
    await expect(rows.filter({ hasText: "sample" })).toContainText("範囲の外から参照できません");
    await expect(rows.filter({ hasText: "knowledge" })).not.toContainText(
      "範囲の外から参照できません",
    );
  });
});

test.describe("範囲の外からの参照のスイッチ", () => {
  // `範囲の外から参照できるようにする` の文字の上も、押せるカーソルにする（正常系）
  test("outside_read_switch_cursor", async ({ page }) => {
    await open(page);
    await openAdd(page);
    expect(await cursorAt(dialog(page).getByText("範囲の外から参照できるようにする", { exact: true }))).toBe("pointer");
  });

  // 見出しに `範囲の外からの参照` を出し、追加はオンで補助文を出す（正常系）
  test("outside_read_switch_when_add", async ({ page }) => {
    await open(page);
    await openAdd(page);
    const group = dialog(page).getByRole("group", { name: "範囲の外からの参照" });
    await expect(group.getByRole("switch", { name: "範囲の外から参照できるようにする" })).toBeChecked();
    await expect(
      dialog(page).getByText("オフにすると、読み取りの範囲に当たらない作業場所からは参照できません。"),
    ).toBeVisible();
  });

  // 編集は行の outsideRead を初期値にし、オフで保存すると outside_read: false を送信する（正常系）
  test("outside_read_switch_when_edit", async ({ page }) => {
    // 準備
    const api = await open(page, {
      settings: withSources(settingsSource("sample", { outsideRead: false }), settingsSource("knowledge")),
    });
    await openEdit(page, "knowledge");
    const toggle = dialog(page).getByRole("switch", { name: "範囲の外から参照できるようにする" });
    await expect(toggle).toBeChecked();
    // 実行
    await toggle.click();
    await dialog(page).getByRole("button", { name: "保存", exact: true }).click();
    // 検証
    await expect(dialog(page)).toHaveCount(0);
    const body = api.callsOf("putSettings")[0]?.request.body as {
      sources: { id: string; outside_read?: boolean }[];
      expectedVersion?: string;
    };
    expect(body.sources.map((row) => [row.id, row.outside_read])).toEqual([
      ["sample", false],
      ["knowledge", false],
    ]);
    expect(body.expectedVersion).toBe("v1");
  });
});

test.describe("他の変更の表示", () => {
  // 保存が 409 なら、ダイアログを開いたまま入力を残し、Alert を出して一覧を取り直す（異常系）
  test("save_conflict", async ({ page }) => {
    // 準備
    let conflicted = false;
    const api = await open(page, {
      settings: () => ({
        body: { ...settingsView(), version: conflicted ? "v2" : "v1" },
      }),
      putSettings: () => {
        if (conflicted) return { body: { sources: [] } };
        conflicted = true;
        return problem(409, { current: "v2" });
      },
    });
    await openAdd(page);
    await fillValid(page);
    // 実行
    await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
    // 検証
    const alert = dialog(page).getByRole("alert");
    await expect(alert).toContainText("他の変更があったため保存できませんでした");
    await expect(dialog(page).getByLabel("配信元の ID")).toHaveValue("extra");
    // 取り直した一覧の version で保存し直す
    await expect.poll(() => api.callsOf("settings").length).toBeGreaterThan(1);
    await dialog(page).getByRole("button", { name: "追加", exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    const versions = api
      .callsOf("putSettings")
      .map((call) => (call.request.body as { expectedVersion?: string }).expectedVersion);
    expect(versions).toEqual(["v1", "v2"]);
  });
});

test.describe("配信元が削除されたときの表示", () => {
  // 409 の後に取り直した一覧に編集していた配信元が無ければ、表示を出して保存ボタンを無効にする（異常系）
  test("save_after_source_removed", async ({ page }) => {
    // 準備
    let conflicted = false;
    const api = await open(page, {
      settings: () => ({
        body: settingsView(
          conflicted ? [settingsSource("knowledge")] : [settingsSource("sample"), settingsSource("knowledge")],
        ),
      }),
      putSettings: () => {
        conflicted = true;
        return problem(409, { current: "v2" });
      },
    });
    await openEdit(page, "sample");
    // 実行
    await dialog(page).getByRole("button", { name: "保存", exact: true }).click();
    // 検証
    await expect(dialog(page).getByRole("alert")).toContainText(
      "配信元が削除されたため保存できませんでした",
    );
    await expect(dialog(page).getByRole("button", { name: "保存", exact: true })).toBeDisabled();
    expect(api.callsOf("putSettings")).toHaveLength(1);
  });
});

test.describe("削除の他の変更の表示", () => {
  // 削除の保存が 409 なら、ダイアログを開いたまま Alert を出す（異常系）
  test("delete_conflict", async ({ page }) => {
    // 準備
    await open(page, { putSettings: () => problem(409, { current: "v2" }) });
    await page.getByRole("button", { name: "sample を削除" }).click();
    // 実行
    await deleteConfirm(page).getByRole("button", { name: "削除" }).click();
    // 検証
    await expect(deleteConfirm(page).getByRole("alert")).toContainText(
      "他の変更があったため削除できませんでした",
    );
  });
});

test.describe("削除する配信元が削除されたときの表示", () => {
  // 409 の後に取り直した一覧に削除する配信元が無ければ、表示を出して削除ボタンを無効にする（異常系）
  test("delete_after_source_removed", async ({ page }) => {
    // 準備
    let conflicted = false;
    await open(page, {
      settings: () => ({
        body: settingsView(
          conflicted ? [settingsSource("knowledge")] : [settingsSource("sample"), settingsSource("knowledge")],
        ),
      }),
      putSettings: () => {
        conflicted = true;
        return problem(409, { current: "v2" });
      },
    });
    await page.getByRole("button", { name: "sample を削除" }).click();
    // 実行
    await deleteConfirm(page).getByRole("button", { name: "削除" }).click();
    // 検証
    const confirm = deleteConfirm(page);
    await expect(confirm.getByRole("alert")).toContainText("配信元が削除されたため削除できませんでした");
    await expect(confirm.getByRole("button", { name: "削除" })).toBeDisabled();
    await expect(confirm.getByRole("heading", { name: "sample を削除しますか?" })).toBeVisible();
  });
});

test.describe("読み書きの方法のセレクト", () => {
  // 追加は `自動` を選んだ状態で、選択肢は `自動`・`Git`・`ディスク`、補足に自動の説明を出す（正常系）
  test("storage_select_when_add", async ({ page }) => {
    await open(page);
    await openAdd(page);
    const storage = dialog(page).getByRole("combobox", { name: /読み書きの方法/ });
    await expect(storage).toHaveValue("自動");
    await expect(
      dialog(page).getByText(
        "自動は、フォルダが Git の作業ツリーの中なら Git、外ならディスクで読み書きします。コミットしないフォルダはディスクを選択します。",
      ),
    ).toBeVisible();
    await storage.click();
    await expect(page.getByRole("option")).toHaveText(["自動", "Git", "ディスク"]);
  });

  // 保存済みの値を持つ行は、その値を選んだ状態で、選択肢は `Git`・`ディスク` だけにする（正常系）
  test("storage_select_when_stored", async ({ page }) => {
    await open(page, {
      settings: withSources(settingsSource("local", { storage: { type: "disk" } })),
    });
    await openEdit(page, "local");
    const storage = dialog(page).getByRole("combobox", { name: /読み書きの方法/ });
    await expect(storage).toHaveValue("ディスク");
    await expect(
      dialog(page).getByText(
        "Git はコミットから読み、ディスクはフォルダのファイルをそのまま読みます。保存済みの読み書きの方法は自動に戻せません。",
      ),
    ).toBeVisible();
    await storage.click();
    await expect(page.getByRole("option")).toHaveText(["Git", "ディスク"]);
  });

  // ディスクを選んで保存すると、その行に storage を送信し、他の行は取得した storage のまま送信する（正常系）
  test("storage_select_when_saved", async ({ page }) => {
    // 準備
    const api = await open(page, {
      settings: withSources(
        settingsSource("local", { storage: { type: "disk" } }),
        settingsSource("knowledge"),
      ),
    });
    await openEdit(page, "knowledge");
    // 実行
    await dialog(page).getByRole("combobox", { name: /読み書きの方法/ }).click();
    await page.getByRole("option", { name: "ディスク" }).click();
    await dialog(page).getByRole("button", { name: "保存", exact: true }).click();
    // 検証
    await expect(dialog(page)).toHaveCount(0);
    const body = api.callsOf("putSettings")[0]?.request.body as {
      sources: { id: string; storage?: { type: string } }[];
    };
    expect(body.sources.map((row) => [row.id, row.storage])).toEqual([
      ["local", { type: "disk" }],
      ["knowledge", { type: "disk" }],
    ]);
  });
});

test.describe("配信元のダイアログの閉じ方", () => {
  for (const operation of ["outside", "close_button"] as const) {
    // 未入力なら確認を挟まずに閉じ、開いたボタンへフォーカスを戻す（正常系）
    test(`dialog_close_when_clean_${operation}`, async ({ page }) => {
      // 準備
      await open(page);
      await openAdd(page);
      // 実行
      await closeBy(sourceDialog(page), operation);
      await settle(page);
      // 検証
      await expect(dialog(page)).toHaveCount(0);
      await expect(page.getByRole("button", { name: "配信元を追加" })).toBeFocused();
    });
  }

  // 変えた値を元に戻すと未入力の扱いに戻り、確認を挟まずに閉じて編集ボタンへフォーカスを戻す（正常系）
  test("dialog_close_when_reverted", async ({ page }) => {
    // 準備
    await open(page);
    await openEdit(page, "sample");
    const config = page.getByRole("textbox", { name: /^設定ファイル/ });
    const initial = await config.inputValue();
    await config.fill("/home/me/changed.yaml");
    await config.fill(initial);
    // 実行
    await closeBy(sourceDialog(page), "outside");
    await settle(page);
    // 検証
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "sample を編集" })).toBeFocused();
  });

  // 保存の応答を待つ間は、外側のクリックと Esc で閉じず、閉じるボタンとキャンセルを押せなくする（正常系）
  test("dialog_not_closed_while_saving", async ({ page }) => {
    // 準備
    await open(page);
    const release = await holdSave(page);
    await openAdd(page);
    await fillValid(page);
    await sourceDialog(page).getByRole("button", { name: "追加", exact: true }).click();
    await expect(sourceDialog(page).getByRole("button", { name: "閉じる", exact: true })).toBeDisabled();
    await expect(sourceDialog(page).getByRole("button", { name: "キャンセル" })).toBeDisabled();
    // 実行
    await closeBy(sourceDialog(page), "outside");
    await closeBy(sourceDialog(page), "escape");
    await settle(page);
    // 検証
    await expect(sourceDialog(page)).toBeVisible();
    await expect(discardConfirm(page)).toHaveCount(0);
    release();
    await expect(sourceDialog(page)).toHaveCount(0);
  });
});

test.describe("破棄の確認のダイアログ", () => {
  /** 配信元の ID を入力した追加のダイアログを開き、入力欄を返却する */
  const openFilled = async (page: Page) => {
    await open(page);
    await openAdd(page);
    const input = page.getByLabel("配信元の ID");
    await input.fill("extra");
    return input;
  };

  for (const operation of CLOSE_OPERATIONS) {
    // 入力済みで閉じようとすると確認を出し、取り消すと入力を残して元の要素へフォーカスを戻す（正常系）
    test(`source_discard_cancel_${operation}`, async ({ page }) => {
      // 準備
      const input = await openFilled(page);
      // 実行
      await closeBy(sourceDialog(page), operation);
      // 検証
      const confirm = discardConfirm(page);
      await expect(confirm).toContainText("配信元のダイアログに入力した内容は保存されていません。");
      await expect(confirm.getByRole("button", { name: "破棄して閉じる" })).toBeVisible();
      await expect(confirm.getByRole("button", { name: "キャンセル" })).toBeFocused();
      await closeBy(confirm, "cancel_button");
      await expect(confirm).toHaveCount(0);
      await expect(input).toHaveValue("extra");
      await expect(focusedBefore(sourceDialog(page), operation, input)).toBeFocused();
    });
  }

  for (const operation of DISMISS_OPERATIONS) {
    // 確認のキャンセル・外側のクリック・Esc は、確認のみを閉じて配信元のダイアログに戻る（正常系）
    test(`source_discard_dismiss_${operation}`, async ({ page }) => {
      // 準備
      const input = await openFilled(page);
      await closeBy(sourceDialog(page), "escape");
      await expect(discardConfirm(page)).toBeVisible();
      // 実行
      await closeBy(discardConfirm(page), operation);
      await settle(page);
      // 検証
      await expect(discardConfirm(page)).toHaveCount(0);
      await expect(input).toHaveValue("extra");
      await expect(input).toBeFocused();
    });
  }

  // 「破棄して閉じる」で配信元のダイアログも閉じ、開いたボタンへフォーカスを戻して、次は空から始める（正常系）
  test("source_discard_confirm", async ({ page }) => {
    // 準備
    const input = await openFilled(page);
    await closeBy(sourceDialog(page), "cancel_button");
    // 実行
    await discardConfirm(page).getByRole("button", { name: "破棄して閉じる" }).click();
    // 検証
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "配信元を追加" })).toBeFocused();
    await openAdd(page);
    await expect(input).toHaveValue("");
  });
});

test.describe("保存を待つ間の表示", () => {
  // 追加のボタンは保存の応答を待つ間、回る表示を出して押せなくする（正常系）
  test("submit_spinner_while_saving", async ({ page }) => {
    await open(page, {
      putSettings: () => ({ body: { sources: [] }, delayMs: 1500 }),
    });
    await openAdd(page);
    await fillValid(page);
    const submit = dialog(page).getByRole("button", { name: "追加", exact: true });

    await submit.click();

    await expect(submit).toBeDisabled();
    await expect(submit).toHaveAttribute("data-loading", "true");
    await expect(submit.locator(".mantine-Loader-root")).toBeVisible();
  });
});

test.describe("移動の確認のダイアログ", () => {
  /** 文書の画面から設定画面へ移り、配信元の ID を入力した追加のダイアログを開く */
  const openFilledFromDocument = async (page: Page) => {
    await mockApi(page);
    await page.goto("/sample/docs/doc-1");
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await page.getByLabel("設定", { exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("設定");
    await openAdd(page);
    await page.getByLabel("配信元の ID").fill("extra");
  };

  for (const operation of ["outside", "escape"] as const) {
    // 外側のクリックと Esc はキャンセルと同じで、確認のみを閉じて設定画面に残り、元の入力欄へフォーカスを戻す（正常系）
    test(`navigation_confirm_dismiss_${operation}`, async ({ page }) => {
      // 準備
      await openFilledFromDocument(page);
      await page.goBack();
      const confirm = page.getByRole("dialog", { name: LEAVE_CONFIRM });
      await expect(confirm.getByRole("button", { name: "キャンセル" })).toBeFocused();
      // 実行
      await closeBy(confirm, operation);
      await settle(page);
      // 検証
      await expect(confirm).toHaveCount(0);
      await expect(discardConfirm(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/_settings$/);
      await expect(page.getByLabel("配信元の ID")).toHaveValue("extra");
      await expect(page.getByLabel("配信元の ID")).toBeFocused();
    });
  }

  // 破棄の確認を開いたままブラウザの戻るを押すと、移動の確認に置き換える。取り消すと元の入力欄へフォーカスを戻す（正常系）
  test("navigation_confirm_replaces_discard", async ({ page }) => {
    // 準備
    await openFilledFromDocument(page);
    await closeBy(sourceDialog(page), "escape");
    await expect(discardConfirm(page)).toBeVisible();
    // 実行
    await page.goBack();
    // 検証
    const confirm = page.getByRole("dialog", { name: LEAVE_CONFIRM });
    await expect(confirm).toBeVisible();
    await expect(discardConfirm(page)).toHaveCount(0);
    await closeBy(confirm, "cancel_button");
    await expect(confirm).toHaveCount(0);
    await expect(page).toHaveURL(/\/_settings$/);
    await expect(page.getByLabel("配信元の ID")).toHaveValue("extra");
    await expect(page.getByLabel("配信元の ID")).toBeFocused();
  });

  // 配信元のダイアログに入力したままブラウザの戻るを押すと確認のダイアログを出し、キャンセルで設定画面に残る（正常系）
  test("navigation_confirm_cancel", async ({ page }) => {
    await mockApi(page);
    await page.goto("/sample/docs/doc-1");
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await page.getByLabel("設定", { exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("設定");
    await openAdd(page);
    await page.getByLabel("配信元の ID").fill("extra");

    await page.goBack();

    const confirm = page.getByRole("dialog", { name: LEAVE_CONFIRM });
    await expect(confirm).toContainText(LEAVE_CONFIRM);
    await expect(confirm).toContainText("配信元のダイアログに入力した内容は保存されていません。");
    await confirm.getByRole("button", { name: "キャンセル" }).click();
    await expect(page).toHaveURL(/\/_settings$/);
    await expect(page.getByLabel("配信元の ID")).toHaveValue("extra");
  });

  // 「破棄して移動」を押すと前の画面へ移る（正常系）
  test("navigation_confirm_discard", async ({ page }) => {
    await mockApi(page);
    await page.goto("/sample/docs/doc-1");
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await page.getByLabel("設定", { exact: true }).click();
    await openAdd(page);
    await page.getByLabel("配信元の ID").fill("extra");

    await page.goBack();
    await page.getByRole("dialog", { name: LEAVE_CONFIRM }).getByRole("button", { name: "破棄して移動" }).click();

    await expect(page).toHaveURL(/\/sample\/docs\/doc-1$/);
  });
});

test.describe("操作のボタンのツールチップ", () => {
  // 編集のアイコンだけのボタンにポインタを合わせると `{配信元の ID} を編集` のツールチップを出す（正常系）
  test("edit_button_tooltip", async ({ page }) => {
    await open(page, { settings: withSources(settingsSource("alpha")) });

    await page.getByRole("button", { name: "alpha を編集" }).hover();

    await expect(page.getByText("alpha を編集", { exact: true })).toBeVisible();
  });
});

test.describe("CSS の応答が遅れた場合の列幅", () => {
  // 配信元の一覧の列幅が、CSS の応答が JS より遅れても、遅れが無い場合と同じになる（正常系）
  test("table_widths_when_stylesheet_delayed", async ({ page }) => {
    // 準備
    await open(page);
    const table = page.getByRole("table");
    const expected = await columnWidths(table);
    const stylesheet = await holdStylesheet(page);
    // 実行
    await page.reload({ waitUntil: "commit" });
    await stylesheet.release();
    // 検証
    await expect(table).toBeVisible();
    expect(await columnWidths(table)).toEqual(expected);
  });
});

test.describe("表の部品の読み込みの失敗", () => {
  const alertOf = (page: Page) => page.getByRole("main").getByRole("alert");
  const openWithoutTable = async (page: Page) => {
    await mockApi(page);
    await page.goto("/_settings");
  };

  // CSS の応答が無いまま上限が過ぎると、原因に上限の秒数と設定のキーを出す（異常系）
  test("table_load_failed_when_no_response", async ({ page }) => {
    // 準備
    await page.clock.install();
    await mockApi(page);
    const stylesheet = await holdStylesheet(page);
    // 実行
    await page.goto("/_settings", { waitUntil: "commit" });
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
      await expect(page.getByRole("table")).toHaveCount(0);
      // 実行（再読み込み）
      mdmark.recover();
      await alertOf(page).getByRole("button", { name: "再読み込み" }).click();
      // 検証（再読み込み）
      await expect(page.getByRole("table")).toBeVisible();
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

  // 配信元が 0 件の場合は、mdmark を読み込まず、警告を出さない（正常系）
  test("table_load_failed_when_no_sources", async ({ page }) => {
    // 準備
    const requested: string[] = [];
    page.on("request", (request) => requested.push(request.url()));
    await failMdmarkFile(page, "css");
    // 実行
    await open(page, { settings: () => ({ body: settingsView([]) }) });
    await page.waitForLoadState("networkidle");
    // 検証
    await expect(page.getByText("配信元はありません。")).toBeVisible();
    await expect(alertOf(page)).toHaveCount(0);
    expect(requested.filter((url) => Object.values<string>(MDMARK_FILES).includes(url))).toEqual([]);
  });
});
