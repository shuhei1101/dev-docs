import { Skeleton, Stack } from "@mantine/core";

/** 文書の取得を待つ間の読み込み中の表示（ルートの `pendingComponent`） */
export const DocSkeleton = () => (
  <Stack aria-busy="true" aria-label="文書を読み込んでいます" gap="md" p="lg">
    <Skeleton height={32} width="33%" />
    <Skeleton height={16} width="50%" />
    <Skeleton height={256} />
  </Stack>
);
