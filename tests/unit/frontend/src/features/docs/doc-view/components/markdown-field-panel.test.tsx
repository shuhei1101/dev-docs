import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import { MarkdownFieldPanel } from "@/features/docs/doc-view/components/markdown-field-panel";
import type { DocumentEdit, EditBlock } from "@/shared/api/generated/model";
import { usePendingEditsStore } from "@/shared/stores/pending-edits-store";
import { docEdit } from "@tests/helpers/fixtures";
import { failMdmarkLoad } from "@tests/helpers/mdmark-load";
import { renderWithTheme } from "@tests/helpers/render";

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
const block = edit.blocks[2] as EditBlock;

const renderPanel = (onClose = vi.fn()) =>
  renderWithTheme(
    <MarkdownFieldPanel
      source="s"
      docId="s@main:notes/n1"
      edit={edit}
      block={block}
      onClose={onClose}
    />,
  );

// エディタを書き換えると、変更を追加し、プレビューと「変更あり」「元に戻す」を出す（正常系）
test("test_markdown_field_panel", async () => {
  renderPanel();
  const editor = screen.getByRole("textbox", { name: "本文" });

  await userEvent.clear(editor);
  await userEvent.type(editor, "**太字**");

  expect(
    (usePendingEditsStore.getState().bySource["s"] ?? []).map(
      (item) => item.values,
    ),
  ).toEqual([{ "#items[i1].body": "**太字**" }]);
  await waitFor(() => expect(lastMarkdown()).toBe("**太字**"));
  expect(screen.getByText("変更あり")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "元に戻す" })).toBeInTheDocument();
});

// 「元に戻す」を押すと、エディタを元の値に戻し、変更を取り除く（正常系）
test("test_markdown_field_panel_when_reverted", async () => {
  renderPanel();
  const editor = screen.getByRole("textbox", { name: "本文" });
  await userEvent.type(editor, "追記");

  await userEvent.click(screen.getByRole("button", { name: "元に戻す" }));

  expect(screen.getByRole("textbox", { name: "本文" })).toHaveValue("**本文**");
  expect(usePendingEditsStore.getState().bySource["s"] ?? []).toHaveLength(0);
});

// 書き換えた後に Esc を押すと、変更を残したままパネルを閉じる（正常系）
test("test_markdown_field_panel_when_closed", async () => {
  const onClose = vi.fn();
  renderPanel(onClose);
  const editor = screen.getByRole("textbox", { name: "本文" });
  await userEvent.type(editor, "追記");

  await userEvent.keyboard("{Escape}");

  expect(onClose).toHaveBeenCalled();
  expect(usePendingEditsStore.getState().bySource["s"] ?? []).toHaveLength(1);
});

// mdmark を読み込めない場合、プレビューの代わりに失敗の案内を出し、エディタの変更は追加する（異常系）
test("test_markdown_field_panel_when_load_failed", async () => {
  failMdmarkLoad();
  renderPanel();

  expect(await screen.findByRole("note")).toHaveTextContent("プレビューを表示できませんでした");
  expect(screen.queryByRole("alert")).toBeNull();

  await userEvent.type(screen.getByRole("textbox", { name: "本文" }), "追記");

  expect((usePendingEditsStore.getState().bySource["s"] ?? []).map((item) => item.values)).toEqual([
    { "#items[i1].body": "**本文**追記" },
  ]);
});
