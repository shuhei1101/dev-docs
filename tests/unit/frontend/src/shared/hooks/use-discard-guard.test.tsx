import { Modal, TextInput } from "@mantine/core";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { type ConfirmRequest, ConfirmDialogProvider } from "@/shared/components/confirm-dialog";
import { useDiscardGuard } from "@/shared/hooks/use-discard-guard";
import { clickOutside, nextTask, waitForClosed } from "@tests/helpers/dialog";
import { renderWithTheme } from "@tests/helpers/render";

const DESCRIPTION = "入力した内容は保存されていません。";
const DISCARD: ConfirmRequest = {
  title: "入力した内容を破棄して閉じますか?",
  description: DESCRIPTION,
  confirmText: "破棄して閉じる",
  variant: "destructive",
};

const Guarded = ({ dirty, onClose }: { dirty: boolean; onClose: () => void }) => {
  const { requestClose, overlayProps } = useDiscardGuard({ dirty, discard: DISCARD, onClose });
  return (
    <Modal opened onClose={requestClose} overlayProps={overlayProps} title="編集">
      <TextInput label="名前" />
      <button type="button" onClick={requestClose}>
        閉じる操作
      </button>
    </Modal>
  );
};

const renderGuard = (dirty: boolean) => {
  const onClose = vi.fn();
  renderWithTheme(
    <ConfirmDialogProvider>
      <Guarded dirty={dirty} onClose={onClose} />
    </ConfirmDialogProvider>,
  );
  return onClose;
};

const requestClose = () => userEvent.click(screen.getByRole("button", { name: "閉じる操作" }));

// 変更が無い場合、破棄を確認せずに 1 回閉じる（正常系）
test("test_use_discard_guard_when_clean", async () => {
  const onClose = renderGuard(false);

  await requestClose();
  await nextTask();

  expect(onClose).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog", { name: DISCARD.title })).not.toBeInTheDocument();
});

// 変更がある場合は破棄を確認し、取り消すと閉じない（正常系）
test("test_use_discard_guard_when_cancelled", async () => {
  const onClose = renderGuard(true);

  await requestClose();
  const confirm = await screen.findByRole("dialog", { name: DISCARD.title });
  expect(confirm).toHaveTextContent(DESCRIPTION);
  expect(within(confirm).getByRole("button", { name: DISCARD.confirmText })).toBeInTheDocument();
  await userEvent.click(within(confirm).getByRole("button", { name: "キャンセル" }));

  await waitForClosed(DISCARD.title);
  expect(onClose).not.toHaveBeenCalled();
});

// 破棄を確定すると、1 回閉じる（正常系）
test("test_use_discard_guard_when_confirmed", async () => {
  const onClose = renderGuard(true);

  await requestClose();
  await userEvent.click(await screen.findByRole("button", { name: DISCARD.confirmText }));

  await waitForClosed(DISCARD.title);
  expect(onClose).toHaveBeenCalledTimes(1);
});

// 破棄の確認中に Esc を押すと、確認のみを閉じ、元のダイアログを残す（正常系）
test("test_use_discard_guard_when_confirm_open", async () => {
  const onClose = renderGuard(true);
  await requestClose();
  await screen.findByRole("dialog", { name: DISCARD.title });

  await userEvent.keyboard("{Escape}");

  await waitForClosed(DISCARD.title);
  await nextTask();
  expect(screen.queryByRole("dialog", { name: DISCARD.title })).not.toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "編集" })).toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
});

// 外側を押して出した破棄の確認を取り消すと、入力欄にフォーカスを戻す（正常系）
test("test_use_discard_guard_when_overlay_pressed", async () => {
  renderGuard(true);
  const input = screen.getByRole("textbox", { name: "名前" });
  await userEvent.click(input);

  await clickOutside(screen.getByRole("dialog", { name: "編集" }));
  const confirm = await screen.findByRole("dialog", { name: DISCARD.title });
  await userEvent.click(within(confirm).getByRole("button", { name: "キャンセル" }));

  await waitForClosed(DISCARD.title);
  await waitFor(() => expect(input).toHaveFocus());
});
