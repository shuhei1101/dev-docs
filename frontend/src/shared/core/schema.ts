import { z } from "zod";

// API の型と zod は orval の生成物を使用し、ここには生成されないもののみを配置する

/** problem+json の本文（他のキーは passthrough） */
export const ProblemSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number(),
    detail: z.string(),
    nextSteps: z.array(z.string()).default([]),
    errors: z
      .array(
        z
          .object({
            path: z.string().default(""),
            reason: z.string(),
            // 直コミットの変更ごとの理由が持つ、変更の識別子と今のバージョン
            key: z.string().nullish(),
            current: z.string().nullish(),
          })
          .passthrough(),
      )
      .optional(),
    // 書き込みの結果が分からない失敗か（端末の設定の保存）
    outcomeUnknown: z.boolean().optional(),
  })
  .passthrough();

/** 画面の API の 503 の problem+json の最上位。project-index に接続できなかったアドレスと理由 */
export const ProjectIndexUnreachableSchema = z.object({
  projectIndex: z.object({
    address: z.string(),
    reason: z.string(),
    kind: z.enum(["unreachable", "timeout", "loading", "failed"]).default("unreachable"),
  }),
});

/** 文書の取得の 404 の problem+json の最上位 */
export const MissingSchema = z.object({
  missing: z.enum(["source", "not_served", "ref", "doc"]),
  value: z.string(),
  errors: z
    .array(z.object({ path: z.string(), reason: z.string() }))
    .optional(),
});
