import { Button, Text } from "@mantine/core";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { SidePanel } from "@/shared/components/side-panel/side-panel";

const lines = (count: number) =>
  Array.from({ length: count }, (_, index) => <Text key={index}>{`${index + 1} 行目の本文`}</Text>);

const meta = {
  title: "Shared/SidePanel",
  component: SidePanel,
  args: {
    opened: true,
    onClose: fn(),
    title: "コメント",
    size: "sm",
    narrowHeight: "tall",
    children: lines(3),
  },
} satisfies Meta<typeof SidePanel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 広い幅（右に出し、トップバーの下から画面の下まで） */
export const Default: Story = {};

/** 見出しの下の説明と、ボタンの行を持つ */
export const WithFooter: Story = {
  args: {
    title: "レビュー中",
    description: "sample の develop へ、3 件の変更をまとめてコミットします。",
    narrowHeight: "short",
    footer: (
      <>
        <Button>差分確認</Button>
        <Button variant="filled">コミット</Button>
      </>
    ),
  },
};

/** 本文がパネルの高さを超える（見出しを残して本文をスクロールする） */
export const LongBody: Story = { args: { children: lines(80) } };

/** 狭い幅で下から画面の 75% まで出す */
export const NarrowTall: Story = {
  args: { children: lines(80) },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** 狭い幅で下から画面の 25% まで出し、ボタンの行をパネルの下に残す */
export const NarrowShort: Story = {
  args: { ...WithFooter.args },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
