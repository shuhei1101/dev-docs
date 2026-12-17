import { Skeleton, Stack } from "@mantine/core";

/** 端末の設定の取得を待つ間に出す、表の行の形状のスケルトン */
export const SourceSkeleton = () => (
  <Stack aria-busy="true" aria-label="配信元を読み込んでいます" gap="xs">
    <Skeleton height={36} />
    <Skeleton height={36} />
    <Skeleton height={36} />
  </Stack>
);
