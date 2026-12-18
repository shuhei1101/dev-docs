import type { Meta, StoryObj } from "@storybook/react-vite";
import { HttpResponse, http } from "msw";

import { NotFoundScreen } from "@/features/docs/not-found/not-found-screen";

const SETTINGS = "*/_api/settings/sources";

/** 画面設計に最大の長さを持つ要素が無いため、長さの上限が無い値は 300 文字にする */
const LONG_TEXT_LENGTH = 300;

const serving = (count: number) =>
  http.get(SETTINGS, () =>
    HttpResponse.json({
      settingsPath: "/home/u/.config/project-index/settings.yaml",
      sources: Array.from({ length: count }, (_, index) => ({
        id: `source-${index + 1}`,
        config: [`/home/u/repo/source-${index + 1}/project-index.yaml`],
        enabled: true,
        scope: { read: [`/home/u/repo/source-${index + 1}/**`], write: null },
        status: "serving",
      })),
    }),
  );

const meta = {
  title: "Docs/NotFoundScreen",
  component: NotFoundScreen,
  parameters: {
    msw: [
      http.get(SETTINGS, () =>
        HttpResponse.json({
          settingsPath: "/home/u/.config/project-index/settings.yaml",
          sources: [
            {
              id: "sample",
              config: ["/home/u/repo/sample/project-index.yaml"],
              enabled: true,
              scope: { read: ["/home/u/repo/sample/**"], write: null },
              status: "serving",
            },
          ],
        }),
      ),
    ],
  },
} satisfies Meta<typeof NotFoundScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SourceNotServed: Story = {
  args: {
    data: {
      missing: "not_served",
      value: "broken",
      errors: [{ path: "documents[0].paths", reason: "必須のキーが無い" }],
    },
  },
};

/** 長さの上限が無い値（見出しの配信元の ID・除外した理由）に 300 文字の値を入れる */
export const LongText: Story = {
  parameters: { msw: [serving(3)] },
  args: {
    data: {
      missing: "not_served",
      value: `broken-${"x".repeat(LONG_TEXT_LENGTH - 7)}`,
      errors: [{ path: `documents[0].${"p".repeat(LONG_TEXT_LENGTH)}`, reason: "必須のキーが無い".repeat(LONG_TEXT_LENGTH / 8) }],
    },
  },
};

/** 配信中の配信元が画面設計の上限の 3 件 */
export const Many: Story = {
  args: { ...SourceNotServed.args },
  parameters: { msw: [serving(3)] },
};

/** 配信中の配信元が上限を超える 12 件（折り返して並べる）。長さの上限が無い値は 2 倍の 600 文字 */
export const OverLimit: Story = {
  args: {
    data: {
      missing: "not_served",
      value: `broken-${"x".repeat(LONG_TEXT_LENGTH * 2 - 7)}`,
      errors: [
        { path: `documents[0].${"p".repeat(LONG_TEXT_LENGTH * 2)}`, reason: "必須のキーが無い".repeat(LONG_TEXT_LENGTH / 4) },
      ],
    },
  },
  parameters: { msw: [serving(12)] },
};

/** 配信中の配信元が 0 件（代わりに開ける配信元を出さない） */
export const Empty: Story = {
  args: { ...SourceNotServed.args },
  parameters: { msw: [serving(0)] },
};
