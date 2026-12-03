import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { MetadataTable } from "@/features/metadata/metadata/metadata-table";
import { TooltipProvider } from "@/shared/components/ui/tooltip";
import { usePendingEditsStore } from "@/shared/stores/pending-edits-store";
import { metadataColumn, metadataKind, metadataResponse, metadataRow } from "@tests/helpers/fixtures";
import { installFakeMdmarkElements, tableElement } from "@tests/helpers/mdmark-elements";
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
type AddFeature = { validateKey: (key: string) => string | null | undefined };

const kindOf = (id: string) => {
  const kind = metadataResponse().kinds.find((item) => item.id === id);
  if (kind === undefined) throw new Error(id);
  return kind as never;
};

const termsWith = (rows: ReturnType<typeof metadataRow>[]) =>
  ({ ...metadataResponse().kinds.find((item) => item.id === "terms"), rows }) as never;

const termRow = (id: string, name: string, overrides: Record<string, unknown> = {}) =>
  metadataRow(id, { name, aliases: [], description: "" }, { docKind: "terms", docPath: "glossary.yaml", ...overrides });

const renderTable = (kind: never, query = "", locate: { docId: string; count: number } | null = null) =>
  renderInRouter(
    <TooltipProvider>
      <MetadataTable source="sample" kind={kind} query={query} baseCommit="aaa1111" locate={locate} />
    </TooltipProvider>,
  );

/** 要素の `rows` が代入されるまで待ってから要素を返却する */
const drawnTable = async () => {
  await waitFor(() => expect(tableElement().countOf("rows")).toBeGreaterThan(0));
  return tableElement();
};

const editsOf = () => usePendingEditsStore.getState().bySource.sample ?? [];

beforeEach(() => {
  usePendingEditsStore.setState({ bySource: {}, baseCommitBySource: {} });
  localStorage.clear();
});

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
  expect(usePendingEditsStore.getState().baseCommitBySource.sample).toBe("aaa1111");
});

test("test_metadata_table_when_readonly", async () => {
  renderTable(kindOf("tags"));
  const table = await drawnTable();

  const columns = table.valueOf("columns") as TableColumn[];
  expect(columns.find((column) => column.key === "path")).toMatchObject({ editable: false, addInput: false });
});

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
    expect(rows.find((row) => row.key === "t1")?.cellClassNames?.description).toContain("is-dirty");
    expect(rows.find((row) => row.key === "t2")).toMatchObject({ className: "is-deleted", editable: false });
    expect(rows.find((row) => row.key === "t3")).toMatchObject({ editable: false });
    expect(rows.find((row) => row.key === "t4")?.values?.aliases).toBe("topic:a, topic:b");
  });
});

test("test_metadata_table_when_add_duplicate", async () => {
  renderTable(termsWith([termRow("source", "配信元"), termRow("kind", "種類")]), "種類");
  const table = await drawnTable();
  act(() => {
    table.emit("mdmark-row-add", { key: "new-term", values: { name: "新", aliases: "", description: "" } });
  });

  const { validateKey } = (table.valueOf("features") as { add: AddFeature }).add;

  expect(validateKey("source")).toBe("この ID は使用されています。別の ID を入力してください");
  expect(validateKey("new-term")).toBe("この ID は使用されています。別の ID を入力してください");
});

test("test_metadata_table_when_add_invalid", async () => {
  renderTable(kindOf("terms"));
  const table = await drawnTable();

  const { validateKey } = (table.valueOf("features") as { add: AddFeature }).add;

  expect(validateKey("Foo_1")).toBe("ID は英小文字・数字・ハイフンで入力してください");
});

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

test("test_metadata_table_when_edited_label", async () => {
  renderTable(kindOf("tags"));
  const table = await drawnTable();

  act(() => {
    table.emit("mdmark-cell-edit", { key: "n1", column: "tags", oldValue: "topic:a", value: "topic:a, topic:b" });
  });

  expect(editsOf()[0]?.label).toBe("タグ: notes/n1.yaml");
});

test("test_metadata_table_when_filtered_count", async () => {
  renderTable(termsWith([termRow("t1", "りんご"), termRow("t2", "みかん"), termRow("t3", "ぶどう")]), "みかん");
  const table = await drawnTable();

  expect(table.valueOf("rows") as TableRow[]).toHaveLength(1);
  expect(screen.getByRole("status")).toHaveTextContent("1 / 3 件");
});

test("test_metadata_table_when_locate", async () => {
  renderTable(termsWith([termRow("a", "あ"), termRow("b", "い")]), "", { docId: "b", count: 1 });
  const table = await drawnTable();

  await waitFor(() => expect(table.focusRow).toHaveBeenCalledTimes(1));
  expect(table.focusRow).toHaveBeenCalledWith("b");
});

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

  expect(createTableStateStore(STATE_KEY).getState().states.terms).toEqual(changed);
  expect(table.countOf("state")).toBe(1);
  expect(table.valueOf("state")).toEqual(saved);
});

test("test_metadata_table_when_tooltip", async () => {
  renderTable(kindOf("terms"));
  const button = await screen.findByRole("button", { name: "配信元 を削除" });

  act(() => button.focus());

  // Base UI の Tooltip の中身は role を持たないので、shadcn/ui の data-slot で探す
  await waitFor(() => expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent("配信元 を削除"));
});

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

test("test_metadata_table_when_caret", async () => {
  renderTable(kindOf("tags"));
  const table = await drawnTable();

  expect(table.valueOf("editCaret")).toBe("pointer");
});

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
