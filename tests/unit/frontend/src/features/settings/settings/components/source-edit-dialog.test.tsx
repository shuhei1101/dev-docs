import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { useState } from "react";
import { expect, test, vi } from "vitest";

import { ConfirmDialogProvider } from "@/shared/components/confirm-dialog";
import { SourceEditDialog } from "@/features/settings/settings/components/source-edit-dialog";
import { clickOutside, nextTask, waitForClosed } from "@tests/helpers/dialog";
import { PROBLEM_HEADERS, problem, settingsSource } from "@tests/helpers/fixtures";
import { server } from "@tests/helpers/msw-server";
import { renderInRouter } from "@tests/helpers/render";

const sources = [settingsSource("a")];

const renderDialog = async (
  index: number | null,
  onOpenChange = vi.fn(),
  rows: unknown[] = sources,
  browser = false,
) => {
  const view = renderInRouter(
    <ConfirmDialogProvider>
      <SourceEditDialog open onOpenChange={onOpenChange} sources={rows as never} index={index} />
    </ConfirmDialogProvider>,
    "/_settings",
    undefined,
    { browser },
  );
  await screen.findByRole("dialog");
  return { onOpenChange, ...view };
};

/** 入力欄のラベルに出る文字（必須のマーカーを含む） */
const labelTextOf = (input: HTMLElement) => document.querySelector(`label[for="${input.id}"]`)?.textContent;

// 必須の項目のみに必須のマーカーを付け、「追加」を押すと、配信元を末尾に加えて保存し、ダイアログを閉じる（正常系）
test("test_source_edit_dialog", async () => {
  let body: { sources: { id: string }[] } | null = null;
  server.use(
    http.put("/_api/settings/sources", async ({ request }) => {
      body = (await request.json()) as typeof body;
      return HttpResponse.json({ sources: [{ id: "extra", status: "serving", errors: [] }] });
    }),
  );
  const { onOpenChange } = await renderDialog(null);

  for (const label of ["配信元の ID", "設定ファイル", "読み取りの範囲"]) {
    const input = screen.getByLabelText(new RegExp(`^${label}`));
    expect(input).toHaveAttribute("aria-required", "true");
    expect(labelTextOf(input)).toBe(`${label} *`);
  }
  for (const input of [
    screen.getByLabelText(/^書き込みの範囲/),
    screen.getByRole("combobox", { name: /読み書きの方法/ }),
  ]) {
    expect(input).not.toHaveAttribute("aria-required", "true");
    expect(labelTextOf(input)).not.toContain("*");
  }

  await userEvent.type(screen.getByLabelText(/配信元の ID/), "extra");
  await userEvent.type(screen.getByLabelText(/設定ファイル/), "/x/dev-docs.yaml");
  await userEvent.type(screen.getByLabelText(/読み取りの範囲/), "/x/**");
  await userEvent.click(screen.getByRole("button", { name: "追加" }));

  await waitFor(() => expect(body?.sources.at(-1)?.id).toBe("extra"));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
});

// 編集の場合、ID の入力欄の代わりに、対象の配信元の ID を出す（正常系）
test("test_source_edit_dialog_when_edit", async () => {
  await renderDialog(0);

  expect(screen.queryByLabelText(/配信元の ID/)).toBeNull();
  expect(screen.getByText("配信元 a")).toBeInTheDocument();
});

// 必須の項目が空の場合、項目ごとのエラーを出し、保存しない（異常系）
test("test_source_edit_dialog_when_invalid", async () => {
  const save = vi.fn(() => HttpResponse.json({ sources: [] }));
  server.use(http.put("/_api/settings/sources", save));
  await renderDialog(null);

  await userEvent.click(screen.getByRole("button", { name: "追加" }));

  expect(await screen.findByText("配信元の ID を入力してください。")).toBeInTheDocument();
  expect(screen.getByText("設定ファイルを 1 つ以上入力してください。")).toBeInTheDocument();
  expect(screen.getByText("読み取りの範囲を 1 つ以上入力してください。")).toBeInTheDocument();
  expect(save).not.toHaveBeenCalled();
});

// 範囲の外からの参照を無効にして保存すると、`outside_read` に `false` を送信する（正常系）
test("test_source_edit_dialog_when_outside_read", async () => {
  let body: { sources: Record<string, unknown>[] } | null = null;
  server.use(
    http.put("/_api/settings/sources", async ({ request }) => {
      body = (await request.json()) as typeof body;
      return HttpResponse.json({ sources: [{ id: "a", status: "serving", errors: [] }] });
    }),
  );
  await renderDialog(0);
  const toggle = screen.getByRole("switch", { name: "範囲の外から参照できるようにする" });

  expect(toggle).toBeChecked();
  await userEvent.click(toggle);
  await userEvent.click(screen.getByRole("button", { name: "保存" }));

  await waitFor(() => expect(body?.sources[0]).toMatchObject({ id: "a", outside_read: false }));
});

// ほかの変更と競合した場合、保存できなかった旨を出し、入力した内容を残して閉じない（異常系）
test("test_source_edit_dialog_when_conflict", async () => {
  server.use(
    http.put("/_api/settings/sources", () =>
      HttpResponse.json(problem(409, { current: "v2" }), { status: 409, headers: PROBLEM_HEADERS }),
    ),
  );
  const { onOpenChange } = await renderDialog(0);

  await userEvent.click(screen.getByRole("button", { name: "保存" }));

  expect(await screen.findByText("他の変更があったため保存できませんでした")).toBeInTheDocument();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
  expect(screen.getByLabelText(/設定ファイル/)).toHaveValue("/home/me/a/dev-docs.yaml");
});

// 「読み書きの方法」を選んで保存すると、選んだ方法を送信する（正常系）
test("test_source_edit_dialog_when_storage", async () => {
  let body: { sources: Record<string, unknown>[] } | null = null;
  server.use(
    http.put("/_api/settings/sources", async ({ request }) => {
      body = (await request.json()) as typeof body;
      return HttpResponse.json({ sources: [{ id: "a", status: "serving", errors: [] }] });
    }),
  );
  await renderDialog(0);
  const storage = screen.getByRole("combobox", { name: /読み書きの方法/ });

  expect(storage).toHaveValue("自動");
  await userEvent.click(storage);
  await userEvent.click(await screen.findByRole("option", { name: "ディスク" }));
  await userEvent.click(screen.getByRole("button", { name: "保存" }));

  await waitFor(() => expect(body?.sources[0]).toMatchObject({ id: "a", storage: { type: "disk" } }));
});

// 「読み書きの方法」を保存済みの場合、選択肢から「自動」を除き、戻せない旨を出す（正常系）
test("test_storage_field", async () => {
  const stored = [{ ...settingsSource("local"), storage: { type: "disk" } }];
  await renderDialog(0, vi.fn(), stored);
  const storage = screen.getByRole("combobox", { name: /読み書きの方法/ });

  expect(storage).toHaveValue("ディスク");
  expect(
    screen.getByText(
      "Git はコミットから読み、ディスクはフォルダのファイルをそのまま読みます。保存済みの読み書きの方法は自動に戻せません。",
    ),
  ).toBeInTheDocument();
  await userEvent.click(storage);
  expect(await screen.findByRole("option", { name: "Git" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "自動" })).toBeNull();
});

// 「読み書きの方法」を保存していない場合、「自動」を含む全ての選択肢と、自動の判定の説明を出す（正常系）
test("test_storage_field_when_not_stored", async () => {
  await renderDialog(null);
  const storage = screen.getByRole("combobox", { name: /読み書きの方法/ });

  expect(
    screen.getByText(
      "自動は、フォルダが Git の作業ツリーの中なら Git、外ならディスクで読み書きします。コミットしないフォルダはディスクを選択します。",
    ),
  ).toBeInTheDocument();
  await userEvent.click(storage);
  expect(await screen.findByRole("option", { name: "自動" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Git" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "ディスク" })).toBeInTheDocument();
});

const pendingSave = () => {
  server.use(http.put("/_api/settings/sources", () => new Promise<never>(() => {})));
};

const fireBeforeUnload = () => {
  const event = new Event("beforeunload", { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
};

const DISCARD_TITLE = "入力した内容を破棄して閉じますか?";

const editDialog = () => screen.getByRole("dialog", { name: /^配信元を(追加|編集)$/ });

// 未入力で外側をクリックすると、破棄を確認せずに閉じる（正常系）
test("test_source_edit_dialog_when_outside_click", async () => {
  const { onOpenChange } = await renderDialog(null);

  await clickOutside(editDialog());
  await nextTask();

  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(screen.queryByRole("dialog", { name: DISCARD_TITLE })).not.toBeInTheDocument();
});

// 入力後に外側のクリック・Esc・「閉じる」・「キャンセル」で破棄を確認し、取り消すと、入力した内容を残して閉じない（正常系）
test("test_source_edit_dialog_when_discard_cancelled", async () => {
  const { onOpenChange } = await renderDialog(null);
  await userEvent.type(await screen.findByLabelText(/配信元の ID/), "extra");
  const operations = [
    () => clickOutside(editDialog()),
    () => userEvent.keyboard("{Escape}"),
    () => userEvent.click(within(editDialog()).getByRole("button", { name: "閉じる" })),
    () => userEvent.click(within(editDialog()).getByRole("button", { name: "キャンセル" })),
  ];

  for (const operate of operations) {
    await operate();
    const confirm = await screen.findByRole("dialog", { name: DISCARD_TITLE });
    expect(confirm).toHaveTextContent("配信元のダイアログに入力した内容は保存されていません。");
    expect(within(confirm).getByRole("button", { name: "破棄して閉じる" })).toBeInTheDocument();
    await userEvent.click(within(confirm).getByRole("button", { name: "キャンセル" }));
    await waitForClosed(DISCARD_TITLE);
    expect(screen.getByLabelText(/配信元の ID/)).toHaveValue("extra");
  }
  expect(onOpenChange).not.toHaveBeenCalled();
});

// 入力後に破棄を確定すると、ダイアログを閉じる（正常系）
test("test_source_edit_dialog_when_discard_confirmed", async () => {
  const { onOpenChange } = await renderDialog(null);
  await userEvent.type(await screen.findByLabelText(/配信元の ID/), "extra");

  await clickOutside(editDialog());
  await userEvent.click(await screen.findByRole("button", { name: "破棄して閉じる" }));

  await waitFor(() => { expect(onOpenChange).toHaveBeenCalledWith(false); });
});

// 入力した内容を元に戻した場合、破棄を確認せずに閉じる（正常系）
test("test_source_edit_dialog_when_reverted", async () => {
  const { onOpenChange } = await renderDialog(0);
  const config = await screen.findByLabelText(/設定ファイル/);
  await userEvent.type(config, "x");
  await userEvent.type(config, "{Backspace}");

  await clickOutside(editDialog());
  await nextTask();

  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(screen.queryByRole("dialog", { name: DISCARD_TITLE })).not.toBeInTheDocument();
});

// 保存中は全てのボタンを無効にし、外側のクリックと Esc で、閉じる操作も破棄の確認も行わない（正常系）
test("test_source_edit_dialog_when_saving", async () => {
  pendingSave();
  const { onOpenChange } = await renderDialog(null);
  await userEvent.type(await screen.findByLabelText(/配信元の ID/), "extra");
  await userEvent.type(screen.getByLabelText(/設定ファイル/), "/x/dev-docs.yaml");
  await userEvent.type(screen.getByLabelText(/読み取りの範囲/), "/x/**");

  await userEvent.click(screen.getByRole("button", { name: "追加" }));

  const button = await screen.findByRole("button", { name: "追加" });
  await waitFor(() => expect(button).toBeDisabled());
  expect(button.querySelector('[aria-hidden="true"]')).not.toBeNull();
  expect(within(editDialog()).getByRole("button", { name: "閉じる" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "キャンセル" })).toBeDisabled();
  await clickOutside(editDialog());
  await userEvent.keyboard("{Escape}");
  await nextTask();
  expect(screen.queryByRole("dialog", { name: DISCARD_TITLE })).not.toBeInTheDocument();
  expect(onOpenChange).not.toHaveBeenCalled();
});

// 入力した内容がある場合のみ、ページを離れる前の確認を出す（正常系）
test("test_source_edit_dialog_when_leave_guard", async () => {
  await renderDialog(null, vi.fn(), sources, true);
  const input = await screen.findByLabelText(/配信元の ID/);

  expect(fireBeforeUnload().defaultPrevented).toBe(false);
  await userEvent.type(input, "extra");

  expect(fireBeforeUnload().defaultPrevented).toBe(true);
});

const LEAVE_TITLE = "入力した内容を破棄して移動しますか?";

/** 入力してからブラウザの戻るを押し、移動の確認を開く */
const openLeaveConfirm = async () => {
  const onOpenChange = vi.fn();
  const { router } = renderInRouter(
    <ConfirmDialogProvider>
      <SourceEditDialog open onOpenChange={onOpenChange} sources={sources as never} index={null} />
    </ConfirmDialogProvider>,
    "/s/a.md",
    undefined,
    // ブラウザの戻る・進むを止めるのはブラウザの履歴だけ（メモリの履歴は追加・置き換えだけを止める）
    { browser: true },
  );
  await act(() => router.navigate({ to: "/_settings" }));
  await userEvent.type(await screen.findByLabelText(/配信元の ID/), "extra");

  act(() => router.history.back());

  // 配信元のダイアログの上に確認のダイアログが開く
  return { router, onOpenChange, confirm: await screen.findByRole("dialog", { name: LEAVE_TITLE }) };
};

// 入力後にブラウザの戻るを押し、確認を取り消すと、画面を移動せずに入力した内容を残す（正常系）
test("test_source_edit_dialog_when_navigation_blocked", async () => {
  const { router, confirm } = await openLeaveConfirm();

  await userEvent.click(within(confirm).getByRole("button", { name: "キャンセル" }));

  await waitForClosed(LEAVE_TITLE);
  expect(router.state.location.pathname).toBe("/_settings");
  expect(screen.getByLabelText(/配信元の ID/)).toHaveValue("extra");
});

// 移動の確認を Esc で取り消した場合、配信元のダイアログを閉じず、破棄の確認も出さない（正常系）
test("test_source_edit_dialog_when_navigation_escaped", async () => {
  const { router, onOpenChange } = await openLeaveConfirm();

  await userEvent.keyboard("{Escape}");

  await waitForClosed(LEAVE_TITLE);
  await nextTask();
  expect(screen.queryByRole("dialog", { name: DISCARD_TITLE })).not.toBeInTheDocument();
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(router.state.location.pathname).toBe("/_settings");
  expect(screen.getByLabelText(/配信元の ID/)).toHaveValue("extra");
});

/** 外部のボタンで開き、閉じると描画から除く設定画面と同じ開き方 */
const DialogOpener = () => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        外部のボタン
      </button>
      {open && <SourceEditDialog open onOpenChange={setOpen} sources={sources as never} index={null} />}
    </>
  );
};

// 開くと ID の入力欄にフォーカスし、閉じると開いたボタンにフォーカスを戻す（正常系）
test("test_source_edit_dialog_when_closed", async () => {
  renderInRouter(
    <ConfirmDialogProvider>
      <DialogOpener />
    </ConfirmDialogProvider>,
    "/_settings",
  );

  await userEvent.click(await screen.findByRole("button", { name: "外部のボタン" }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: /^配信元の ID/ })).toHaveFocus());
  await userEvent.click(screen.getByRole("button", { name: "キャンセル" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await waitFor(() => expect(screen.getByRole("button", { name: "外部のボタン" })).toHaveFocus());
});

// 保存の失敗をダイアログの中に出す（異常系）
test("test_source_edit_dialog_when_failed", async () => {
  // 準備
  server.use(
    http.put(
      "/_api/settings/sources",
      () => HttpResponse.json(problem(503), { status: 503, headers: PROBLEM_HEADERS }),
      { once: true },
    ),
    http.put("/_api/settings/sources", () =>
      HttpResponse.json({ sources: [{ id: "extra", status: "serving", errors: [] }] }),
    ),
  );
  const { onOpenChange } = await renderDialog(null);
  await userEvent.type(screen.getByLabelText(/配信元の ID/), "extra");
  await userEvent.type(screen.getByLabelText(/設定ファイル/), "/x/dev-docs.yaml");
  await userEvent.type(screen.getByLabelText(/読み取りの範囲/), "/x/**");

  // 実行
  await userEvent.click(screen.getByRole("button", { name: "追加" }));

  // 検証
  expect(await within(editDialog()).findByRole("alert")).toHaveTextContent(/^端末の設定を保存できませんでした。/);
  expect(screen.getByLabelText(/配信元の ID/)).toHaveValue("extra");
  expect(onOpenChange).not.toHaveBeenCalledWith(false);

  // 実行
  await userEvent.click(screen.getByRole("button", { name: "追加" }));

  // 検証
  await waitFor(() => { expect(onOpenChange).toHaveBeenCalledWith(false); });
});
