import { Container } from "@mantine/core";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import {
  MdmarkLoadFailedAlert,
  MdmarkLoadFailedNotice,
} from "@/shared/components/mdmark-load-failed";

const meta = {
  title: "Shared/MdmarkLoadFailed",
  component: MdmarkLoadFailedAlert,
  args: {
    title: "表を表示できませんでした",
    error: new Error(
      "mdmark のファイルを読み込めませんでした: https://cdn.jsdelivr.net/npm/@shuhei_nishikawa/mdmark@1.2.3/dist/index.css",
    ),
    onReload: fn(),
  },
  decorators: [
    (Story) => (
      <Container size="sm" py="xl">
        <Story />
      </Container>
    ),
  ],
} satisfies Meta<typeof MdmarkLoadFailedAlert>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 原因と再読み込みを持つ警告 */
export const Failed: Story = {};

/** 空白の無い長い URL を持つ原因 */
export const LongText: Story = {
  args: {
    error: new Error(
      `mdmark のファイルを読み込めませんでした: https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@${"0123456789abcdef".repeat(12)}/dist/index.js`,
    ),
  },
};

/** 見出しと説明だけの案内 */
export const Notice: Story = {
  render: () => <MdmarkLoadFailedNotice title="コメントの一覧を表示できませんでした" announce={false} />,
};
