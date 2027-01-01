import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import {
  DocFieldEditor,
  EditableTitle,
} from "@/features/docs/doc-view/components/doc-field-editor";
import type { DocumentEdit, EditBlock } from "@/shared/api/generated/model";
import { usePendingEditsStore } from "@/shared/stores/pending-edits-store";
import { docEdit, editBlock } from "@tests/helpers/fixtures";
import { installFakeMdmarkElements, tableElement } from "@tests/helpers/mdmark-elements";
import { failMdmarkLoad } from "@tests/helpers/mdmark-load";
import { renderWithTheme } from "@tests/helpers/render";

installFakeMdmarkElements();

const mount = vi.hoisted(() => vi.fn());

vi.mock(
  "https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@develop/dist/index.js",
  () => ({ mount }),
);
vi.mock("@/shared/adapters/mdmark", async (importOriginal) =>
  (await import("@tests/helpers/mdmark-elements")).spyMdmarkAdapter(importOriginal),
);

/** mdmark が最後に描いた Markdown（最初の `mount` と、その後の `update` の最後） */
const rendered: string[] = [];
const lastMarkdown = () => rendered.at(-1) ?? "";

beforeEach(() => {
  mount.mockReset();
  rendered.length = 0;
  mount.mockImplementation((options: { markdown: string }) => {
    rendered.push(options.markdown);
    return { update: vi.fn(({ markdown }: { markdown: string }) => rendered.push(markdown)), destroy: vi.fn() };
  });
  usePendingEditsStore.setState({ bySource: {}, baseCommitBySource: {} });
});

const edit = docEdit() as unknown as DocumentEdit;

const renderEditor = (target: DocumentEdit = edit, onMarkdownOpen = vi.fn()) =>
  renderWithTheme(
    <DocFieldEditor
      source="s"
      docId="s@main:notes/n1"
      edit={target}
      onMarkdownOpen={onMarkdownOpen}
    />,
  );

const pendingValues = () =>
  (usePendingEditsStore.getState().bySource["s"] ?? []).map((item) => item.values);

// 入力欄を書き換えて Enter を押すと、欄を閉じて変更を追加し、本文に修正後の値と「変更あり」を出す（正常系）
test("test_doc_field_editor", async () => {
  renderEditor();

  await userEvent.click(screen.getByRole("button", { name: "概要 を編集" }));
  const input = screen.getByRole("textbox", { name: "概要" });
  await userEvent.clear(input);
  await userEvent.type(input, "修正後の概要{Enter}");

  expect(
    screen.queryByRole("textbox", { name: "概要" }),
  ).not.toBeInTheDocument();
  expect(pendingValues()).toEqual([{ summary: "修正後の概要" }]);
  await waitFor(() => expect(lastMarkdown()).toContain("修正後の概要"));
  expect(screen.getByText("変更あり")).toBeInTheDocument();
});

// 選択肢を持つ項目は、選択した値を変更に追加する（正常系）
test("test_doc_field_editor_when_enum", async () => {
  renderEditor();

  await userEvent.click(screen.getByRole("button", { name: "状態 を編集" }));
  await userEvent.click(screen.getByRole("combobox", { name: "状態" }));
  await userEvent.click(await screen.findByRole("option", { name: "current" }));

  expect(pendingValues()).toEqual([{ status: "current" }]);
});

// 表の項目のセルを書き換えると、表全体の値を変更に追加する。行の追加と選択は無効にし、表を再描画しない（正常系）
test("test_doc_field_editor_when_table", async () => {
  renderEditor();

  await userEvent.click(
    screen.getByRole("button", { name: "置き換え を編集" }),
  );
  const cell = await screen.findByRole("textbox", {
    name: "置き換え の 2 行目の replacement",
  });
  await userEvent.clear(cell);
  await userEvent.type(cell, "e");

  expect(pendingValues()).toEqual([
    {
      rows: [
        { word: "a", replacement: "b" },
        { word: "c", replacement: "e" },
      ],
    },
  ]);
  const table = tableElement();
  expect(table.valueOf("features")).not.toHaveProperty("add");
  expect(table.valueOf("features")).toMatchObject({ rowpress: { enabled: false } });
  expect(table.countOf("rows")).toBe(1);
});

// 日本語の変換を確定する Enter では、入力欄を閉じない（正常系）
test("test_doc_field_editor_when_composing", async () => {
  renderEditor();
  await userEvent.click(screen.getByRole("button", { name: "概要 を編集" }));
  const input = screen.getByRole("textbox", { name: "概要" });

  input.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      isComposing: true,
    }),
  );

  expect(screen.getByRole("textbox", { name: "概要" })).toBeInTheDocument();
});

// Markdown の項目の編集を押すと、その場に入力欄を出さずに、対象の項目を通知する（正常系）
test("test_doc_field_editor_when_markdown", async () => {
  const onMarkdownOpen = vi.fn();
  renderEditor(edit, onMarkdownOpen);

  await userEvent.click(
    screen.getByRole("button", { name: "i1 の 本文 を編集" }),
  );

  expect(onMarkdownOpen).toHaveBeenCalledWith(
    expect.objectContaining({ path: "#items[i1].body" }),
  );
  expect(
    screen.queryByRole("textbox", { name: "i1 の 本文" }),
  ).not.toBeInTheDocument();
});

// 変更した値が表示用の Markdown に無い場合、項目の本文を修正後の値のみで描く（正常系）
test("test_doc_field_editor_when_value_not_in_markdown", async () => {
  const linked = docEdit({
    blocks: [
      editBlock("#items[i1].body", {
        label: "i1 の 本文",
        type: "markdown",
        markdown: "[B](../b.yaml) を参照する",
        value: "[B](id:b) を参照する",
      }),
    ],
  }) as unknown as DocumentEdit;
  usePendingEditsStore.getState().upsert(
    "s",
    {
      key: "body:n1:#items[i1].body",
      kind: "body",
      op: "update",
      docId: "n1",
      docKind: "note",
      expectedVersion: "v-n1",
      docPath: "notes/n1.yaml",
      values: { "#items[i1].body": "修正後の本文" },
      before: { "#items[i1].body": "[B](id:b) を参照する" },
      label: "i1 の 本文（notes/n1.yaml）",
    },
    "ccc3333",
  );

  renderEditor(linked);

  await waitFor(() => expect(lastMarkdown()).toBe("修正後の本文"));
  expect(screen.getByText("変更あり")).toBeInTheDocument();
});

// ラベルと値が同じ文字列の場合も、項目の本文を修正後の値のみで描く（正常系）
test("test_doc_field_editor_when_value_repeated", async () => {
  const repeated = docEdit({
    blocks: [
      editBlock("summary", {
        label: "概要",
        markdown: "**概要**: 概要",
        value: "概要",
      }),
    ],
  }) as unknown as DocumentEdit;
  renderEditor(repeated);

  await userEvent.click(screen.getByRole("button", { name: "概要 を編集" }));
  const input = screen.getByRole("textbox", { name: "概要" });
  await userEvent.clear(input);
  await userEvent.type(input, "修正後{Escape}");

  await waitFor(() => expect(lastMarkdown()).toBe("修正後"));
});

// 値に `$&` などの置換の記号が含まれる場合、記号を展開せずにそのまま描く（正常系）
test("test_doc_field_editor_when_value_has_dollar", async () => {
  renderEditor();

  await userEvent.click(screen.getByRole("button", { name: "概要 を編集" }));
  const input = screen.getByRole("textbox", { name: "概要" });
  await userEvent.clear(input);
  await userEvent.type(input, "$& と $$ と $'{Enter}");

  await waitFor(() => expect(lastMarkdown()).toContain("$& と $$ と $'"));
});

// タイトルを書き換えて Esc を押すと、見出しを修正後の値にして変更を追加する（正常系）
test("test_editable_title", async () => {
  renderWithTheme(
    <EditableTitle
      source="s"
      edit={edit}
      block={edit.titleBlock as EditBlock}
    />,
  );

  await userEvent.click(
    screen.getByRole("button", { name: "タイトル を編集" }),
  );
  const input = screen.getByRole("textbox", { name: "タイトル" });
  await userEvent.clear(input);
  await userEvent.type(input, "新規のタイトル{Escape}");

  expect(
    screen.getByRole("heading", { level: 1, name: "新規のタイトル" }),
  ).toBeInTheDocument();
  expect(pendingValues()).toEqual([{ title: "新規のタイトル" }]);
});

// mdmark を読み込めない場合、項目が複数あっても失敗の表示を 1 つのみ出し、編集のボタンを出さない（異常系）
test("test_doc_field_editor_when_load_failed", async () => {
  failMdmarkLoad();

  renderEditor();

  expect(await screen.findAllByRole("alert")).toHaveLength(1);
  expect(screen.getByRole("alert")).toHaveTextContent("本文を表示できませんでした");
  expect(edit.blocks.length).toBeGreaterThan(1);
  expect(screen.queryByRole("button", { name: / を編集$/ })).toBeNull();
});

// mdmark を読み込めるようになった後に別の文書を開くと、失敗の表示を削除し、全ての項目を描く（正常系）
test("test_doc_field_editor_when_recovered", async () => {
  const { allow } = failMdmarkLoad();
  const view = renderEditor();
  await screen.findByRole("alert");

  allow();
  view.rerender(<DocFieldEditor source="s" docId="s@main:notes/n2" edit={edit} onMarkdownOpen={vi.fn()} />);

  await waitFor(() => {
    expect(screen.queryByRole("alert")).toBeNull();
  });
  expect(screen.getByRole("button", { name: "概要 を編集" })).toBeInTheDocument();
  await waitFor(() => {
    expect(mount).toHaveBeenCalledTimes(edit.blocks.length);
  });
});
