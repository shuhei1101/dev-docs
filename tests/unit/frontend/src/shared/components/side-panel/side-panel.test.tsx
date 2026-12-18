import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import { SidePanel } from "@/shared/components/side-panel/side-panel";
import classes from "@/shared/components/side-panel/side-panel.module.css";
import { renderWithTheme } from "@tests/helpers/render";

/** 画面の幅が `min-width: 48em`（テーマの sm）以上かを決めた `matchMedia` の偽物 */
const mockWidth = (wide: boolean) =>
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: wide && query.includes("min-width: 48em"),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );

afterEach(() => {
  vi.restoreAllMocks();
});

const renderPanel = (narrowHeight: "tall" | "short", onClose = vi.fn()) =>
  renderWithTheme(
    <SidePanel
      opened
      onClose={onClose}
      title="コメント"
      size="md"
      narrowHeight={narrowHeight}
      footer={<button type="button">コピー</button>}
    >
      本文
    </SidePanel>,
  );

test("test_side_panel", async () => {
  mockWidth(true);
  renderPanel("tall");

  const panel = await screen.findByRole("dialog", { name: "コメント" });
  const body = panel.querySelector(`.${classes["body"]}`);

  expect(panel).toHaveAttribute("data-position", "right");
  expect(body).toContainElement(screen.getByRole("button", { name: "コピー" }));
});

test("test_side_panel_when_narrow", async () => {
  mockWidth(false);
  renderPanel("short");

  const panel = await screen.findByRole("dialog", { name: "コメント" });
  const body = panel.querySelector(`.${classes["body"]}`);
  const button = screen.getByRole("button", { name: "コピー" });

  expect(panel).toHaveAttribute("data-position", "bottom");
  expect(panel).toHaveAttribute("data-height", "short");
  expect(body).not.toContainElement(button);
  expect(panel).toContainElement(button);
});

test("test_side_panel_when_outside_click", async () => {
  mockWidth(true);
  const onClose = vi.fn();
  const onOutside = vi.fn();
  renderWithTheme(
    <>
      <button type="button" onClick={onOutside}>
        外部のボタン
      </button>
      <SidePanel opened onClose={onClose} title="コメント" size="md" narrowHeight="tall">
        本文
      </SidePanel>
    </>,
  );
  await screen.findByRole("dialog", { name: "コメント" });

  await userEvent.click(screen.getByRole("button", { name: "外部のボタン" }));

  expect(onOutside).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();

  await userEvent.keyboard("{Escape}");

  expect(onClose).toHaveBeenCalledTimes(1);
});

test("test_side_panel_when_closed", async () => {
  mockWidth(true);
  const panel = (opened: boolean) => (
    <>
      <button type="button">外部のボタン</button>
      <SidePanel opened={opened} onClose={vi.fn()} title="コメント" size="md" narrowHeight="tall">
        本文
      </SidePanel>
    </>
  );
  const view = renderWithTheme(panel(false));
  screen.getByRole("button", { name: "外部のボタン" }).focus();

  view.rerender(panel(true));
  await screen.findByRole("dialog", { name: "コメント" });
  screen.getByRole("dialog", { name: "コメント" }).focus();
  view.rerender(panel(false));

  await waitFor(() => expect(screen.getByRole("button", { name: "外部のボタン" })).toHaveFocus());
});

test("test_side_panel_when_escape_in_dialog", async () => {
  mockWidth(true);
  const onClose = vi.fn();
  renderWithTheme(
    <>
      <div role="dialog" aria-label="コミットしますか？">
        <button type="button">キャンセル</button>
      </div>
      <SidePanel opened onClose={onClose} title="コメント" size="md" narrowHeight="tall">
        本文
      </SidePanel>
    </>,
  );
  await screen.findByRole("dialog", { name: "コメント" });
  screen.getByRole("button", { name: "キャンセル" }).focus();

  await userEvent.keyboard("{Escape}");

  expect(onClose).not.toHaveBeenCalled();
});
