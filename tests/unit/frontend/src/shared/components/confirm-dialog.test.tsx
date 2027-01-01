import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";

import { ConfirmDialogProvider, useConfirmDialog, useIsConfirmDialogOpen } from "@/shared/components/confirm-dialog";
import { clickOutside, nextTask, waitForClosed } from "@tests/helpers/dialog";
import { renderWithTheme } from "@tests/helpers/render";

let result: boolean | null = null;

function Opener() {
  const confirm = useConfirmDialog();
  return (
    <button
      type="button"
      onClick={async () => {
        result = await confirm({
          title: "削除しますか?",
          description: "取り消せません",
          confirmText: "削除",
          variant: "destructive",
        });
      }}
    >
      開く
    </button>
  );
}

const open = async () => {
  result = null;
  renderWithTheme(
    <ConfirmDialogProvider>
      <Opener />
    </ConfirmDialogProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "開く" }));
  await screen.findByRole("dialog");
};

// 確定のボタンを押すと、`true` を返却してダイアログを閉じる（正常系）
test("test_use_confirm_dialog", async () => {
  await open();

  await userEvent.click(screen.getByRole("button", { name: "削除" }));

  await waitFor(() => expect(result).toBe(true));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

// Esc を押すと、`false` を返却する（正常系）
test("test_use_confirm_dialog_when_cancel", async () => {
  await open();

  await userEvent.keyboard("{Escape}");

  await waitFor(() => expect(result).toBe(false));
});

// 外側をクリックすると、`false` を返却してダイアログを閉じる（正常系）
test("test_use_confirm_dialog_when_outside_click", async () => {
  await open();

  await clickOutside(screen.getByRole("dialog"));

  await waitFor(() => { expect(result).toBe(false); });
  await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
});

type NamedOpenerProps = { name: string; onResult: (name: string, ok: boolean) => void };

/** 押すと名前の確認を開き、結果を `onResult` に渡すボタン */
const NamedOpener = ({ name, onResult }: NamedOpenerProps) => {
  const confirm = useConfirmDialog();
  const ask = async () => {
    onResult(name, await confirm({ title: `${name}の確認`, description: name, confirmText: "確定", variant: "default" }));
  };
  return (
    <button type="button" onClick={() => void ask()}>
      {name}を開く
    </button>
  );
};

const renderOpeners = (names: string[]) => {
  const results: Record<string, boolean> = {};
  const record = (name: string, ok: boolean) => {
    results[name] = ok;
  };
  const ui = (shown: string[]) => (
    <ConfirmDialogProvider>
      {shown.map((name) => (
        <NamedOpener key={name} name={name} onResult={record} />
      ))}
    </ConfirmDialogProvider>
  );
  const view = renderWithTheme(ui(names));
  return { results, show: (shown: string[]) => { view.rerender(ui(shown)); } };
};

// 開いている確認のダイアログの外側のボタンも押すため、フォーカスと重なりを見ない fireEvent を使用する
const press = (name: string) => fireEvent.click(screen.getByText(`${name}を開く`));

// 確認中に別の確認を開くと、前の確認に `false` を返却し、後の確認のみを出す（正常系）
test("test_use_confirm_dialog_when_replaced", async () => {
  const { results } = renderOpeners(["一つ目", "二つ目"]);
  press("一つ目");
  await screen.findByRole("dialog", { name: "一つ目の確認" });

  press("二つ目");

  await screen.findByRole("dialog", { name: "二つ目の確認" });
  await waitFor(() => { expect(results).toEqual({ 一つ目: false }); });
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "確定" }));
  await waitFor(() => { expect(results).toEqual({ 一つ目: false, 二つ目: true }); });
});

// 呼び出した部品をアンマウントした場合、確認を開いた後でも開く前でも、`false` を返却して確認を出さない（正常系）
test("test_use_confirm_dialog_when_unmounted", async () => {
  // 開いたままの場合
  const opened = renderOpeners(["開いた後"]);
  press("開いた後");
  await screen.findByRole("dialog", { name: "開いた後の確認" });
  opened.show([]);
  await waitForClosed("開いた後の確認");
  await waitFor(() => { expect(opened.results).toEqual({ 開いた後: false }); });

  // 次のタスクで開く前の場合
  const scheduled = renderOpeners(["開く前"]);
  press("開く前");
  scheduled.show([]);
  await nextTask();
  expect(screen.queryByRole("dialog", { name: "開く前の確認" })).not.toBeInTheDocument();
  expect(scheduled.results).toEqual({ 開く前: false });
});

// 別の部品をアンマウントしても、開いている確認を閉じない（正常系）
test("test_use_confirm_dialog_when_other_unmounted", async () => {
  const { results, show } = renderOpeners(["残る側", "除く側"]);
  press("残る側");
  await screen.findByRole("dialog", { name: "残る側の確認" });

  show(["残る側"]);
  await nextTask();

  expect(screen.getByRole("dialog", { name: "残る側の確認" })).toBeInTheDocument();
  expect(results).toEqual({});
});

const OpenState = () => <output>{useIsConfirmDialogOpen() ? "開いている" : "閉じている"}</output>;

// 確認のダイアログの開閉に合わせて、開いているかを返却する（正常系）
test("test_use_is_confirm_dialog_open", async () => {
  renderWithTheme(
    <ConfirmDialogProvider>
      <Opener />
      <OpenState />
    </ConfirmDialogProvider>,
  );
  expect(screen.getByText("閉じている")).toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "開く" }));
  expect(await screen.findByText("開いている")).toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "キャンセル" }));
  expect(await screen.findByText("閉じている")).toBeInTheDocument();
});
