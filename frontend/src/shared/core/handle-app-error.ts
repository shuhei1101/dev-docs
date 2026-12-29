import { toast } from "@/shared/lib/toast";

import { AppError, NoResponseError, reasonOf } from "@/shared/core/app-error";
import { logger } from "@/shared/lib/logger";

/** 呼び出し元が文言を指定しないときの通知の文 */
const defaultMessage = (error: unknown): string => {
  // 応答が無い: 例外が画面に出す理由を持つ
  if (error instanceof NoResponseError) return reasonOf(error);
  if (error instanceof AppError) return error.problem?.detail ?? "通信に失敗しました。";
  return "予期しないエラーが起きました。";
};

/** 例外の種類に合う通知を出し、ログを出力する */
export const handleAppError = (
  error: unknown,
  /** `notify` は、画面が失敗を別の場所に表示する場合に `false` にする（ログのみ出力する） */
  options: { message?: string; notify?: boolean } = {},
): void => {
  if (options.notify !== false) toast.error(options.message ?? defaultMessage(error));
  logger.error("app_error", {
    status: error instanceof AppError ? error.status : undefined,
    type: error instanceof AppError ? error.problem?.type : undefined,
    error,
  });
};
