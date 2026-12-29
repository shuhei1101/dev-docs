import { Container } from "@mantine/core";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { FetchFailedAlert } from "@/shared/components/fetch-failed-alert";
import { NoResponseError } from "@/shared/core/app-error";

const TIMED_OUT =
  "サーバーの応答を待つ上限の 150 秒を超えました。上限は、端末の設定の timeouts.screen.api_sec で変更できます。";

const meta = {
  title: "Shared/FetchFailedAlert",
  component: FetchFailedAlert,
  args: { title: "配信元の一覧を取得できませんでした", error: new NoResponseError(TIMED_OUT) },
  decorators: [
    (Story) => (
      <Container size="sm" py="xl">
        <Story />
      </Container>
    ),
  ],
} satisfies Meta<typeof FetchFailedAlert>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 再読み込みを持つ警告 */
export const WithReload: Story = { args: { onReload: fn() } };

/** 再読み込みを持たない警告 */
export const WithoutReload: Story = { args: { title: "プレビューを表示できませんでした" } };

/** 空白の無い長い値を含む理由 */
export const LongText: Story = {
  args: {
    onReload: fn(),
    error: new NoResponseError(`要求の処理に失敗しました（/sources/${"0123456789abcdef".repeat(12)}/config）`),
  },
};
