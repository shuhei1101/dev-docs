import type { SourceFormValues } from "@/features/settings/settings/form";
import { toProjectIndexUnreachable } from "@/shared/components/project-index-unreachable";
import { AppError, ClientValueError, NoResponseError, reasonOf } from "@/shared/core/app-error";

type Violation = { path: string; reason: string };

export type FieldError = { name: keyof SourceFormValues; message: string };

const FIELDS: [RegExp, keyof SourceFormValues][] = [
  [/^id$/, "id"],
  [/^config(\[\d+\])*$/, "config"],
  [/^enabled$/, "enabled"],
  [/^scope\.read(\[\d+\])*$/, "read"],
  [/^scope\.write(\[\d+\])*$/, "write"],
];

/** 違反の `path`（`sources[{index}].…`）が指す入力欄を返却する。編集・追加した行のものでなければ undefined */
export const fieldOf = (
  path: string,
  index: number,
): keyof SourceFormValues | undefined => {
  const prefix = `sources[${index}].`;
  if (!path.startsWith(prefix)) return undefined;
  const rest = path.slice(prefix.length);
  return FIELDS.find(([pattern]) => pattern.test(rest))?.[1];
};

/** 保存の 400・422 の `errors[]` のうち、編集・追加した行のものを項目へ、全てをまとめへ振り分ける */
export const toFieldErrors = (
  errors: Violation[],
  index: number,
): { fields: FieldError[]; summary: Violation[] } => {
  const fields: FieldError[] = [];
  for (const error of errors) {
    const name = fieldOf(error.path, index);
    if (name) fields.push({ name, message: error.reason });
  }
  return { fields, summary: errors };
};

const SAVE_FAILED = "端末の設定を保存できませんでした。";

/** 検証の違反の、違反したキーと理由（無ければ応答の説明） */
const violationsOf = ({ problem }: ClientValueError): string => {
  const violations = (problem?.errors ?? []).map((item) => `${item.path}: ${item.reason}`);
  return violations.length > 0 ? violations.join("、") : (problem?.detail ?? "");
};

/** 端末の設定の保存の例外から、保存されなかった場合と、保存されたかが分からない場合の文を作る */
export const saveFailureMessage = (error: unknown): string => {
  const outcomeUnknown =
    error instanceof AppError && error.problem?.outcomeUnknown === true;
  // 応答を受け取れなかったか、保存の要求の送信後に失敗した: 保存された可能性がある
  if (error instanceof NoResponseError || outcomeUnknown) {
    // 保存の後の再取得が読み込み中: 再保存ではなく、待ってからの確認を案内する
    const loading = toProjectIndexUnreachable(error)?.kind === "loading";
    const reason = loading
      ? "project-index が配信元を読み込み中です。しばらく待ってから、"
      : reasonOf(error);
    return `端末の設定が保存されたかを確認できませんでした。${reason}再読み込みして確認してください。`;
  }
  // project-index の失敗: 利用者が対処できる理由を続ける
  if (error instanceof AppError && (error.status === 502 || error.status === 503)) {
    return `${SAVE_FAILED}${error.problem?.detail ?? ""}`;
  }
  if (error instanceof ClientValueError) return `${SAVE_FAILED}${violationsOf(error)}`;
  return SAVE_FAILED;
};
