import { QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test, vi } from "vitest";

import { WholeFileEditor } from "@/features/docs/doc-view/components/whole-file-editor";
import type { DocumentEdit } from "@/shared/api/generated/model";
import { usePendingEditsStore } from "@/shared/stores/pending-edits-store";
import { docEdit } from "@tests/helpers/fixtures";
import { server } from "@tests/helpers/msw-server";
import { failMdmarkLoad } from "@tests/helpers/mdmark-load";
import { createTestQueryClient, renderWithTheme } from "@tests/helpers/render";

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

const renderEditor = (
  edit: DocumentEdit = docEdit() as unknown as DocumentEdit,
) =>
  renderWithTheme(
    <QueryClientProvider client={createTestQueryClient()}>
      <WholeFileEditor
        source="s"
        path="notes/n1"
        docId="s@main:notes/n1"
        markdown="# n1"
        edit={edit}
      />
    </QueryClientProvider>,
  );

const preview = (body: Record<string, unknown>, calls: unknown[] = []) =>
  server.use(
    http.post("/_api/sources/s/preview", async ({ request }) => {
      calls.push(await request.json());
      return HttpResponse.json({
        markdown: null,
        conversionError: null,
        fallback: false,
        ...body,
      });
    }),
  );

// ファイル全体を書き換えると、変更を 1 件にまとめ、プレビューを 1 回のみ取得して描く（正常系）
test("test_whole_file_editor", async () => {
  const calls: unknown[] = [];
  preview({ markdown: "# n1\n\n修正後の概要" }, calls);
  renderEditor();
  const editor = screen.getByRole("textbox", { name: "notes/n1.yaml" });

  await userEvent.clear(editor);
  await userEvent.type(editor, "title: n1{Enter}summary: 修正後の概要");

  expect(
    (usePendingEditsStore.getState().bySource["s"] ?? []).map((item) =>
      Object.keys(item.values),
    ),
  ).toEqual([["@file"]]);
  await waitFor(() => expect(lastMarkdown()).toBe("# n1\n\n修正後の概要"));
  expect(calls).toHaveLength(1);
});

// YAML として解析できない場合、失敗した場所と理由を出し、直前のプレビューを残す（異常系）
test("test_whole_file_editor_when_invalid", async () => {
  preview({
    conversionError: {
      reason: "invalid_yaml",
      kind: "note",
      detail: "found character '\\t'",
      file: "notes/n1.yaml",
      line: 3,
      column: 1,
    },
  });
  renderEditor();
  const editor = screen.getByRole("textbox", { name: "notes/n1.yaml" });

  await userEvent.type(editor, "{Enter}\tstatus: draft");

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("YAML として解析できません");
  expect(alert).toHaveTextContent("3 行 1 列:");
  expect(editor).toHaveAttribute("aria-invalid", "true");
  expect(lastMarkdown()).toBe("# n1");
});

// 解析に失敗した場所が不明な場合、行と列を省いて理由のみを出す（異常系）
test("test_whole_file_editor_when_invalid_position_unknown", async () => {
  preview({
    conversionError: {
      reason: "invalid_yaml",
      kind: "note",
      detail: "month must be in 1..12, not 13",
      file: "notes/n1.yaml",
      line: null,
      column: null,
    },
  });
  renderEditor();

  await userEvent.type(
    screen.getByRole("textbox", { name: "notes/n1.yaml" }),
    "{Enter}date: 2026-13-45",
  );

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(
    /^YAML として解析できませんmonth must be in 1\.\.12, not 13。/,
  );
  expect(alert).not.toHaveTextContent(/行|列/);
});

// 配信元の変換を使用できない場合、標準の変換で表示している旨を出す（正常系）
test("test_whole_file_editor_when_fallback", async () => {
  preview({ markdown: "# n1", fallback: true });
  renderEditor();

  await userEvent.type(
    screen.getByRole("textbox", { name: "notes/n1.yaml" }),
    " ",
  );

  expect(
    await screen.findByText(
      "この種類のプレビューは、配信元の変換を使用できないため標準の変換で表示しています。",
    ),
  ).toBeInTheDocument();
});

// Markdown の文書の場合、プレビューの API を呼ばずに、エディタの内容をそのまま描く（正常系）
test("test_whole_file_editor_when_markdown", async () => {
  const calls: unknown[] = [];
  preview({}, calls);
  renderEditor(
    docEdit({
      language: "markdown",
      filePath: "guide.md",
      source: "# ガイド\n",
      blocks: [],
      titleBlock: null,
    }) as unknown as DocumentEdit,
  );
  const editor = screen.getByRole("textbox", { name: "guide.md" });

  await userEvent.type(editor, "追記");

  await waitFor(() => expect(lastMarkdown()).toBe("# ガイド\n追記"));
  expect(calls).toHaveLength(0);
});

// mdmark を読み込めない場合、原因と再読み込みのボタンを出し、エディタの変更は追加する（異常系）
test("test_whole_file_editor_when_load_failed", async () => {
  const { message } = failMdmarkLoad();
  preview({ markdown: "# n1" });
  renderEditor();

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("プレビューを表示できませんでした");
  expect(alert).toHaveTextContent(`原因: ${message}`);
  expect(screen.getByRole("button", { name: "再読み込み" })).toBeInTheDocument();

  await userEvent.type(screen.getByRole("textbox", { name: "notes/n1.yaml" }), "追記");

  expect((usePendingEditsStore.getState().bySource["s"] ?? []).map((item) => Object.keys(item.values))).toEqual([
    ["@file"],
  ]);
});

// プレビューの取得に失敗する（異常系）
test("test_whole_file_editor_when_preview_failed", async () => {
  // 準備
  let calls = 0;
  let deliver = () => {};
  const delivered = new Promise<void>((resolve) => {
    deliver = resolve;
  });
  server.use(
    http.post("/_api/sources/s/preview", async () => {
      calls += 1;
      if (calls === 1) {
        return HttpResponse.json(
          { type: "about:blank", title: "ProjectIndexError", status: 503, detail: "応答がありません", nextSteps: [] },
          { status: 503, headers: { "Content-Type": "application/problem+json" } },
        );
      }
      await delivered;
      return HttpResponse.json({ markdown: "# 修正後", conversionError: null, fallback: false });
    }),
  );
  renderEditor();
  const editor = screen.getByRole("textbox", { name: "notes/n1.yaml" });

  // 実行（1 回目は 503）
  await userEvent.type(editor, "a");

  // 検証
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("プレビューを表示できませんでした");
  expect(alert).toHaveTextContent("応答がありません");
  expect(lastMarkdown()).toBe("# n1");

  // 実行（2 回目の応答を待つ間）
  await userEvent.type(editor, "b");
  await waitFor(() => {
    expect(calls).toBe(2);
  });

  // 検証
  expect(screen.getByRole("alert")).toBeInTheDocument();

  // 実行（2 回目は 200）
  deliver();

  // 検証
  await waitFor(() => {
    expect(lastMarkdown()).toBe("# 修正後");
  });
  expect(screen.queryByRole("alert")).toBeNull();
});
