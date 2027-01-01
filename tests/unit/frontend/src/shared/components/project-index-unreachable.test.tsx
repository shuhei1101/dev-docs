import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import {
  ProjectIndexUnreachableAlert,
  toProjectIndexUnreachable,
} from "@/shared/components/project-index-unreachable";
import { AppError } from "@/shared/core/app-error";
import { renderWithTheme } from "@tests/helpers/render";

const ADDRESS = "http://127.0.0.1:8786";

const problemOf = (status: number, projectIndex: Record<string, string>) =>
  new AppError("x", status, {
    type: "about:blank",
    title: "x",
    status,
    detail: "x",
    nextSteps: [],
    projectIndex,
  });

// project-index の失敗の情報を持つエラーから、接続先・理由・種類を返却する（正常系）
test("test_to_project_index_unreachable", () => {
  const error = problemOf(502, {
    address: ADDRESS,
    reason: "r",
    kind: "failed",
  });

  expect(toProjectIndexUnreachable(error)).toEqual({
    address: ADDRESS,
    reason: "r",
    kind: "failed",
  });
});

// 失敗の種類が無い場合、種類を「接続できない」にする（正常系）
test("test_to_project_index_unreachable_when_kind_missing", () => {
  const error = problemOf(503, { address: ADDRESS, reason: "r" });

  expect(toProjectIndexUnreachable(error)?.kind).toBe("unreachable");
});

// project-index の失敗の情報を持たないエラーの場合、`null` を返却する（正常系）
test("test_to_project_index_unreachable_when_other", () => {
  const notFound = new AppError("x", 404, null);

  expect(toProjectIndexUnreachable(notFound)).toBeNull();
  expect(toProjectIndexUnreachable(new Error("x"))).toBeNull();
});

// 失敗の種類ごとの見出しと、接続先・理由を出す（異常系）
test.each([
  ["unreachable", "project-index に接続できませんでした"],
  ["timeout", "project-index から応答がありませんでした"],
  ["loading", "project-index が配信元を読み込み中です"],
  ["failed", "project-index が要求を処理できませんでした"],
] as const)("test_project_index_unreachable_alert %s", (kind, title) => {
  renderWithTheme(
    <ProjectIndexUnreachableAlert
      kind={kind}
      address={ADDRESS}
      reason="理由の本文"
      onReload={() => {}}
    />,
  );

  expect(screen.getByText(title)).toBeInTheDocument();
  expect(screen.getByText(ADDRESS)).toBeInTheDocument();
  expect(screen.getByText("理由の本文")).toBeInTheDocument();
});

// 「再読み込み」を押すと、指定した処理を 1 回呼ぶ（正常系）
test("test_project_index_unreachable_alert_when_reload", async () => {
  const onReload = vi.fn();
  renderWithTheme(
    <ProjectIndexUnreachableAlert
      address={ADDRESS}
      reason="理由の本文"
      onReload={onReload}
    />,
  );

  await userEvent.click(screen.getByRole("button", { name: "再読み込み" }));

  expect(onReload).toHaveBeenCalledTimes(1);
});
