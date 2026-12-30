import { createFileRoute } from "@tanstack/react-router";

import { SettingsScreen } from "@/features/settings/settings/settings-screen";

// ファイル名の `[_]` は、先頭の `_` を、パスの無いレイアウトではなく文字として扱わせるエスケープ
export const Route = createFileRoute("/_settings")({
  component: SettingsScreen,
});
