import { AppError, NoResponseError } from "@/shared/core/app-error";
import { readScreenTimeouts, timeoutReason } from "@/shared/core/screen-timeouts";

/** orval が生成した API の関数が通る fetch。失敗を AppError にするのはここだけ */
export const apiClient = async <T>(
  url: string,
  init: RequestInit = {},
): Promise<T> => {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (
    init.body !== undefined &&
    init.body !== null &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }
  const { apiSec } = readScreenTimeouts();
  const caller = init.signal ?? null;
  const timeout = AbortSignal.timeout(apiSec * 1000);
  const signal = caller === null ? timeout : AbortSignal.any([caller, timeout]);

  /** 応答か本文を受け取れなかった例外を、中止・時間切れ・通信の失敗に分ける */
  const toFailure = (error: unknown): unknown => {
    // 画面の移動などで呼び出し元が中止した: 失敗として扱わせず、そのまま伝える
    if (caller?.aborted) return error;
    if (timeout.aborted) {
      const reason = timeoutReason({ limitSec: apiSec, key: "timeouts.screen.api_sec" });
      return new NoResponseError(`サーバーの応答を${reason}。`);
    }
    return new NoResponseError("サーバーとの通信に失敗しました。");
  };

  let response: Response;
  try {
    response = await fetch(url, { ...init, headers, signal });
  } catch (error) {
    throw toFailure(error);
  }
  if (!response.ok) {
    const error = await AppError.fromResponse(response);
    // fromResponse は本文の読み込みの失敗を例外にしないため、途中で打ち切られたかを確認する
    throw signal.aborted ? toFailure(signal.reason) : error;
  }
  if (response.status === 204) return undefined as T;
  let body: string;
  try {
    body = await response.text();
  } catch (error) {
    throw toFailure(error);
  }
  return JSON.parse(body) as T;
};

export default apiClient;
