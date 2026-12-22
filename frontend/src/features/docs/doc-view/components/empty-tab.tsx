import { Stack, Text, Title } from "@mantine/core";

import type { NavTab } from "@/shared/api/generated/model";

type Props = {
  tab: NavTab;
  index: number;
  ref: string | null;
};

/** 選んだタブに文書が無いことの表示 */
export const EmptyTab = ({ tab, index, ref }: Props) => (
  <Stack gap="xs" py="xl">
    <Title order={2} size="h4">
      {tab.title}の文書はありません
    </Title>
    <Text size="sm" c="dimmed">
      {`このタブの nav.tabs[${index}].paths に当たる文書が${ref === null ? "" : `、リビジョン ${ref}`} にありません。`}
    </Text>
  </Stack>
);
