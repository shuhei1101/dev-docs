import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { Topbar } from "@/shared/components/topbar/topbar";

const refs = {
  git: true,
  defaultRef: "develop",
  branches: [
    { name: "develop", commit: "8b1d4e0" },
    { name: "feat/frontend/react-spa", commit: "7c0aa11" },
  ],
  tags: [{ name: "v0.1.0", commit: "3f2a9c1" }],
  commits: [
    {
      commit: "8b1d4e0",
      date: "2026-10-26T11:30:00+09:00",
      subject: "docs: 文書を追加",
    },
    {
      commit: "7c0aa11",
      date: "2026-10-25T11:30:00+09:00",
      subject: "docs: 規約を修正",
    },
  ],
};

const sources = [
  { id: "sample", writable: true },
  { id: "knowledge", writable: false },
  { id: "notes", writable: true },
];

const meta = {
  title: "Layout/Topbar",
  component: Topbar,
  // 件数を URL の `args` で指定できるようにする
  argTypes: {
    commentCount: { control: "number", type: "number" },
    pendingEditCount: { control: "number", type: "number" },
  },
  args: {
    screen: "doc-view",
    colorScheme: "auto",
    onSourceSelect: fn(),
    onRefSelect: fn(),
    onCompareStart: fn(),
    onSearchOpen: fn(),
    onCommentPanelToggle: fn(),
    onPendingPanelToggle: fn(),
    onSidebarOpen: fn(),
    onColorSchemeToggle: fn(),
  },
} satisfies Meta<typeof Topbar>;

export default meta;
type Story = StoryObj<typeof meta>;

const docView = {
  screen: "doc-view",
  sources,
  currentSource: "sample",
  refs,
  currentRef: "develop",
} as const;

export const DocView: Story = { args: { ...docView, commentCount: 2 } };

export const DocViewNarrow: Story = {
  args: { ...docView, commentCount: 2 },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const DocViewNoComments: Story = {
  args: { ...docView, commentCount: 0 },
};

export const NonGitSource: Story = {
  args: {
    ...docView,
    currentSource: "notes",
    refs: { ...refs, git: false, branches: [], tags: [], commits: [] },
  },
};

export const Settings: Story = { args: { screen: "settings" } };

export const NotFound: Story = {
  args: { screen: "not-found", sources, currentSource: "sample", refs },
};

export const NotFoundNarrow: Story = {
  args: { screen: "not-found", sources, currentSource: "sample", refs },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const NotFoundWithoutSource: Story = {
  args: { screen: "not-found", sources },
};

/** 明暗が OS に従う（ボタンは押すとライトにする） */
export const AutoScheme: Story = { args: { ...docView, colorScheme: "auto" } };

/** 明暗がライト（ボタンは押すとダークにする） */
export const LightScheme: Story = { args: { ...docView, colorScheme: "light" } };

/** 明暗がダーク（ボタンは押すと OS に従う）。ツールバーの明暗もダークにして描く */
export const DarkScheme: Story = { args: { ...docView, colorScheme: "dark" }, globals: { theme: "dark" } };

export const DocViewWithPendingEdits: Story = {
  args: { ...docView, commentCount: 2, pendingEditCount: 3 },
};

export const DocViewWithPendingEditsNarrow: Story = {
  args: { ...docView, commentCount: 2, pendingEditCount: 3 },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** 狭い場所で、並べると収まらない操作をまとめたメニューを開く */
const openOverflowMenu: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(await within(canvasElement).findByRole("button", { name: /^その他の操作/ }));
  await expect(await within(canvasElement.ownerDocument.body).findByRole("menu")).toBeInTheDocument();
};

/** 幅 320px の文書の画面で、まとめたメニューを開いたとき */
export const OverflowMenu: Story = {
  args: { ...docView, commentCount: 2, pendingEditCount: 3 },
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: openOverflowMenu,
};

/** コメントと編集中の変更が 0 件で、まとめたメニューを開いたとき（ボタンに点を出さない） */
export const OverflowMenuEmpty: Story = {
  args: { ...docView, commentCount: 0, pendingEditCount: 0 },
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: openOverflowMenu,
};

const metadata = {
  screen: "metadata",
  sources,
  currentSource: "sample",
  pendingEditCount: 3,
} as const;

export const Metadata: Story = { args: metadata };

export const MetadataNarrow: Story = {
  args: metadata,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

const longItems = {
  screen: "doc-view" as const,
  sources: [
    { id: "mindstella-nandemo-kaiwa-74ba1a", writable: true },
    { id: "aituber-material-templates", writable: false },
    { id: "sample", writable: true },
  ],
  currentSource: "mindstella-nandemo-kaiwa-74ba1a",
  refs: {
    git: true,
    defaultRef: "develop",
    branches: [
      {
        name: "feat/screen/metadata-only-kinds-and-excluded-docs",
        commit: "5b3f8e2",
      },
    ],
    tags: [{ name: "v1.12.0", commit: "5b3f8e2" }],
    commits: [
      {
        commit: "5b3f8e2",
        date: "2026-11-25T01:16:00+09:00",
        subject: "docs: PR ドキュメント #331 の要件と計画書を記入",
      },
    ],
  },
  currentRef: "feat/screen/metadata-only-kinds-and-excluded-docs",
};

export const LongItems: Story = { args: longItems };

export const LongItemsNarrow: Story = {
  args: longItems,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** コメントと編集中の変更の件数が 3 桁で、長い配信元の ID とリビジョンを持つとき */
export const OverflowMenuMany: Story = {
  args: { ...longItems, commentCount: 500, pendingEditCount: 500 },
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: openOverflowMenu,
};
