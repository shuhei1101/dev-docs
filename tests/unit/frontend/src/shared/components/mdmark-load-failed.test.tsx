import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { MdmarkLoadFailedAlert, MdmarkLoadFailedNotice } from "@/shared/components/mdmark-load-failed";
import { renderWithTheme } from "@tests/helpers/render";

const DESCRIPTION = "ネットワークの接続を確認してから、再読み込みしてください。";
const LIST_TITLE = "コメントの一覧を表示できませんでした";

test("test_mdmark_load_failed_alert", () => {
  renderWithTheme(<MdmarkLoadFailedAlert title="表を表示できませんでした" error={new Error("x")} />);

  const alert = within(screen.getByRole("alert"));
  expect(alert.getByText("表を表示できませんでした")).toBeInTheDocument();
  expect(alert.getByText(DESCRIPTION)).toBeInTheDocument();
  expect(alert.getByText("原因: x")).toBeInTheDocument();
});

test("test_mdmark_load_failed_alert_when_reload", async () => {
  const onReload = vi.fn();
  renderWithTheme(
    <MdmarkLoadFailedAlert title="表を表示できませんでした" error={new Error("x")} onReload={onReload} />,
  );

  await userEvent.click(screen.getByRole("button", { name: "再読み込み" }));

  expect(onReload).toHaveBeenCalledTimes(1);
});

test("test_mdmark_load_failed_notice", () => {
  renderWithTheme(<MdmarkLoadFailedNotice title={LIST_TITLE} announce={false} />);

  const note = within(screen.getByRole("note"));
  expect(note.getByText(LIST_TITLE)).toBeInTheDocument();
  expect(note.getByText(DESCRIPTION)).toBeInTheDocument();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText(/原因/)).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

test("test_mdmark_load_failed_notice_when_announced", () => {
  renderWithTheme(<MdmarkLoadFailedNotice title={LIST_TITLE} announce />);

  const alert = within(screen.getByRole("alert"));
  expect(alert.getByText(LIST_TITLE)).toBeInTheDocument();
  expect(alert.getByText(DESCRIPTION)).toBeInTheDocument();
  expect(screen.queryByText(/原因/)).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});
