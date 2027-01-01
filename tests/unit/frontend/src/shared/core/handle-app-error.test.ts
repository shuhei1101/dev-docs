import { beforeEach, expect, test, vi } from "vitest";

import { AppError, NoResponseError } from "@/shared/core/app-error";
import { handleAppError } from "@/shared/core/handle-app-error";
import { logger } from "@/shared/lib/logger";
import { toast } from "@/shared/lib/toast";

vi.mock("@/shared/lib/toast", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock("@/shared/lib/logger", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const serverError = () =>
  AppError.fromResponse(
    new Response(
      JSON.stringify({
        type: "urn:dev-docs:error:InternalError",
        title: "InternalError",
        status: 500,
        detail: "x",
        nextSteps: [],
      }),
      { status: 500, headers: { "Content-Type": "application/problem+json" } },
    ),
  );

beforeEach(() => {
  vi.clearAllMocks();
});

// サーバーのエラーの場合、詳細を 1 回通知し、`app_error` をログに記録する（異常系）
test("test_handle_app_error", async () => {
  handleAppError(await serverError());

  expect(toast.error).toHaveBeenCalledTimes(1);
  expect(toast.error).toHaveBeenCalledWith("x");
  expect(logger.error).toHaveBeenCalledTimes(1);
  expect(vi.mocked(logger.error).mock.calls[0]?.[0]).toBe("app_error");
});

// 文を指定した場合、エラーの詳細の代わりに、その文を通知する（異常系）
test("test_handle_app_error_when_message", async () => {
  handleAppError(await serverError(), { message: "列の表示を保存できませんでした。" });

  expect(toast.error).toHaveBeenCalledWith("列の表示を保存できませんでした。");
});

// 想定していない例外の場合、予期しないエラーとして通知する（異常系）
test("test_handle_app_error_when_unknown", () => {
  handleAppError(new TypeError("y"));

  expect(toast.error).toHaveBeenCalledWith("予期しないエラーが起きました。");
});

// 応答が無い理由で通知する（正常系）
test("test_handle_app_error_when_no_response", () => {
  // 実行
  handleAppError(new NoResponseError("z"));

  // 検証
  expect(toast.error).toHaveBeenCalledTimes(1);
  expect(toast.error).toHaveBeenCalledWith("z");
});

// 画面が別の場所に表示する場合は通知しない（正常系）
test("test_handle_app_error_when_not_notified", async () => {
  // 準備
  const error = await serverError();

  // 実行
  handleAppError(error, { notify: false });

  // 検証
  expect(toast.error).not.toHaveBeenCalled();
  expect(logger.error).toHaveBeenCalledTimes(1);
  expect(vi.mocked(logger.error).mock.calls[0]?.[0]).toBe("app_error");
});
