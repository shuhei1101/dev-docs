import { MantineProvider, Tooltip } from "@mantine/core";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  vi.unstubAllGlobals();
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

// 広い幅では、パネルを右に出し、フッターのボタンを本文の領域に含める（正常系）
test("test_side_panel", async () => {
  mockWidth(true);
  renderPanel("tall");

  const panel = await screen.findByRole("dialog", { name: "コメント" });
  const body = panel.querySelector(`.${classes["body"]}`);

  expect(panel).toHaveAttribute("data-position", "right");
  expect(body).toContainElement(screen.getByRole("button", { name: "コピー" }));
});

// 狭い幅では、パネルを下に出し、フッターのボタンを本文の領域の外に固定する（正常系）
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

// 外側のボタンを押すとパネルを閉じずにボタンを動作させ、Esc を押すとパネルを閉じる（正常系）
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

// パネルを閉じると、開く前にフォーカスしていた要素へフォーカスを戻す（正常系）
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

// 閉じる動きの間にパネルの中へフォーカスが移った場合、開く前にフォーカスしていた要素へ戻す（正常系）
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

// 別のダイアログにフォーカスがある場合、Esc を押してもパネルを閉じない（正常系）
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

// パネルを描画した直後から、ダイアログのアクセシブルネームに見出しを使用する（正常系）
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

// ツールチップが出ている場合も、Esc を 1 回押すとパネルを閉じる（正常系）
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

// ほかの処理が Esc の既定の動作を止めた場合、パネルを閉じない（正常系）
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

// 伝播を止める属性を持つ入力欄で Esc を押した場合、パネルを閉じない（正常系）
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

// 日本語の変換中に Esc を押した場合、パネルを閉じない（正常系）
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

const BOTTOM_HEIGHT = "--mantine-bottom-panel-height";

/** `<html>` に指定した、画面の下に重なるパネルの高さ（指定が無ければ空） */
const bottomHeight = () => document.documentElement.style.getPropertyValue(BOTTOM_HEIGHT);

/** `<html>` に指定した、画面の右に重なるパネルの幅（指定が無ければ空） */
const sideWidth = () => document.documentElement.style.getPropertyValue("--mantine-side-panel-width");

/** パネルの要素の高さと幅（380px）を返す `getBoundingClientRect` の偽物。返した関数で高さを変える */
const mockPanelHeight = (initial: number) => {
  let height = initial;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "dialog" ? new DOMRect(0, 0, 380, height) : new DOMRect();
  });
  return (next: number) => {
    height = next;
  };
};

/** 監視する要素とコールバックを記録する `ResizeObserver` の偽物。返した関数で要素の大きさの変化を通知する */
const mockResizeObserver = () => {
  const observers = new Map<ResizeObserver, { callback: ResizeObserverCallback; targets: Set<Element> }>();
  vi.stubGlobal(
    "ResizeObserver",
    class implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        observers.set(this, { callback, targets: new Set() });
      }
      observe(target: Element) {
        observers.get(this)?.targets.add(target);
      }
      unobserve(target: Element) {
        observers.get(this)?.targets.delete(target);
      }
      disconnect() {
        observers.get(this)?.targets.clear();
      }
    },
  );
  return (target: Element) => {
    for (const [observer, { callback, targets }] of observers) {
      if (targets.has(target)) callback([], observer);
    }
  };
};

const shortPanel = (opened: boolean) => (
  <SidePanel opened={opened} onClose={vi.fn()} title="レビュー中" size="sm" narrowHeight="short">
    本文
  </SidePanel>
);

// 狭い幅では、パネルの高さを CSS 変数に公開して高さの変化に合わせ、閉じると削除する（正常系）
test("test_side_panel_when_bottom_height", async () => {
  mockWidth(false);
  const setPanelHeight = mockPanelHeight(211);
  const notifyResize = mockResizeObserver();
  const view = renderWithTheme(shortPanel(true));
  const panel = await screen.findByRole("dialog", { name: "レビュー中" });

  expect(bottomHeight()).toBe("211px");

  setPanelHeight(94);
  act(() => {
    notifyResize(panel);
  });
  expect(bottomHeight()).toBe("94px");

  view.rerender(shortPanel(false));
  expect(bottomHeight()).toBe("");
});

// 広い幅では、高さでなく画面の右に重なる幅を公開する（正常系）
test("test_side_panel_when_side_width", async () => {
  // 準備
  mockWidth(true);
  mockPanelHeight(211);

  // 実行
  const view = renderWithTheme(shortPanel(true));
  await screen.findByRole("dialog", { name: "レビュー中" });

  // 検証
  expect(sideWidth()).toBe("380px");
  expect(bottomHeight()).toBe("");

  // 実行
  view.rerender(shortPanel(false));

  // 検証
  expect(sideWidth()).toBe("");
  expect(bottomHeight()).toBe("");
});

/** 幅の変化を通知できる `matchMedia` の偽物。狭い幅から始め、返した関数で広い幅に変える */
const mockWidening = () => {
  let wide = false;
  const listeners = new Set<(event: { matches: boolean }) => void>();
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: wide && query.includes("min-width: 48em"),
        media: query,
        onchange: null,
        addEventListener: (_: string, listener: (event: { matches: boolean }) => void) => {
          if (query.includes("min-width: 48em")) listeners.add(listener);
        },
        removeEventListener: (_: string, listener: (event: { matches: boolean }) => void) => {
          listeners.delete(listener);
        },
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
  return () => {
    wide = true;
    for (const listener of listeners) listener({ matches: true });
  };
};

// 狭い幅から広い幅に変わると、CSS 変数を、下のパネルの高さから右のパネルの幅に切り替える（正常系）
test("test_side_panel_when_bottom_height_widened", async () => {
  const widen = mockWidening();
  mockPanelHeight(211);
  renderWithTheme(shortPanel(true));
  const panel = await screen.findByRole("dialog", { name: "レビュー中" });
  expect(bottomHeight()).toBe("211px");
  expect(sideWidth()).toBe("");

  act(() => {
    widen();
  });

  expect(panel).toHaveAttribute("data-position", "right");
  expect(bottomHeight()).toBe("");
  expect(sideWidth()).toBe("380px");
});

// パネルをアンマウントすると、高さの CSS 変数を削除する（正常系）
test("test_side_panel_when_bottom_height_unmounted", async () => {
  mockWidth(false);
  mockPanelHeight(211);
  const view = renderWithTheme(shortPanel(true));
  await screen.findByRole("dialog", { name: "レビュー中" });
  expect(bottomHeight()).toBe("211px");

  view.unmount();

  expect(bottomHeight()).toBe("");
});
