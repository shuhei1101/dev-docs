import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { SourceTable } from "@/features/settings/settings/components/source-table";
import { settingsSource } from "@tests/helpers/fixtures";
import { installFakeMdmarkElements, tableElement } from "@tests/helpers/mdmark-elements";
import { failMdmarkLoad } from "@tests/helpers/mdmark-load";
import { renderInRouter } from "@tests/helpers/render";

vi.mock("@/shared/adapters/mdmark", async (importOriginal) =>
  (await import("@tests/helpers/mdmark-elements")).fakeMdmarkAdapter(importOriginal),
);

installFakeMdmarkElements();

const STATE_KEY = "dev-docs:v2:settings:source-table-state";

const sources = [settingsSource("a"), settingsSource("b", { status: "disabled", enabled: false })];

const stableEdit = vi.fn();

const stableRemove = vi.fn();

/** 要素の `rows` が代入されるまで待ってから要素を返却する */
const drawnTable = async () => {
  await waitFor(() => expect(tableElement().countOf("rows")).toBeGreaterThan(0));
  return tableElement();
};

beforeEach(() => {
  localStorage.clear();
});

// 配信中の配信元のみを、文書の画面へのリンクにする（正常系）
test("test_source_table", async () => {
  renderInRouter(<SourceTable sources={sources as never} onEdit={vi.fn()} onRemove={vi.fn()} />, "/_settings");

  expect(await screen.findByRole("link", { name: "a" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "b" })).toBeNull();
});

// 編集のボタンを押すと、その行の番号を 1 回通知する（正常系）
test("test_source_table_when_edit", async () => {
  const onEdit = vi.fn();
  renderInRouter(<SourceTable sources={sources as never} onEdit={onEdit} onRemove={vi.fn()} />, "/_settings");

  await userEvent.click(await screen.findByRole("button", { name: "b を編集" }));

  expect(onEdit).toHaveBeenCalledTimes(1);
  expect(onEdit).toHaveBeenCalledWith(1);
});

// 範囲の外から参照できない配信元の行のみに、その旨を出す（正常系）
test("test_source_table_when_outside_read_disabled", async () => {
  const rows = [settingsSource("a", { outsideRead: false }), settingsSource("b")];
  renderInRouter(<SourceTable sources={rows as never} onEdit={vi.fn()} onRemove={vi.fn()} />, "/_settings");

  const notes = await screen.findAllByText("範囲の外から参照できません");

  expect(notes).toHaveLength(1);
  expect(notes[0]?.closest("[data-row-key]")).toHaveAttribute("data-row-key", "0");
});

// 編集のボタンにフォーカスすると、操作の名前をツールチップに出す（正常系）
test("test_source_table_when_tooltip", async () => {
  renderInRouter(
    <SourceTable sources={sources as never} onEdit={vi.fn()} onRemove={vi.fn()} />,
    "/_settings",
  );
  await screen.findByRole("link", { name: "a" });

  act(() => screen.getByRole("button", { name: "a を編集" }).focus());

  expect(await screen.findByRole("tooltip")).toHaveTextContent("a を編集");
});

// 保存した表の状態を最初に適用し、表の状態が変わると、要素に再度指定せずに保存する（正常系）
test("test_source_table_when_state", async () => {
  const saved = { sort: null, filters: {}, pinned: [], hidden: ["config"], order: [], widths: {} };
  localStorage.setItem(STATE_KEY, JSON.stringify({ state: { states: { sources: saved } }, version: 1 }));
  vi.resetModules();
  const { SourceTable: FreshTable } = await import("@/features/settings/settings/components/source-table");
  const { createTableStateStore } = await import("@/shared/stores/table-state-store");
  renderInRouter(<FreshTable sources={sources as never} onEdit={vi.fn()} onRemove={vi.fn()} />, "/_settings");
  const table = await drawnTable();
  const changed = { ...saved, hidden: [] };

  act(() => {
    table.emit("mdmark-table-state", changed);
  });

  expect(createTableStateStore(STATE_KEY).getState().states["sources"]).toEqual(changed);
  expect(table.countOf("state")).toBe(1);
  expect(table.valueOf("state")).toEqual(saved);
});

// 親の部品が再描画されても、列と機能の設定を表に再度指定しない（正常系）
test("test_source_table_when_rerendered", async () => {
  const Parent = () => {
    const [count, setCount] = useState(0);
    return (
      <>
        <button type="button" onClick={() => setCount(count + 1)}>
          描き直す {count}
        </button>
        <SourceTable sources={sources as never} onEdit={stableEdit} onRemove={stableRemove} />
      </>
    );
  };
  renderInRouter(<Parent />, "/_settings");
  const table = await drawnTable();

  await userEvent.click(screen.getByRole("button", { name: "描き直す 0" }));

  expect(await screen.findByRole("button", { name: "描き直す 1" })).toBeInTheDocument();
  expect(table.countOf("columns")).toBe(1);
  expect(table.countOf("features")).toBe(1);
});

// 行を押せない表にする（正常系）
test("test_source_table_when_rowpress", async () => {
  // 準備・実行
  renderInRouter(<SourceTable sources={sources as never} onEdit={vi.fn()} onRemove={vi.fn()} />, "/_settings");
  const table = await drawnTable();

  // 検証
  expect(table.valueOf("features")).toMatchObject({ rowpress: { enabled: false } });
});

// mdmark を読み込めない場合、表の代わりに、原因と再読み込みのボタンを出す（異常系）
test("test_source_table_when_load_failed", async () => {
  const { message } = failMdmarkLoad();
  renderInRouter(<SourceTable sources={sources as never} onEdit={vi.fn()} onRemove={vi.fn()} />, "/_settings");

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("表を表示できませんでした");
  expect(alert).toHaveTextContent(`原因: ${message}`);
  expect(screen.getByRole("button", { name: "再読み込み" })).toBeInTheDocument();
  expect(document.querySelector("mdmark-table")).toBeNull();
});
