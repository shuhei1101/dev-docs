import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { DocBreadcrumb } from "@/features/docs/doc-view/components/doc-breadcrumb";
import breadcrumbClasses from "@/features/docs/doc-view/components/doc-breadcrumb.module.css";
import { group, page } from "@tests/helpers/fixtures";
import { renderInRouter } from "@tests/helpers/render";

const designTab = { title: "設計", active: true, items: [group("設計", [page("A", "a.md")])] };
const emptyRuleTab = { title: "規約", active: false, items: [] };

const renderBreadcrumb = (emptyTab: unknown, groups: string[] = ["設計"]) =>
  renderInRouter(
    <DocBreadcrumb
      source="s"
      active={{ tab: designTab, groups, page: page("A", "a.md"), listed: true } as never}
      emptyTab={emptyTab as never}
      kindTitle="設計書"
      docName="A"
      search={{}}
    />,
  );

const crumbLabels = (nav: HTMLElement) =>
  Array.from(nav.querySelectorAll(`.${breadcrumbClasses["item"]}`), (item) => item.textContent);

test("test_doc_breadcrumb", async () => {
  renderBreadcrumb(null);

  const nav = await screen.findByRole("navigation", { name: "パンくず" });
  expect(crumbLabels(nav)).toEqual(["s", "設計", "設計", "A"]);
  expect(within(nav).getByRole("link", { name: "s" })).toBeInTheDocument();
  expect(within(nav).getByRole("link", { name: "設計" })).toBeInTheDocument();
  expect(within(nav).getByText("A")).toHaveAttribute("aria-current", "page");
});

test("test_doc_breadcrumb_when_nested_group", async () => {
  renderBreadcrumb(null, ["設計書", "画面"]);

  const nav = await screen.findByRole("navigation", { name: "パンくず" });
  expect(crumbLabels(nav)).toEqual(["s", "設計", "設計書", "画面", "A"]);
  expect(within(nav).queryByRole("link", { name: "設計書" })).toBeNull();
  expect(within(nav).queryByRole("link", { name: "画面" })).toBeNull();
  expect(within(nav).getByText("A")).toHaveAttribute("aria-current", "page");
});

test("test_doc_breadcrumb_when_empty_tab", async () => {
  renderBreadcrumb(emptyRuleTab);

  const nav = await screen.findByRole("navigation", { name: "パンくず" });
  expect(crumbLabels(nav)).toEqual(["s", "規約"]);
  expect(within(nav).queryByRole("link", { name: "規約" })).toBeNull();
  expect(within(nav).getByText("規約")).toHaveAttribute("aria-current", "page");
  expect(within(nav).queryByText("設計")).toBeNull();
  expect(within(nav).queryByText("A")).toBeNull();
});

const introTab = { title: "はじめに", active: false, items: [page("G", "g.md")] };

const renderUnlisted = (kindTitle: string | null, docName: string) =>
  renderInRouter(
    <DocBreadcrumb
      source="s"
      active={{ tab: introTab, groups: [], page: null, listed: false } as never}
      emptyTab={null}
      kindTitle={kindTitle}
      docName={docName}
      search={{}}
    />,
  );

test("test_doc_breadcrumb_when_unlisted", async () => {
  renderUnlisted("メモ", "メモ 1");

  const nav = await screen.findByRole("navigation", { name: "パンくず" });
  expect(crumbLabels(nav)).toEqual(["s", "メモ", "メモ 1"]);
  expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["s"]);
  expect(within(nav).getByText("メモ 1")).toHaveAttribute("aria-current", "page");
  expect(within(nav).queryByText("はじめに")).toBeNull();
});

test("test_doc_breadcrumb_when_no_kind_title", async () => {
  renderUnlisted(null, "D-1");

  const nav = await screen.findByRole("navigation", { name: "パンくず" });
  expect(crumbLabels(nav)).toEqual(["s", "D-1"]);
  expect(within(nav).getByText("D-1")).toHaveAttribute("aria-current", "page");
});
