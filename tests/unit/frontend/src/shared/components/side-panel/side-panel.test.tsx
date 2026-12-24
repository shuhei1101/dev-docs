import { MantineProvider, Tooltip } from "@mantine/core";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { SidePanel } from "@/shared/components/side-panel/side-panel";
import classes from "@/shared/components/side-panel/side-panel.module.css";
import { theme } from "@/shared/styles/theme";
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

test("test_side_panel_when_focused_while_closing", async () => {
  mockWidth(true);
  // 閉じる途中のパネルが残るよう、動きを止めない Provider で描く
  const panel = (opened: boolean) => (
    <MantineProvider theme={theme}>
      <button type="button">外部のボタン</button>
      <SidePanel opened={opened} onClose={vi.fn()} title="コメント" size="md" narrowHeight="tall">
        本文
      </SidePanel>
    </MantineProvider>
  );
  const view = render(panel(false));
  const outside = screen.getByRole("button", { name: "外部のボタン" });
  outside.focus();
  view.rerender(panel(true));
  const dialog = await screen.findByRole("dialog", { name: "コメント" });
  const closeButton = await within(dialog).findByRole("button", { name: "閉じる" });

  outside.blur();
  view.rerender(panel(false));
  expect(closeButton).toBeInTheDocument();
  closeButton.focus();

  expect(outside).toHaveFocus();
});

test("test_side_panel_when_escape_in_dialog", async () => {
  mockWidth(true);
  const onClose = vi.fn();
  renderWithTheme(
    <>
      <div role="dialog" aria-label="コミットしますか?">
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

/** 描いた直後（passive effect）に、自分を含むダイアログの読み上げ名の指す先を記録する確認用の部品 */
const LabelProbe = ({ onRecord }: { onRecord: (labelledBy: string | null) => void }) => {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    onRecord(ref.current?.closest('[role="dialog"]')?.getAttribute("aria-labelledby") ?? null);
  }, [onRecord]);
  return <span ref={ref}>本文</span>;
};

test("test_side_panel_when_opening", () => {
  mockWidth(true);
  const recorded: (string | null)[] = [];
  renderWithTheme(
    <SidePanel opened onClose={vi.fn()} title="コメント" size="md" narrowHeight="tall">
      <LabelProbe onRecord={(labelledBy) => recorded.push(labelledBy)} />
    </SidePanel>,
  );

  // 子の passive effect は Mantine が見出しを描いた後の再描画より前に動くため、修正前は null になる
  const labelledBy = recorded[0] ?? null;
  expect(labelledBy).not.toBeNull();
  expect(document.getElementById(labelledBy as string)).toHaveTextContent("コメント");
});

/** `keydown` の伝播の後に動くタイマーを全て終わらせる */
const waitTimers = () => new Promise((resolve) => setTimeout(resolve, 10));

test("test_side_panel_when_tooltip_opened", async () => {
  mockWidth(true);
  const onClose = vi.fn();
  renderWithTheme(
    <>
      <Tooltip label="コメント">
        <button type="button">外部のボタン</button>
      </Tooltip>
      <SidePanel opened onClose={onClose} title="コメント" size="md" narrowHeight="tall">
        本文
      </SidePanel>
    </>,
  );
  await screen.findByRole("dialog", { name: "コメント" });
  await userEvent.click(screen.getByRole("button", { name: "外部のボタン" }));
  await screen.findByRole("tooltip", { name: "コメント" });

  await userEvent.keyboard("{Escape}");

  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
});

test("test_side_panel_when_default_prevented", async () => {
  mockWidth(true);
  const onClose = vi.fn();
  renderWithTheme(
    <>
      <button type="button">外部のボタン</button>
      <SidePanel opened onClose={onClose} title="コメント" size="md" narrowHeight="tall">
        本文
      </SidePanel>
    </>,
  );
  await screen.findByRole("dialog", { name: "コメント" });
  const onKeyDown = vi.fn((event: KeyboardEvent) => { event.preventDefault(); });
  document.addEventListener("keydown", onKeyDown, { once: true });
  screen.getByRole("button", { name: "外部のボタン" }).focus();

  await userEvent.keyboard("{Escape}");
  await waitTimers();

  expect(onKeyDown).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
});

test("test_side_panel_when_stop_propagation_attribute", async () => {
  mockWidth(true);
  const onClose = vi.fn();
  renderWithTheme(
    <SidePanel opened onClose={onClose} title="コメント" size="md" narrowHeight="tall">
      <input aria-label="修正欄" data-mantine-stop-propagation="true" />
    </SidePanel>,
  );
  (await screen.findByRole("textbox", { name: "修正欄" })).focus();

  await userEvent.keyboard("{Escape}");
  await waitTimers();

  expect(onClose).not.toHaveBeenCalled();
});

test("test_side_panel_when_composing", async () => {
  mockWidth(true);
  const onClose = vi.fn();
  renderWithTheme(
    <SidePanel opened onClose={onClose} title="コメント" size="md" narrowHeight="tall">
      <input aria-label="入力欄" />
    </SidePanel>,
  );
  const input = await screen.findByRole("textbox", { name: "入力欄" });

  fireEvent.keyDown(input, { key: "Escape", isComposing: true });
  await waitTimers();

  expect(onClose).not.toHaveBeenCalled();
});
