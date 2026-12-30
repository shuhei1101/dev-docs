import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { MetadataScreen } from "@/features/metadata/metadata/metadata-screen";

// ファイル名の `[_]` は、先頭の `_` を、パスの無いレイアウトではなく文字として扱わせるエスケープ。
// 静的なセグメントのため、文書の画面の `$source/$` より先に一致する

/** メタデータの画面の URL のクエリ。`tab` は種類、`q` は絞り込みの文字、`panel` が `edits` でレビュー中のパネルを開く */
const MetadataSearchSchema = z.object({
  tab: z.string().min(1).optional().catch(undefined),
  q: z.string().optional().catch(undefined),
  panel: z.literal("edits").optional().catch(undefined),
});

const MetadataRoute = () => {
  const { source } = Route.useParams();
  return <MetadataScreen source={source} />;
};

export const Route = createFileRoute("/$source/_metadata")({
  validateSearch: MetadataSearchSchema,
  component: MetadataRoute,
});
