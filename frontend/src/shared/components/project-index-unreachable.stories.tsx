import { Container } from "@mantine/core";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { ProjectIndexUnreachableAlert } from "@/shared/components/project-index-unreachable";

const meta = {
  title: "Shared/ProjectIndexUnreachableAlert",
  component: ProjectIndexUnreachableAlert,
  args: { address: "http://127.0.0.1:8786", onReload: fn() },
  decorators: [
    (Story) => (
      <Container size="sm" py="xl">
        <Story />
      </Container>
    ),
  ],
} satisfies Meta<typeof ProjectIndexUnreachableAlert>;

export default meta;
type Story = StoryObj<typeof meta>;

/** project-index が接続を断った */
export const Unreachable: Story = {
  args: {
    kind: "unreachable",
    reason: "接続を拒否されました（Connection refused）",
  },
};

/** 応答の前か途中で接続が切れ、例外の文が空だった */
export const Disconnected: Story = {
  args: {
    kind: "unreachable",
    reason: "通信に失敗しました（ReadError）",
  },
};

/** 文書の取得の制限時間の中で、project-index から応答が無かった */
export const TimedOut: Story = {
  args: {
    kind: "timeout",
    reason: "待つ上限の 60 秒を超えました。上限は、端末の設定の timeouts.document.fetch_sec で変更できます。",
  },
};

/** project-index が要求の処理に失敗した（project-index の 500） */
export const Failed: Story = {
  args: {
    kind: "failed",
    reason:
      "要求の処理に失敗した（GET・/sources/project-index/config・git archive --format=tar 006a49034a210dfb1eb2f8b998abad760c002f5b: 20 秒を超えたため止めました）",
  },
};
