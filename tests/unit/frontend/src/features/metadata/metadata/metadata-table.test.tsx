import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { MetadataTable } from "@/features/metadata/metadata/metadata-table";
import { usePendingEditsStore } from "@/shared/stores/pending-edits-store";
import { metadataColumn, metadataKind, metadataResponse, metadataRow } from "@tests/helpers/fixtures";
import { installFakeMdmarkElements, tableElement } from "@tests/helpers/mdmark-elements";
import { failMdmarkLoad } from "@tests/helpers/mdmark-load";
import { renderInRouter } from "@tests/helpers/render";

vi.mock("@/shared/adapters/mdmark", async (importOriginal) =>
  (await import("@tests/helpers/mdmark-elements")).fakeMdmarkAdapter(importOriginal),
);

installFakeMdmarkElements();

const STATE_KEY = "dev-docs:v2:metadata:table-state";

type TableColumn = { key: string; editable?: boolean; addInput?: boolean };
type TableRow = {
  key: string;
  values?: Record<string, unknown>;
  editable?: boolean;
  className?: string;
  cellClassNames?: Record<string, string>;
};
type RuleAddFeature = AddFeature & { keyTitle: string; emptyKeyMessage: string; duplicateKeyMessage?: string };
type AddFeature = { validateKey: (args: { key: string; values: Record<string, string> }) => string | null | undefined };

const kindOf = (id: string) => {
  const kind = metadataResponse().kinds.find((item) => item.id === id);
  if (kind === undefined) throw new Error(id);
  return kind as never;
};

const termsWith = (rows: ReturnType<typeof metadataRow>[]) =>
  ({ ...metadataResponse().kinds.find((item) => item.id === "terms"), rows }) as never;

const termRow = (id: string, name: string, overrides: Record<string, unknown> = {}) =>
  metadataRow(id, { name, aliases: [], description: "" }, { docKind: "terms", docPath: "glossary.yaml", ...overrides });

/** 行を追加できる索引の種類 */
const rulesKind = () =>
  metadataKind("rules", "rule-inject の索引", {
    canAdd: true,
    createKind: "rule_index",
    columns: [
      metadataColumn("rule", "規約"),
      metadataColumn("paths", "適用するパス", { type: "list" }),
      metadataColumn("tools", "ツール", { type: "list" }),
    ],
    rows: [],
  }) as never;

const renderTable = (kind: never, query = "", locate: { docId: string; count: number } | null = null) =>
  renderInRouter(
    <MetadataTable source="sample" kind={kind} query={query} baseCommit="aaa1111" locate={locate} />,
  );

/** 要素の `rows` が代入されるまで待ってから要素を返却する */
const drawnTable = async () => {
  await waitFor(() => expect(tableElement().countOf("rows")).toBeGreaterThan(0));
  return tableElement();
};

/** 最後に代入した `rows` の、行の `className` */
const classNameOf = (table: ReturnType<typeof tableElement>, key: string) =>
  (table.valueOf("rows") as TableRow[]).find((row) => row.key === key)?.className;

/** 予約済みのマイクロタスクを全て実行する */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const editsOf = () => usePendingEditsStore.getState().bySource["sample"] ?? [];

beforeEach(() => {
  usePendingEditsStore.setState({ bySource: {}, baseCommitBySource: {} });
  localStorage.clear();
});

// セルを書き換えると、行の変更と、編集を始めた時点のコミットを保存する（正常系）
test("test_metadata_table_when_edited", async () => {
  renderTable(kindOf("tags"));
  const table = await drawnTable();

  act(() => {
    table.emit("mdmark-cell-edit", { key: "n1", column: "tags", oldValue: "topic:a", value: "topic:a, topic:b" });
  });

  expect(editsOf()).toHaveLength(1);
  expect(editsOf()[0]).toMatchObject({
    op: "update",
    docId: "n1",
    docPath: "notes/n1.yaml",
    values: { tags: ["topic:a", "topic:b"] },
  });
  expect(usePendingEditsStore.getState().baseCommitBySource["sample"]).toBe("aaa1111");
});

// 編集できない列は、セルの編集と行の追加の入力の対象にしない（正常系）
test("test_metadata_table_when_readonly", async () => {
  renderTable(kindOf("tags"));
  const table = await drawnTable();

  const columns = table.valueOf("columns") as TableColumn[];
  expect(columns.find((column) => column.key === "path")).toMatchObject({ editable: false, addInput: false });
});

// 変更したセルと削除した行を専用の表示にし、削除した行と編集できない行を編集不可にし、配列の値をカンマ区切りで出す（正常系）
test("test_metadata_table_when_rows", async () => {
  const listed = metadataRow(
    "t4",
    { name: "四", aliases: ["topic:a", "topic:b"], description: "" },
    { docKind: "terms", docPath: "glossary.yaml" },
  );
  renderTable(termsWith([termRow("t1", "一"), termRow("t2", "二"), termRow("t3", "三", { editable: false }), listed]));
  const table = await drawnTable();

  act(() => {
    table.emit("mdmark-cell-edit", { key: "t1", column: "description", oldValue: "", value: "説明" });
  });
  const remove = await screen.findByRole("button", { name: "二 を削除" });
  act(() => remove.click());

  await waitFor(() => {
    const rows = table.valueOf("rows") as TableRow[];
    expect(rows.find((row) => row.key === "t1")?.cellClassNames?.["description"]).toContain("is-dirty");
    expect(rows.find((row) => row.key === "t2")).toMatchObject({ className: "is-deleted", editable: false });
    expect(rows.find((row) => row.key === "t3")).toMatchObject({ editable: false });
    expect(rows.find((row) => row.key === "t4")?.values?.["aliases"]).toBe("topic:a, topic:b");
  });
});

// 追加する行の ID が、絞り込みで隠れた行か追加中の行と重複する場合、エラーを返却する（異常系）
test("test_metadata_table_when_add_duplicate", async () => {
  renderTable(termsWith([termRow("source", "配信元"), termRow("kind", "種類")]), "種類");
  const table = await drawnTable();
  act(() => {
    table.emit("mdmark-row-add", { key: "new-term", values: { name: "新", aliases: "", description: "" } });
  });

  const { validateKey } = (table.valueOf("features") as { add: AddFeature }).add;

  expect(validateKey({ key: "source", values: {} })).toBe("この ID は使用されています。別の ID を入力してください");
  expect(validateKey({ key: "new-term", values: {} })).toBe("この ID は使用されています。別の ID を入力してください");
});

// 追加する行の ID に使用できない文字がある場合、エラーを返却する（異常系）
test("test_metadata_table_when_add_invalid", async () => {
  renderTable(kindOf("terms"));
  const table = await drawnTable();

  const { validateKey } = (table.valueOf("features") as { add: AddFeature }).add;

  expect(validateKey({ key: "Foo_1", values: {} })).toBe("ID は英小文字・数字・ハイフンで入力してください");
});

// 行を追加すると、空の項目を除き、配列の項目を分けて変更に保存する（正常系）
test("test_metadata_table_when_added", async () => {
  renderTable(kindOf("terms"));
  const table = await drawnTable();

  act(() => {
    table.emit("mdmark-row-add", { key: "new-term", values: { name: "", aliases: "topic:a, topic:b", description: "" } });
  });

  expect(editsOf()).toHaveLength(1);
  expect(editsOf()[0]).toMatchObject({ op: "add", docId: "new-term" });
  expect(editsOf()[0]?.values).toEqual({ aliases: ["topic:a", "topic:b"] });
});

// 索引の行の追加の入力欄（正常系）
test("test_metadata_table_when_rule_add_input", async () => {
  // 準備・実行
  renderTable(rulesKind());
  const table = await drawnTable();

  // 検証
  const { add } = table.valueOf("features") as { add: RuleAddFeature };
  expect(add).toMatchObject({ keyTitle: "規約", emptyKeyMessage: "規約を入力してください" });
  expect(add).not.toHaveProperty("duplicateKeyMessage");
  const [rule, paths, tools] = table.valueOf("columns") as TableColumn[];
  expect(rule).toMatchObject({ key: "rule", addInput: false });
  expect(paths?.key).toBe("paths");
  expect(paths).not.toHaveProperty("addInput");
  expect(tools?.key).toBe("tools");
  expect(tools).not.toHaveProperty("addInput");
});

// 索引の行を追加する（正常系）
test("test_metadata_table_when_rule_added", async () => {
  // 準備
  renderTable(rulesKind());
  const table = await drawnTable();

  // 実行
  act(() => {
    table.emit("mdmark-row-add", {
      key: "  docs/rule/c.yaml  ",
      values: { paths: "**/*.ts, **/*.tsx", tools: "" },
    });
  });

  // 検証
  expect(editsOf()).toHaveLength(1);
  expect(editsOf()[0]).toMatchObject({ op: "add", docId: "new-1", docKind: "rule_index" });
  expect(editsOf()[0]?.values).toEqual({ rule: "docs/rule/c.yaml", paths: ["**/*.ts", "**/*.tsx"] });
});

// 同じ規約の行を続けて追加する（正常系）
test("test_metadata_table_when_rule_added_same", async () => {
  // 準備
  usePendingEditsStore.getState().upsert(
    "sample",
    {
      key: "rules:new-2:add",
      kind: "rules",
      op: "add",
      docId: "new-2",
      docKind: "rule_index",
      expectedVersion: null,
      docPath: null,
      values: { rule: "docs/rule/c.yaml" },
      before: {},
      label: "rule-inject の索引: docs/rule/c.yaml",
    },
    "aaa1111",
  );
  renderTable(rulesKind());
  const table = await drawnTable();

  // 実行
  act(() => {
    table.emit("mdmark-row-add", { key: "docs/rule/c.yaml", values: { paths: "", tools: "" } });
  });

  // 検証
  expect(editsOf().map((edit) => edit.docId)).toEqual(["new-2", "new-3"]);
  expect(editsOf()[1]?.values).toEqual({ rule: "docs/rule/c.yaml" });
});

// 空白のみの規約（異常系）
test("test_metadata_table_when_rule_blank", async () => {
  // 準備
  renderTable(rulesKind());
  const table = await drawnTable();

  // 実行
  const { validateKey } = (table.valueOf("features") as { add: AddFeature }).add;

  // 検証
  expect(validateKey({ key: "   ", values: {} })).toBe("規約を入力してください");
  expect(validateKey({ key: "docs/rule/c.yaml", values: {} })).toBeNull();
});

// 名前を持たない行を書き換えた場合、変更のラベルに文書のパスを使用する（正常系）
test("test_metadata_table_when_edited_label", async () => {
  renderTable(kindOf("tags"));
  const table = await drawnTable();

  act(() => {
    table.emit("mdmark-cell-edit", { key: "n1", column: "tags", oldValue: "topic:a", value: "topic:a, topic:b" });
  });

  expect(editsOf()[0]?.label).toBe("タグ: notes/n1.yaml");
});

// 絞り込むと、該当した行のみを出し、該当した件数と全体の件数を出す（正常系）
test("test_metadata_table_when_filtered_count", async () => {
  renderTable(termsWith([termRow("t1", "りんご"), termRow("t2", "みかん"), termRow("t3", "ぶどう")]), "みかん");
  const table = await drawnTable();

  expect(table.valueOf("rows") as TableRow[]).toHaveLength(1);
  expect(screen.getByRole("status")).toHaveTextContent("1 / 3 件");
});

// 移動先の行が指定された場合、その行へ 1 回移動し、その行のみを移動先の表示にする（正常系）
test("test_metadata_table_when_locate", async () => {
  renderTable(termsWith([termRow("a", "あ"), termRow("b", "い")]), "", { docId: "b", count: 1 });
  const table = await drawnTable();

  await waitFor(() => expect(table.focusRow).toHaveBeenCalledTimes(1));
  expect(table.focusRow).toHaveBeenCalledWith("b");
  expect(classNameOf(table, "b")).toBe("is-located");
  expect(classNameOf(table, "a")).toBeUndefined();
});

// 絞り込みを空にした後に 1 回のみ移動する（正常系）
test("test_metadata_table_when_locate_filtered", async () => {
  // 準備
  const kind = termsWith([termRow("a", "あ"), termRow("b", "い")]);
  const locate = { docId: "b", count: 1 };
  const Parent = () => {
    const [query, setQuery] = useState("あ");
    return (
      <>
        <button type="button" onClick={() => { setQuery((current) => (current === "" ? "あ" : "")); }}>
          絞り込みを切り替える
        </button>
        <MetadataTable source="sample" kind={kind} query={query} baseCommit="aaa1111" locate={locate} />
      </>
    );
  };
  renderInRouter(<Parent />);
  const table = await drawnTable();
  const rowKeysAtFocus: string[][] = [];
  table.focusRow.mockImplementation(() => {
    rowKeysAtFocus.push((table.valueOf("rows") as TableRow[]).map((row) => row.key));
  });
  const toggle = screen.getByRole("button", { name: "絞り込みを切り替える" });
  await settle();

  // 実行・検証
  expect(table.focusRow).not.toHaveBeenCalled();

  await userEvent.click(toggle);
  await waitFor(() => {
    expect(table.focusRow).toHaveBeenCalledTimes(1);
  });
  expect(table.focusRow).toHaveBeenCalledWith("b");
  expect(rowKeysAtFocus).toEqual([["a", "b"]]);

  await userEvent.click(toggle);
  expect(table.valueOf("rows")).toHaveLength(1);
  await userEvent.click(toggle);
  expect(table.valueOf("rows")).toHaveLength(2);
  await settle();
  expect(table.focusRow).toHaveBeenCalledTimes(1);
});

// 削除した行と追加の行へ移動する（正常系）
test.each([
  ["b", "delete", "is-deleted is-located"],
  ["new-term", "add", "is-located"],
] as const)("test_metadata_table_when_locate_pending_rows(%s)", async (docId, op, className) => {
  // 準備
  usePendingEditsStore.getState().upsert(
    "sample",
    {
      key: `terms:${docId}:${op}`,
      kind: "terms",
      op,
      docId,
      docKind: "terms",
      expectedVersion: null,
      docPath: null,
      values: {},
      before: {},
      label: `用語集: ${docId}`,
    },
    "aaa1111",
  );

  // 実行
  renderTable(termsWith([termRow("a", "あ"), termRow("b", "い")]), "", { docId, count: 1 });
  const table = await drawnTable();

  // 検証
  await waitFor(() => {
    expect(table.focusRow).toHaveBeenCalledWith(docId);
  });
  expect(classNameOf(table, docId)).toBe(className);
});

// 行を押せない表にする（正常系）
test("test_metadata_table_when_rowpress", async () => {
  // 準備・実行
  renderTable(kindOf("terms"));
  const table = await drawnTable();

  // 検証
  expect(table.valueOf("features")).toMatchObject({ rowpress: { enabled: false } });
});

// mdmark の読み込みが終わった後に移動する（正常系）
test("test_metadata_table_when_locate_before_load", async () => {
  // 準備
  let define: (element: CustomElementConstructor) => void = () => undefined;
  const defined = new Promise<CustomElementConstructor>((resolve) => {
    define = resolve;
  });
  const whenDefined = vi.spyOn(customElements, "whenDefined").mockReturnValue(defined);
  try {
    renderTable(termsWith([termRow("a", "あ"), termRow("b", "い")]), "", { docId: "b", count: 1 });
    const table = await drawnTable();
    await settle();
    expect(table.focusRow).not.toHaveBeenCalled();

    // 実行
    define(HTMLElement);

    // 検証
    await waitFor(() => {
      expect(table.focusRow).toHaveBeenCalledTimes(1);
    });
    expect(table.focusRow).toHaveBeenCalledWith("b");
  } finally {
    whenDefined.mockRestore();
  }
});

// 保存した表の状態を最初に適用し、表の状態が変わると、要素に再度指定せずに保存する（正常系）
test("test_metadata_table_when_state", async () => {
  const saved = { sort: null, filters: {}, pinned: [], hidden: ["description"], order: [], widths: {} };
  localStorage.setItem(STATE_KEY, JSON.stringify({ state: { states: { terms: saved } }, version: 1 }));
  vi.resetModules();
  const { MetadataTable: FreshTable } = await import("@/features/metadata/metadata/metadata-table");
  const { createTableStateStore } = await import("@/shared/stores/table-state-store");
  renderInRouter(<FreshTable source="sample" kind={kindOf("terms")} query="" baseCommit="aaa1111" locate={null} />);
  const table = await drawnTable();
  const changed = { ...saved, hidden: [] };

  act(() => {
    table.emit("mdmark-table-state", changed);
  });

  expect(createTableStateStore(STATE_KEY).getState().states["terms"]).toEqual(changed);
  expect(table.countOf("state")).toBe(1);
  expect(table.valueOf("state")).toEqual(saved);
});

// 削除のボタンにフォーカスすると、操作の名前をツールチップに出す（正常系）
test("test_metadata_table_when_tooltip", async () => {
  renderTable(kindOf("terms"));
  const button = await screen.findByRole("button", { name: "配信元 を削除" });

  act(() => button.focus());

  expect(await screen.findByRole("tooltip")).toHaveTextContent("配信元 を削除");
});

// 文書のパスのセルを、その文書へのリンクにする（正常系）
test("test_metadata_table_when_doc_link", async () => {
  renderTable(kindOf("tags"));
  const table = await drawnTable();

  const cell = await waitFor(() => {
    const found = table.querySelector<HTMLElement>('[data-row-key="n1"] [data-column="path"]');
    if (found === null) throw new Error("path のセルが無い");
    return found;
  });
  expect(within(cell).getByRole("link", { name: "notes/n1.yaml" })).toHaveAttribute("href", expect.stringContaining("notes/n1.yaml"));
});

// 編集できるセルのカーソルの位置を、押した位置にする設定を指定する（正常系）
test("test_metadata_table_when_caret", async () => {
  renderTable(kindOf("tags"));
  const table = await drawnTable();

  expect(table.valueOf("editCaret")).toBe("pointer");
});

// ほかの種類の変更で再描画しても、列と機能の設定を表に再度指定しない（正常系）
test("test_metadata_table_when_rerendered", async () => {
  const kind = metadataKind("tags", "タグ", {
    columns: [metadataColumn("path", "文書", { editable: false }), metadataColumn("tags", "タグ", { type: "list" })],
    rows: [metadataRow("n1", { path: "notes/n1.yaml", tags: ["topic:a"] })],
  }) as never;
  renderTable(kind);
  const table = await drawnTable();

  act(() => {
    usePendingEditsStore.getState().upsert(
      "sample",
      {
        key: "terms:t9:delete",
        kind: "terms",
        op: "delete",
        docId: "t9",
        docKind: "terms",
        expectedVersion: "v-t9",
        docPath: "glossary.yaml",
        values: {},
        before: {},
        label: "用語集: t9",
      },
      "aaa1111",
    );
  });

  await waitFor(() => expect(editsOf()).toHaveLength(1));
  expect(table.countOf("columns")).toBe(1);
  expect(table.countOf("features")).toBe(1);
});

// mdmark を読み込めない場合、表と件数の代わりに、原因と再読み込みのボタンを出す（異常系）
test("test_metadata_table_when_load_failed", async () => {
  const { message } = failMdmarkLoad();
  renderTable(kindOf("terms"));

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("表を表示できませんでした");
  expect(alert).toHaveTextContent(`原因: ${message}`);
  expect(screen.getByRole("button", { name: "再読み込み" })).toBeInTheDocument();
  expect(document.querySelector("mdmark-table")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
});

// mdmark を読み込めない場合も、行の無い種類には、失敗の代わりに行が無い旨を出す（異常系）
test("test_metadata_table_when_load_failed_empty", async () => {
  const { message } = failMdmarkLoad();
  renderInRouter(
    <>
      <MetadataTable source="sample" kind={kindOf("terms")} query="" baseCommit="aaa1111" locate={null} />
      <section aria-label="行の無い種類">
        <MetadataTable
          source="sample"
          kind={metadataKind("rules", "rule-inject の索引", { canAdd: false, columns: [], rows: [] }) as never}
          query=""
          baseCommit="aaa1111"
          locate={null}
        />
      </section>
    </>,
  );
  // 読み込みの失敗が確定したことを、行を持つ種類の表示で確認する
  expect(await screen.findByRole("alert")).toHaveTextContent(message);

  const empty = within(screen.getByRole("region", { name: "行の無い種類" }));
  expect(empty.getByText(/rule-inject の索引はありません。/)).toBeInTheDocument();
  expect(empty.queryByRole("alert")).toBeNull();
});

// 配信していない種類の案内は、エラーとして読み上げない（正常系）
test("test_metadata_table_when_not_served", async () => {
  // 準備・実行
  renderTable(metadataKind("rules", "rule-inject の索引", { served: false, hint: "- id: rule_index" }) as never);

  // 検証
  const note = await screen.findByRole("note");
  expect(note).toHaveTextContent("rule-inject の索引を配信していません");
  expect(note).toHaveTextContent("- id: rule_index");
  expect(screen.queryByRole("alert")).toBeNull();
});
