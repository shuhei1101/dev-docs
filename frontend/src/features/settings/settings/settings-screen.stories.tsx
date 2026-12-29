import type { Meta, StoryObj } from "@storybook/react-vite";
import { HttpResponse, http } from "msw";
import { expect, userEvent, within } from "storybook/test";

import { SettingsScreen } from "@/features/settings/settings/settings-screen";

const SETTINGS = "*/_api/settings/sources";

const sources = [
  {
    id: "sample",
    config: ["/home/u/repo/sample/project-index.yaml"],
    enabled: true,
    scope: { read: ["/home/u/repo/sample/**"], write: null },
    status: "serving",
  },
  {
    id: "broken",
    config: ["/home/u/repo/broken/project-index.yaml"],
    enabled: true,
    scope: { read: ["/home/u/repo/broken/**"], write: null },
    status: "not_served",
    errors: [{ path: "documents[0].paths", reason: "必須のキーが無い" }],
  },
  {
    id: "legacy",
    config: ["/home/u/repo/legacy/project-index.yaml"],
    enabled: true,
    scope: { read: ["/home/u/repo/legacy/**"], write: null },
    status: "serving",
    configVersion: { config: "2", server: "3" },
  },
];

const sourcesWithOutsideReadDisabled = [
  { ...sources[0] },
  {
    id: "private-notes",
    config: ["/home/u/repo/private-notes/project-index.yaml"],
    enabled: true,
    scope: { read: ["/home/u/repo/private-notes/**"], write: null },
    status: "serving",
    outsideRead: false,
  },
];

const listed = (rows: typeof sourcesWithOutsideReadDisabled) =>
  http.get(SETTINGS, () =>
    HttpResponse.json({
      settingsPath: "/home/u/.config/project-index/settings.yaml",
      sources: rows,
    }),
  );

const conflict = () =>
  HttpResponse.json(
    {
      type: "about:blank",
      title: "Conflict",
      status: 409,
      detail: "端末の設定は他の書き換えで変わっています",
      nextSteps: [],
      current: "b2c3d4",
    },
    { status: 409, headers: { "Content-Type": "application/problem+json" } },
  );

/** project-index が配信元を読み込み中の 503（`fields` は本文に追加する値） */
const sourceLoadingOf = (fields: Record<string, unknown>) => () =>
  HttpResponse.json(
    {
      type: "about:blank",
      title: "ProjectIndexUnreachableError",
      status: 503,
      detail:
        "project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。",
      nextSteps: [],
      projectIndex: {
        address: "http://127.0.0.1:8786",
        reason: "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）",
        kind: "loading",
      },
      ...fields,
    },
    { status: 503, headers: { "Content-Type": "application/problem+json" } },
  );

const sourceLoading = sourceLoadingOf({});

/** 配信元 sample の編集を保存し、ダイアログに失敗の文 `message` が出ることを確認する */
const saveAndFind = (message: string) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByRole("button", { name: "sample を編集" }));
  const body = within(canvasElement.ownerDocument.body);
  await userEvent.click(await body.findByRole("button", { name: "保存" }));
  await expect(await body.findByText(message)).toBeInTheDocument();
};

/** 配信元 private-notes を削除し、ダイアログに失敗の文 `message` が出ることを確認する */
const deleteAndFind = (message: RegExp) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByRole("button", { name: "private-notes を削除" }));
  const body = within(canvasElement.ownerDocument.body);
  await userEvent.click(await body.findByRole("button", { name: "削除" }));
  await expect(await body.findByText(message)).toBeInTheDocument();
};

const meta = {
  title: "Settings/SettingsScreen",
  component: SettingsScreen,
} satisfies Meta<typeof SettingsScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SourceNotServed: Story = {
  parameters: {
    msw: [
      http.get(SETTINGS, () =>
        HttpResponse.json({
          settingsPath: "/home/u/.config/project-index/settings.yaml",
          sources,
        }),
      ),
    ],
  },
};

export const ProjectIndexUnreachable: Story = {
  parameters: {
    msw: [
      http.get(SETTINGS, () =>
        HttpResponse.json(
          {
            type: "about:blank",
            title: "Service Unavailable",
            status: 503,
            detail: "project-index に接続できませんでした",
            nextSteps: [],
            projectIndex: {
              address: "http://127.0.0.1:8786",
              reason: "接続を拒否されました（Connection refused）",
            },
          },
          {
            status: 503,
            headers: { "Content-Type": "application/problem+json" },
          },
        ),
      ),
    ],
  },
};

/** project-index が配信元を読み込み中で、一覧を取得できない */
export const SourceLoading: Story = {
  parameters: { msw: [http.get(SETTINGS, sourceLoading)] },
};

/** project-index が配信元を読み込み中で、保存できない */
export const SaveSourceLoading: Story = {
  parameters: {
    msw: [listed(sourcesWithOutsideReadDisabled), http.put(SETTINGS, sourceLoading)],
  },
  play: saveAndFind(
    "端末の設定を保存できませんでした。project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。",
  ),
};

/** 保存に成功した後の取得し直しが、配信元の読み込み中で失敗した */
export const SaveRefetchSourceLoading: Story = {
  parameters: {
    msw: [
      listed(sourcesWithOutsideReadDisabled),
      http.put(SETTINGS, sourceLoadingOf({ outcomeUnknown: true })),
    ],
  },
  play: saveAndFind(
    "端末の設定が保存されたかを確認できませんでした。project-index が配信元を読み込み中です。しばらく待ってから、再読み込みして確認してください。",
  ),
};

/** サーバーが配信元の一覧の取得に失敗した（配信元を追加できない） */
export const SourcesFetchFailed: Story = {
  parameters: {
    msw: [
      http.get(SETTINGS, () =>
        HttpResponse.json(
          {
            type: "about:blank",
            title: "InternalError",
            status: 500,
            detail: "端末の設定の取得に失敗しました",
            nextSteps: [],
          },
          {
            status: 500,
            headers: { "Content-Type": "application/problem+json" },
          },
        ),
      ),
    ],
  },
};

export const OutsideReadDisabled: Story = {
  parameters: { msw: [listed(sourcesWithOutsideReadDisabled)] },
};

export const EditOutsideRead: Story = {
  parameters: { msw: [listed(sourcesWithOutsideReadDisabled)] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "private-notes を編集" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      await body.findByRole("switch", {
        name: "範囲の外から参照できるようにする",
      }),
    ).not.toBeChecked();
  },
};

export const SaveConflict: Story = {
  parameters: {
    msw: [listed(sourcesWithOutsideReadDisabled), http.put(SETTINGS, conflict)],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "sample を編集" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("button", { name: "保存" }));
    await expect(
      await body.findByText("他の変更があったため保存できませんでした"),
    ).toBeInTheDocument();
  },
};

export const DeleteConflict: Story = {
  parameters: {
    msw: [listed(sourcesWithOutsideReadDisabled), http.put(SETTINGS, conflict)],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "private-notes を削除" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("button", { name: "削除" }));
    await expect(
      await body.findByText(/他の変更があったため削除できませんでした/),
    ).toBeInTheDocument();
  },
};

/** project-index が配信元を読み込み中で、削除できない */
export const DeleteSourceLoading: Story = {
  parameters: {
    msw: [listed(sourcesWithOutsideReadDisabled), http.put(SETTINGS, sourceLoading)],
  },
  play: deleteAndFind(/^端末の設定を保存できませんでした。/),
};

/** 検証の違反で、削除できない。違反したキーと理由を出す */
export const DeleteRejected: Story = {
  parameters: {
    msw: [
      listed(sourcesWithOutsideReadDisabled),
      http.put(SETTINGS, () =>
        HttpResponse.json(
          {
            type: "about:blank",
            title: "InvalidSettingsError",
            status: 422,
            detail: "端末の設定が正しくありません",
            nextSteps: [],
            errors: [{ path: "sources[0].scope.read[0]", reason: "空の文字列は使用できません" }],
          },
          { status: 422, headers: { "Content-Type": "application/problem+json" } },
        ),
      ),
    ],
  },
  play: deleteAndFind(/sources\[0\]\.scope\.read\[0\]: 空の文字列は使用できません/),
};

// 保存の 409 の後の取得し直しでは、private-notes が他のプロセスに削除された一覧を返す
const removedAfterConflict = () => {
  let rejected = false;
  return [
    http.get(SETTINGS, () =>
      HttpResponse.json({
        settingsPath: "/home/u/.config/project-index/settings.yaml",
        sources: rejected
          ? sourcesWithOutsideReadDisabled.slice(0, 1)
          : sourcesWithOutsideReadDisabled,
      }),
    ),
    http.put(SETTINGS, () => {
      rejected = true;
      return conflict();
    }),
  ];
};

export const SaveAfterSourceRemoved: Story = {
  parameters: { msw: removedAfterConflict() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "private-notes を編集" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("button", { name: "保存" }));
    await expect(
      await body.findByText("配信元が削除されたため保存できませんでした"),
    ).toBeInTheDocument();
  },
};

const sourcesWithStorage = [
  { ...sources[0] },
  {
    id: "local",
    config: ["/home/u/repo/local/project-index.local.yaml"],
    enabled: true,
    scope: { read: ["/home/u/repo/local/**"], write: null },
    status: "serving",
    storage: { type: "disk" },
  },
];

const storageListed = () =>
  http.get(SETTINGS, () =>
    HttpResponse.json({
      settingsPath: "/home/u/.config/project-index/settings.yaml",
      sources: sourcesWithStorage,
    }),
  );

export const AddWithStorage: Story = {
  parameters: { msw: [storageListed()] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "配信元を追加" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await body.findByRole("combobox", { name: /読み書きの方法/ }),
    );
    await expect(
      await body.findByRole("option", { name: "自動" }),
    ).toBeInTheDocument();
  },
};

export const EditDiskStorage: Story = {
  parameters: { msw: [storageListed()] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "local を編集" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    const storage = await body.findByRole("combobox", {
      name: /読み書きの方法/,
    });
    await expect(storage).toHaveTextContent("ディスク");
    await userEvent.click(storage);
    await expect(
      body.queryByRole("option", { name: "自動" }),
    ).not.toBeInTheDocument();
  },
};

/** 画面設計の最大の長さ（状態の 7 文字）の 3 倍の 21 文字 */
const LONG_TEXT_LENGTH = 21;

/** 長さが `length` の値を持つ配信元（ID・設定ファイルのパス・状態の補足は切れ目の無い文字） */
const longSource = (length: number) =>
  ({
    id: `long-${"a".repeat(length - 5)}`,
    config: [`/home/u/repo/${"d".repeat(length)}/project-index.yaml`],
    enabled: true,
    scope: { read: ["/home/u/repo/**"], write: null },
    status: "not_served",
    errors: [{ path: `documents[0].${"p".repeat(length)}`, reason: "必須のキーが無い".repeat(Math.ceil(length / 8)) }],
    configVersion: { config: "2", server: "3" },
  }) as unknown as (typeof sourcesWithOutsideReadDisabled)[number];

/** `count` 件の配信元 */
const manySources = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    ...sources[0],
    id: `source-${index + 1}`,
    config: [`/home/u/repo/source-${index + 1}/project-index.yaml`],
  })) as typeof sourcesWithOutsideReadDisabled;

/** 配信元の一覧は件数の上限が無いため、多い場面は行 500 件 */
const MANY_COUNT = 500;

/** 長さの上限が無い値（配信元の ID・設定ファイル・状態の補足）に、最大の長さの 3 倍の値を入れる */
export const LongText: Story = {
  parameters: { msw: [listed([longSource(LONG_TEXT_LENGTH), ...manySources(2)])] },
};

/** 配信元が 500 件 */
export const Many: Story = {
  parameters: { msw: [listed(manySources(MANY_COUNT))] },
};

/** 長い値と件数を多いの場面より多くする（値は 2 倍の長さ、配信元は 600 件） */
export const OverLimit: Story = {
  parameters: { msw: [listed([longSource(LONG_TEXT_LENGTH * 2), ...manySources(MANY_COUNT + 100)])] },
};

/** 配信元が 1 件も無い */
export const Empty: Story = {
  parameters: { msw: [listed([])] },
};
