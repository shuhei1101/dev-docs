import { Alert, Button, Container, Stack, Text } from "@mantine/core";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { CircleAlert } from "lucide-react";
import { fn } from "storybook/test";

import { ProjectIndexUnreachableAlert } from "@/shared/components/project-index-unreachable";
import classes from "@/shared/components/project-index-unreachable.module.css";

const LOADING_REASON =
  "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）";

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

/** project-index が配信元を読み込み中（案 A） */
export const SourceLoading: Story = {
  args: { kind: "loading", reason: LOADING_REASON },
};

/** project-index が配信元を読み込み中（案 B。文言の決定後に削除する） */
export const SourceLoadingOptionB: Story = {
  args: { kind: "loading", reason: LOADING_REASON },
  render: ({ address, reason, onReload }) => (
    <Alert
      color="red"
      icon={<CircleAlert aria-hidden="true" />}
      title="配信元の読み込みが終わっていません"
    >
      <Stack gap="sm" align="flex-start">
        <Text size="sm">
          project-index は読み込みを続けています。しばらく待ってから、再読み込みしてください。
        </Text>
        <dl className={classes["fields"]}>
          <dt className={classes["term"]}>接続先</dt>
          <dd className={[classes["value"], classes["address"]].join(" ")}>{address}</dd>
          <dt className={classes["term"]}>理由</dt>
          <dd className={classes["value"]}>{reason}</dd>
        </dl>
        <Button onClick={onReload}>再読み込み</Button>
      </Stack>
    </Alert>
  ),
};

/** 読み込み中の配信元が多く、理由が長い */
export const SourceLoadingLongReason: Story = {
  args: {
    kind: "loading",
    reason: `配信元 ${Array.from({ length: 20 }, (_, index) => `mindstella-workspace-with-a-long-name-${String(index + 1).padStart(2, "0")}`).join(", ")} を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）`,
  },
};
