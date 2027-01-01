import { expect, test } from "vitest";

import { saveFailureMessage, toFieldErrors } from "@/features/settings/settings/problem-errors";
import { AppError, ClientValueError, NoResponseError } from "@/shared/core/app-error";

/** `detail` と、指定があれば project-index の失敗の種類・書き込みの結果が分からないことを持つ例外 */
const failure = (status: number, detail: string, kind?: string, outcomeUnknown?: boolean) =>
  new AppError(detail, status, {
    type: "about:blank",
    title: "ProjectIndexError",
    status,
    detail,
    nextSteps: [],
    ...(kind === undefined
      ? {}
      : { projectIndex: { address: "http://127.0.0.1:8786", reason: "r", kind } }),
    ...(outcomeUnknown === undefined ? {} : { outcomeUnknown }),
  });

// エラーのパスのうち、対象の配信元のもののみを項目に対応させ、全てのエラーを全体の一覧に含める（正常系）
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
  [failure(503, "読み込み中です。", "loading"), "端末の設定を保存できませんでした。読み込み中です。"],
  [failure(502, "処理できません。"), "端末の設定を保存できませんでした。処理できません。"],
  [failure(500, "内部の情報"), "端末の設定を保存できませんでした。"],
])("test_save_failure_message: %s", (error, expected) => {
  // 実行・検証
  expect(saveFailureMessage(error)).toBe(expected);
});

// 保存されたかが分からない場合（正常系）
test.each([
  new NoResponseError("x。"),
  failure(503, "x。", "unreachable", true),
  failure(503, "x。", "timeout", true),
  failure(502, "x。", "failed", true),
])("test_save_failure_message_when_unknown: %s", (error) => {
  // 実行・検証
  expect(saveFailureMessage(error)).toBe(
    "端末の設定が保存されたかを確認できませんでした。x。再読み込みして確認してください。",
  );
});

// 保存の後の再取得が読み込み中の場合（正常系）
test("test_save_failure_message_when_unknown_loading", () => {
  // 準備
  const error = failure(503, "x。", "loading", true);

  // 実行・検証
  expect(saveFailureMessage(error)).toBe(
    "端末の設定が保存されたかを確認できませんでした。project-index が配信元を読み込み中です。しばらく待ってから、再読み込みして確認してください。",
  );
});

/** 検証に合格しない応答の例外 */
const invalid = (status: number, errors?: { path: string; reason: string }[]) =>
  new ClientValueError("x", status, {
    type: "about:blank",
    title: "Error",
    status,
    detail: "本文の形式が正しくありません。",
    nextSteps: [],
    ...(errors === undefined ? {} : { errors }),
  });

// 検証の違反の場合（正常系）
test.each([
  [
    invalid(422, [
      { path: "sources[0].id", reason: "使用できない文字があります" },
      { path: "sources[1].config", reason: "ファイルがありません" },
    ]),
    "端末の設定を保存できませんでした。sources[0].id: 使用できない文字があります、sources[1].config: ファイルがありません",
  ],
  [invalid(400), "端末の設定を保存できませんでした。本文の形式が正しくありません。"],
])("test_save_failure_message_when_violations: %s", (error, expected) => {
  // 実行・検証
  expect(saveFailureMessage(error)).toBe(expected);
});
