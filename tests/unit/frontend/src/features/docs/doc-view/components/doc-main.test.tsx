import { screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { DocMain } from "@/features/docs/doc-view/components/doc-main";
import breadcrumbClasses from "@/features/docs/doc-view/components/doc-breadcrumb.module.css";
import { documentResponse, page, refsResponse } from "@tests/helpers/fixtures";
import { renderInRouter } from "@tests/helpers/render";

vi.mock("@/features/docs/doc-view/components/doc-body", () => ({
  DocBody: () => <div data-testid="doc-body" />,
}));

const listedActive = (doc: ReturnType<typeof documentResponse>) => ({
  tab: doc.tabs[0],
  groups: ["設計"],
  page: page("A", "a.md"),
  listed: true,
});

const renderDocMain = (
  doc: ReturnType<typeof documentResponse>,
  emptyTab: unknown = null,
  active: unknown = listedActive(doc),
) =>
  renderInRouter(
    <DocMain
      doc={doc as never}
      active={active as never}
      search={{}}
      refs={refsResponse() as never}
      emptyTab={emptyTab as never}
      busy={false}
      onCommentSaved={vi.fn()}
      locating={null}
      onLocated={vi.fn()}
      onRetry={vi.fn()}
      onCompare={vi.fn()}
      onClearDiff={vi.fn()}
      onEditModeChange={vi.fn()}
      onMarkdownFieldOpen={vi.fn()}
    />,
  );

// パンくず・タイトル・本文を、`main` の領域に出す（正常系）
test("test_doc_main", async () => {
  renderDocMain(documentResponse());

  expect(await screen.findByRole("navigation", { name: "パンくず" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1, name: "A" })).toBeInTheDocument();
  expect(screen.getByTestId("doc-body")).toBeInTheDocument();
  expect(screen.getByRole("main")).toHaveAttribute("id", "main");
});

// 文書の無いタブを選んだ場合、本文の代わりに、文書が無い旨とタブまでのパンくずを出す（正常系）
test("test_doc_main_when_empty_tab", async () => {
  const doc = documentResponse();

  renderDocMain(doc, doc.tabs[1]);

  expect(await screen.findByRole("heading", { level: 1, name: "規約" })).toBeInTheDocument();
  expect(screen.getByText("規約の文書はありません")).toBeInTheDocument();
  expect(screen.queryByTestId("doc-body")).toBeNull();
  const crumbs = Array.from(
    screen.getByRole("navigation", { name: "パンくず" }).querySelectorAll(`.${breadcrumbClasses["item"]}`),
    (item) => item.textContent,
  );
  expect(crumbs).toEqual(["s", "規約"]);
});

// 本文の変換に失敗した場合、本文の代わりに変換の失敗を出す（異常系）
test("test_doc_main_when_conversion_error", async () => {
  renderDocMain(
    documentResponse({
      conversionError: { reason: "timeout", kind: "rules", script: "scripts/convert.py", detail: "x" },
    }),
  );

  expect(await screen.findByText("本文を変換できませんでした")).toBeInTheDocument();
  expect(screen.queryByTestId("doc-body")).toBeNull();
});

// 比較元がある場合、差分の案内を出す（正常系）
test("test_doc_main_when_diff", async () => {
  renderDocMain(documentResponse({ diff: { base: "7c0aa11" } }));

  expect(await screen.findByRole("region", { name: "差分" })).toBeInTheDocument();
});

// どのタブにも無い文書の場合、文書の名前を見出しにし、種類の名前をバッジとパンくずに出す（正常系）
test("test_doc_main_when_unlisted", async () => {
  const doc = documentResponse({ path: "memo/m1", name: "メモ 1", kindTitle: "メモ" });

  renderDocMain(doc, null, { tab: doc.tabs[0], groups: [], page: null, listed: false });

  expect(await screen.findByRole("heading", { level: 1, name: "メモ 1" })).toBeInTheDocument();
  // 種類のバッジとパンくずの 2 か所に文書の行の title が出る
  expect(screen.getAllByText("メモ")).toHaveLength(2);
  const crumbs = Array.from(
    screen.getByRole("navigation", { name: "パンくず" }).querySelectorAll(`.${breadcrumbClasses["item"]}`),
    (item) => item.textContent,
  );
  expect(crumbs).toEqual(["s", "メモ", "メモ 1"]);
  expect(screen.queryByRole("heading", { level: 1, name: "memo/m1" })).toBeNull();
  expect(screen.queryByText("設計書")).toBeNull();
});
