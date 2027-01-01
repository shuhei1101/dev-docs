import { HttpResponse, delay, http } from "msw";
import { afterEach, expect, test } from "vitest";

import { PROBLEM_HEADERS, problem } from "@tests/helpers/fixtures";
import { server } from "@tests/helpers/msw-server";
import { apiClient } from "@/shared/adapters/api-client";
import { AppError, NoResponseError, VersionConflictError } from "@/shared/core/app-error";
import { TIMEOUTS_META } from "@/shared/core/screen-timeouts";

/** 画面の API の待ちの上限（秒）を `<meta>` で指定する */
const setApiTimeout = (apiSec: number) => {
  const meta = document.createElement("meta");
  meta.name = TIMEOUTS_META;
  meta.content = JSON.stringify({ apiSec, mdmarkSec: 15 });
  document.head.append(meta);
};

/** 本文を返却し終えない応答 */
const unfinished = (status: number) =>
  new HttpResponse(
    new ReadableStream({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode("{"));
      },
    }),
    // 長さを指定し、打ち切った後の接続の終了が、本文の完了として扱われないようにする
    { status, headers: { ...PROBLEM_HEADERS, "Content-Length": "100" } },
  );

afterEach(() => {
  document.head.querySelector(`meta[name="${TIMEOUTS_META}"]`)?.remove();
});

// 成功の応答の場合、JSON の本文を返却する（正常系）
test("test_api_client", async () => {
  server.use(http.get("/_api/x", () => HttpResponse.json({ a: 1 })));

  expect(await apiClient("/_api/x")).toEqual({ a: 1 });
});

// ステータスが 409 の problem+json の応答の場合、競合のエラーを送出する（異常系）
test("test_api_client_when_problem", async () => {
  server.use(
    http.get("/_api/x", () =>
      HttpResponse.json(problem(409), { status: 409, headers: PROBLEM_HEADERS }),
    ),
  );

  await expect(apiClient("/_api/x")).rejects.toBeInstanceOf(VersionConflictError);
});

// 通信に失敗した場合、ステータスを 0 にした、応答が無いことのエラーを送出する（異常系）
test("test_api_client_when_network_error", async () => {
  server.use(http.get("/_api/x", () => HttpResponse.error()));

  const error = await apiClient("/_api/x").catch((caught: unknown) => caught);

  expect(error).toBeInstanceOf(NoResponseError);
  expect((error as AppError).status).toBe(0);
  expect((error as AppError).message).toBe("サーバーとの通信に失敗しました。");
});

// 応答が上限までに無い（異常系）
test.each([
  ["応答しない", async () => { await delay("infinite"); return new HttpResponse(); }],
  ["200 の本文を返却し終えない", () => unfinished(200)],
  ["504 の本文を返却し終えない", () => unfinished(504)],
])("test_api_client_when_timeout: %s", async (_name, respond) => {
  // 準備
  setApiTimeout(0.05);
  server.use(http.get("/_api/x", respond));

  // 実行
  const error = await apiClient("/_api/x").catch((caught: unknown) => caught);

  // 検証
  expect(error).toBeInstanceOf(NoResponseError);
  expect((error as AppError).message).toBe(
    "サーバーの応答を待つ上限の 0.05 秒を超えました。上限は、端末の設定の timeouts.screen.api_sec で変更できます。",
  );
});

// 呼び出し元が中止する（異常系）
test("test_api_client_when_aborted", async () => {
  // 準備
  server.use(http.get("/_api/x", async () => { await delay("infinite"); return new HttpResponse(); }));
  const controller = new AbortController();

  // 実行
  const pending = apiClient("/_api/x", { signal: controller.signal }).catch((caught: unknown) => caught);
  controller.abort();
  const error = await pending;

  // 検証
  expect(error).not.toBeInstanceOf(AppError);
  expect((error as Error).name).toBe("AbortError");
});
