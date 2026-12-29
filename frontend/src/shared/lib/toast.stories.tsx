import { Button, Group } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";

import { toast } from "@/shared/lib/toast";

const COLUMNS_FAILED = "列の表示を保存できませんでした。";
const COPY_FAILED = "クリップボードにコピーできませんでした。";
const UNREACHABLE =
  "project-index（http://127.0.0.1:8786）に接続できませんでした。接続を拒否されました（Connection refused）";

const Triggers = () => (
  <Group p="md">
    <Button onClick={() => { toast.success("端末の設定を保存し、配信元を再読み込みしました。"); }}>成功</Button>
    <Button onClick={() => { toast.info("コメントを削除しました。", { action: { label: "元に戻す", onClick: () => {} } }); }}>
      案内
    </Button>
    <Button onClick={() => { toast.error(COLUMNS_FAILED); }}>エラー</Button>
  </Group>
);

/** 通知を順に出す */
const showErrors = (messages: string[]) => () => {
  for (const message of messages) toast.error(message);
};

const numbered = (count: number) =>
  Array.from({ length: count }, (_, index) => `配信元 sample-${String(index + 1)} の一覧を取得できませんでした。`);

const meta = {
  title: "Shared/Toast",
  component: Triggers,
  beforeEach: () => { notifications.clean(); },
} satisfies Meta<typeof Triggers>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 3 種類の通知。成功と案内は 4 秒で閉じ、エラーは閉じるまで残る */
export const Kinds: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const name of ["成功", "案内", "エラー"]) await userEvent.click(await canvas.findByRole("button", { name }));
  },
};

/** 同じ失敗を 3 回繰り返す。同じ文のエラーは 1 件にまとまる */
export const RepeatedError: Story = {
  play: async ({ canvasElement }) => {
    const button = await within(canvasElement).findByRole("button", { name: "エラー" });
    for (let count = 0; count < 3; count += 1) await userEvent.click(button);
  },
};

/** 文の異なるエラーは並ぶ */
export const DifferentErrors: Story = { play: showErrors([COLUMNS_FAILED, COPY_FAILED, UNREACHABLE]) };

/** 長い理由と、切れ目の無いパス・URL */
export const LongText: Story = {
  play: showErrors([
    `project-index（http://127.0.0.1:8786）が要求を処理できませんでした。配信元の設定 /home/user/repo/${"nested-folder/".repeat(10)}project-index.yaml を読み込めませんでした。https://example.com/${"path-without-break".repeat(8)} を参照し、設定の内容を修正してください。`,
  ]),
};

/** 同時に表示する件数の上限のエラー */
export const Many: Story = { play: showErrors(numbered(5)) };

/** 上限の件数のエラーが残っていても、案内（取り消しの操作つき）を出す */
export const InfoOverErrors: Story = {
  play: async ({ canvasElement }) => {
    showErrors(numbered(5))();
    await userEvent.click(await within(canvasElement).findByRole("button", { name: "案内" }));
  },
};

/** 上限を超えるエラー。超えた分は、表示中の通知を閉じると出る */
export const OverLimit: Story = { play: showErrors(numbered(7)) };
