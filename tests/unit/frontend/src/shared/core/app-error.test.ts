import { expect, test } from "vitest";

import { AppError, ClientValueError, NoResponseError, NotFoundError, reasonOf } from "@/shared/core/app-error";

const problemResponse = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/problem+json" },
  });

// ステータスが 422 の problem+json の応答の場合、項目ごとのエラーを持つ、入力の誤りのエラーに変換する（異常系）
test("test_from_response", async () => {
  const errors = [
    { path: "sources[1].config[0]", reason: "ファイルがありません" },
    { path: "sources[0].id", reason: "使用できない文字があります" },
  ];
  const response = problemResponse(422, {
    type: "urn:dev-docs:error:ValidationFailedError",
    title: "ValidationFailedError",
    status: 422,
    detail: "端末の設定を保存できません",
    nextSteps: [],
    errors,
  });

  const error = await AppError.fromResponse(response);

  expect(error).toBeInstanceOf(ClientValueError);
  expect(error.status).toBe(422);
  expect(error.problem?.errors).toEqual(errors);
});

// ステータスが 404 の problem+json の応答の場合、無いものの情報を持つ、見つからないエラーに変換する（異常系）
test("test_from_response_when_not_found", async () => {
    const response = problemResponse(404, {
    type: "urn:dev-docs:error:DocumentNotFoundError",
    title: "DocumentNotFoundError",
    status: 404,
    detail: "文書がありません",
    nextSteps: [],
    missing: "doc",
    value: "a.md",
  });

  const error = await AppError.fromResponse(response);

  expect(error).toBeInstanceOf(NotFoundError);
  expect(error.problem).toMatchObject({ missing: "doc", value: "a.md" });
});

// problem+json でない応答の場合、ステータスのみを持つエラーに変換する（異常系）
test("test_from_response_when_not_problem", async () => {
  const response = new Response("<html>Bad Gateway</html>", {
    status: 502,
    headers: { "Content-Type": "text/html" },
  });

  const error = await AppError.fromResponse(response);

  expect(error.constructor).toBe(AppError);
  expect(error.problem).toBeNull();
  expect(error.message).toBe("HTTP 502");
});

// 例外の種類ごとの理由（正常系）
test.each([
  [
    new AppError("x", 500, {
      type: "about:blank",
      title: "InternalError",
      status: 500,
      detail: "詳細",
      nextSteps: [],
    }),
    "詳細",
  ],
  [new AppError("HTTP 502", 502), "HTTP 502"],
  [new NoResponseError("x"), "x"],
  [new Error("y"), "Error: y"],
])("test_reason_of: %s", (error, expected) => {
  // 実行・検証
  expect(reasonOf(error)).toBe(expected);
});
