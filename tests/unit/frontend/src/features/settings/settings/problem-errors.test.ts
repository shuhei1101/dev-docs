import { expect, test } from "vitest";

import { saveFailureMessage, toFieldErrors } from "@/features/settings/settings/problem-errors";
import { AppError, NoResponseError } from "@/shared/core/app-error";

/** `detail` と、指定があれば project-index の失敗の種類を持つ例外 */
const failure = (status: number, detail: string, kind?: string) =>
  new AppError(detail, status, {
    type: "about:blank",
    title: "ProjectIndexError",
    status,
    detail,
    nextSteps: [],
    ...(kind === undefined
      ? {}
      : { projectIndex: { address: "http://127.0.0.1:8786", reason: "r", kind } }),
  } as AppError["problem"]);

test("test_to_field_errors", () => {
  const errors = [
    { path: "sources[1].config[0]", reason: "ファイルがありません" },
    { path: "sources[0].id", reason: "使用できない文字があります" },
  ];

  const result = toFieldErrors(errors, 1);

  expect(result.fields).toEqual([{ name: "config", message: "ファイルがありません" }]);
  expect(result.summary).toHaveLength(2);
});

// 保存されなかった場合（正常系）
test.each([
  [failure(503, "接続できません。", "unreachable"), "端末の設定を保存できませんでした。接続できません。"],
  [failure(502, "処理できません。"), "端末の設定を保存できませんでした。処理できません。"],
  [failure(500, "内部の情報"), "端末の設定を保存できませんでした。"],
])("test_save_failure_message: %s", (error, expected) => {
  // 実行・検証
  expect(saveFailureMessage(error)).toBe(expected);
});

// 保存されたかが分からない場合（正常系）
test.each([new NoResponseError("x。"), failure(503, "x。", "timeout")])(
  "test_save_failure_message_when_unknown: %s",
  (error) => {
    // 実行・検証
    expect(saveFailureMessage(error)).toBe(
      "端末の設定が保存されたかを確認できませんでした。x。再読み込みして確認してください。",
    );
  },
);
