import { z } from "zod";

/** 画面の配信が `index.html` に入れる、画面の制限時間（秒）の meta の name */
export const TIMEOUTS_META = "dev-docs-timeouts";

const ScreenTimeoutsSchema = z.object({
  /** 画面の API の応答を待つ上限 */
  apiSec: z.number().positive(),
  /** mdmark の CSS と JS の読み込みを合わせて待つ上限 */
  mdmarkSec: z.number().positive(),
});

export type ScreenTimeouts = z.infer<typeof ScreenTimeoutsSchema>;

/** meta が無いとき（Vite の開発サーバーなど）に使用する秒数（端末の設定の既定値と同じ値） */
export const DEFAULT_SCREEN_TIMEOUTS: ScreenTimeouts = { apiSec: 150, mdmarkSec: 15 };

/** 画面の制限時間を meta から読み込む。meta の値の誤りは画面の配信の不具合のため、例外のままにする */
export const readScreenTimeouts = (doc: Document = document): ScreenTimeouts => {
  const meta = doc.head.querySelector<HTMLMetaElement>(`meta[name="${TIMEOUTS_META}"]`);
  if (meta === null) return DEFAULT_SCREEN_TIMEOUTS;
  return ScreenTimeoutsSchema.parse(JSON.parse(meta.content));
};

type TimeoutReasonArgs = {
  limitSec: number;
  /** 上限を変更する端末の設定のキー */
  key: "timeouts.screen.api_sec" | "timeouts.screen.mdmark_sec";
};

/** 時間切れの理由の文（末尾の句点は呼び出し元が続ける） */
export const timeoutReason = ({ limitSec, key }: TimeoutReasonArgs): string =>
  `待つ上限の ${String(limitSec)} 秒を超えました。上限は、端末の設定の ${key} で変更できます`;
