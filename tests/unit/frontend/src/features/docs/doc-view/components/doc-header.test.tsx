import { screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { DocHeader } from "@/features/docs/doc-view/components/doc-header";
import classes from "@/features/docs/doc-view/components/doc-header.module.css";
import { renderWithTheme } from "@tests/helpers/render";

test("test_doc_header", () => {
  const { container } = renderWithTheme(
    <DocHeader title="A" kind="設計書" path="docs/a" updatedAt="2026-10-26T14:40:00Z" />,
  );

  expect(screen.getByRole("heading", { level: 1, name: "A" })).toBeInTheDocument();
  expect(screen.getByText("更新 10/26 23:40 JST")).toBeInTheDocument();
  expect(container.querySelector("time")).toHaveAttribute("datetime", "2026-10-26T14:40:00Z");
});

test("test_doc_header_when_no_kind", () => {
  const { container } = renderWithTheme(
    <DocHeader title="D-1" path="_decisions/D-1" updatedAt="2026-10-26T14:40:00Z" />,
  );

  // 種類のバッジ（span）を出さない
  expect(container.querySelector("span")).toBeNull();
  expect(screen.getByText("_decisions/D-1")).toBeInTheDocument();
  expect(screen.getByText("更新 10/26 23:40 JST")).toBeInTheDocument();
});

test("test_doc_header_when_title_only", () => {
  const { container } = renderWithTheme(<DocHeader title="空" />);

  expect(screen.getByRole("heading", { level: 1, name: "空" })).toBeInTheDocument();
  expect(container.querySelector("code")).toBeNull();
  expect(container.querySelector("time")).toBeNull();
});

test("test_doc_header_when_editing", () => {
  renderWithTheme(<DocHeader title="A" editing actions={<button type="button">編集を終了</button>} />);

  const titleRow = screen.getByRole("heading", { level: 1, name: "A" }).parentElement;
  const button = screen.getByRole("button", { name: "編集を終了" });

  expect(titleRow).toHaveAttribute("data-editing");
  expect(button.parentElement).toHaveClass(classes["actions"] as string);
  expect(titleRow).toContainElement(button.parentElement);
});
