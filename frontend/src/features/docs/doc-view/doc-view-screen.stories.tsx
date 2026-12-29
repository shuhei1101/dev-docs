import { notifications } from "@mantine/notifications";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { HttpResponse, http } from "msw";
import { expect, userEvent, within } from "storybook/test";

import { DocViewScreen } from "@/features/docs/doc-view/doc-view-screen";
import { type DocComment, useCommentStore } from "@/features/docs/shared/comments/comment-store";
import type { DocumentEdit as DocEdit } from "@/shared/api/generated/model";
import { toast } from "@/shared/lib/toast";
import { type PendingEdit, usePendingEditsStore } from "@/shared/stores/pending-edits-store";
import { SIDEBAR_WIDTH, usePreferencesStore } from "@/shared/stores/preferences";

const DOCUMENT = "*/_api/sources/:source/docs/*";
const REFS = "*/_api/sources/:source/refs";
const SETTINGS = "*/_api/settings/sources";
const COMMITS = "*/_api/sources/:source/commits";

const page = (title: string, path: string) => ({
  kind: "page" as const,
  title,
  path,
  items: [],
  change: null,
});

/** 設計書のタブの「画面」の group */
const screenGroup = {
  kind: "group" as const,
  title: "画面",
  path: null,
  items: [
    page("文書の画面", "docs/a"),
    page("設定画面", "docs/b"),
    page("見つからない画面", "docs/c"),
  ],
  change: null,
};

const designTab = { title: "設計書", active: true, items: [screenGroup] };

const ruleTab = { title: "規約", active: false, items: [] };

const tabs = [designTab, ruleTab];

const columns = Array.from({ length: 9 }, (_, i) => `列 ${i + 1}`);

const markdown = [
  "# 文書の画面",
  "",
  "## 概要",
  "",
  "1 文書の本文を、種類のタブ・サイドバー・パンくず・目次と一緒に参照する画面。画面が広いときは、本文と表がサイドバーを除いた画面の幅まで広がり、ブラウザの拡大率を下げるほど一度に表示できる量が増える。",
  "",
  "## 要素",
  "",
  `| 要素 | ${columns.join(" | ")} |`,
  `| --- | ${columns.map(() => "---").join(" | ")} |`,
  ...["トップバー", "種類のタブ", "文書の一覧", "パンくず", "本文"].map(
    (name) =>
      `| ${name} | ${columns.map((column) => `${name}の${column}の値`).join(" | ")} |`,
  ),
  "",
  "## 振る舞い",
  "",
  "- 画面幅 48rem 未満では、文書の一覧をドロワーにする",
  "- トップバー・種類のタブ・サイドバー・目次は、スクロールしても画面に残す",
  "",
].join("\n");

const documentResponse = (overrides: Record<string, unknown> = {}) => ({
  source: "sample",
  ref: "main",
  path: "docs/a",
  markdown,
  conversionError: null,
  tabs,
  github: null,
  columns: {},
  tableKeys: [],
  linkRef: "8b1d4e0",
  diff: null,
  updatedAt: "2026-11-20T04:00:00Z",
  ...overrides,
});

/** 最近の commit と比べて差分を強調している文書（差分の案内を出す） */
const diffOf = { base: "8b1d4e0", change: null, changedItems: [] };

/** トップバーに出る配信元・リビジョンの名前と件数（データの量の場面で変える） */
type TopbarData = { source?: string; ref?: string; sourceCount?: number; branchCount?: number };

const handlers = (
  document: Record<string, unknown>,
  { source = "sample", ref = "main", sourceCount = 1, branchCount = 1 }: TopbarData = {},
) => [
  // 文書の配信元とリビジョンは、トップバー・パンくずに出す値にそろえる
  http.get(DOCUMENT, () => HttpResponse.json({ ...document, source, ref })),
  http.get(REFS, () =>
    HttpResponse.json({
      git: true,
      defaultRef: ref,
      branches: Array.from({ length: branchCount }, (_, index) => ({
        name: index === 0 ? ref : `feature/b${index + 1}`,
        commit: "8b1d4e0",
      })),
      tags: [],
      commits: [
        {
          commit: "8b1d4e0",
          date: "2026-11-20T13:00:00+09:00",
          subject: "docs: 変更",
        },
      ],
    }),
  ),
  http.get(SETTINGS, () =>
    HttpResponse.json({
      settingsPath: "/home/u/.config/project-index/settings.yaml",
      sources: Array.from({ length: sourceCount }, (_, index) => ({
        id: index === 0 ? source : `s${index + 1}`,
        config: ["/home/u/repo/sample/project-index.yaml"],
        enabled: true,
        scope: { read: ["/home/u/repo/sample/**"], write: null },
        status: "serving",
      })),
    }),
  ),
];

const meta = {
  title: "Docs/DocViewScreen",
  component: DocViewScreen,
} satisfies Meta<typeof DocViewScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 本文と列の多い表。画面が広いときは本文と表がサイドバーを除いた画面の幅まで広がる */
export const WideTable: Story = {
  parameters: { msw: handlers(documentResponse()) },
};

/** 文書の無いタブを選んだとき */
export const EmptyTab: Story = {
  parameters: { msw: handlers(documentResponse()) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByText("規約"));
    await expect(
      await canvas.findByText("規約の文書はありません"),
    ).toBeInTheDocument();
  },
};

/** 本文を変換できなかったとき */
export const ConversionError: Story = {
  parameters: {
    msw: handlers(
      documentResponse({
        markdown: null,
        conversionError: {
          reason: "timeout",
          kind: "screen",
          script: "scripts/convert.py",
          detail: "制限時間を超えました",
        },
      }),
    ),
  },
};

/** 検索から除外される文書（`search_exclude` に該当）がサイドバーにあるとき */
export const ExcludedDocs: Story = {
  parameters: {
    msw: handlers(
      documentResponse({
        tabs: [
          {
            ...designTab,
            items: [
              {
                ...screenGroup,
                items: [
                  page("文書の画面", "docs/a"),
                  { ...page("旧設定画面", "docs/b"), excluded: true },
                  page("見つからない画面", "docs/c"),
                ],
              },
            ],
          },
          ruleTab,
        ],
      }),
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("img", { name: "検索から除外" }),
    ).toBeInTheDocument();
  },
};

const group = (title: string, items: ReturnType<typeof page>[]) => ({
  kind: "group" as const,
  title,
  path: null,
  items,
  change: null,
});

/** group が 3 つある配信元（開いている文書は 1 つ目の group にある） */
const groupedDesignTab = {
  title: "設計書",
  active: true,
  items: [
    group("画面", [
      page("文書の画面", "docs/a"),
      page("設定画面", "docs/b"),
      page("見つからない画面", "docs/c"),
    ]),
    group("インターフェース定義", [
      page("文書の取得", "docs/d"),
      page("メタデータの取得", "docs/e"),
    ]),
    group("モジュール構成", [
      page("doc-sidebar.tsx", "docs/f"),
      page("doc-view-screen.tsx", "docs/g"),
    ]),
  ],
};

const groupedTabs = [groupedDesignTab, ruleTab];

/** サイドバーの開閉と幅を story の間で持ち越さないように、描く前に指定して描いた後に戻す */
const withSidebar =
  (state: { sidebarOpen?: boolean; sidebarWidth?: number }) => () => {
    usePreferencesStore.setState(state);
    return () =>
      usePreferencesStore.setState({
        sidebarOpen: true,
        sidebarWidth: SIDEBAR_WIDTH.initial,
      });
  };

/** group を見出しで折りたたむ。開いている文書を含む group だけ開いて始まる */
export const NavGroups: Story = {
  beforeEach: withSidebar({}),
  parameters: { msw: handlers(documentResponse({ tabs: groupedTabs })) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const opened = await canvas.findByRole("button", { name: "画面" });
    await expect(opened).toHaveAttribute("aria-expanded", "true");
    const closed = canvas.getByRole("button", { name: "インターフェース定義" });
    await expect(closed).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(closed);
    await expect(await canvas.findByText("文書の取得")).toBeInTheDocument();
  },
};

/** サイドバーを閉じたとき。本文がサイドバーの幅だけ広がり、左上に開くボタンが出る */
export const SidebarClosed: Story = {
  beforeEach: withSidebar({ sidebarOpen: false }),
  parameters: { msw: handlers(documentResponse({ tabs: groupedTabs })) },
};

/** サイドバーの幅を最大まで広げたとき */
export const SidebarWide: Story = {
  beforeEach: withSidebar({ sidebarWidth: SIDEBAR_WIDTH.max }),
  parameters: { msw: handlers(documentResponse({ tabs: groupedTabs })) },
};

/** 画面幅 48rem 未満の文書の一覧のドロワー。group の折りたたみはドロワーの中でも同じ */
export const NarrowDrawer: Story = {
  beforeEach: withSidebar({}),
  parameters: { msw: handlers(documentResponse({ tabs: groupedTabs })) },
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "文書の一覧を開く" }),
    );
  },
};

/** 溜めたコメント。`count` 件を本文の同じ見出しに並べる */
const commentsOf = (count: number): DocComment[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `c${index + 1}`,
    docId: "sample@develop:docs/a",
    source: "sample",
    ref: "develop",
    path: "docs/a",
    docTitle: "文書 A",
    headings: ["概要"],
    quote: "本文の選んだ文字列",
    prefix: "",
    suffix: "",
    body: `${index + 1} 件目のコメント`,
    selected: true,
    createdAt: "2026-11-29T00:00:00.000Z",
  }));

const withComments = (comments: DocComment[]) => () => {
  useCommentStore.setState({ comments });
  return () => useCommentStore.setState({ comments: [] });
};

/** 画面幅 48rem 未満で開いたコメントのパネル。画面の高さの 75% 以内で下から出し、見出しとフッターを残して一覧をスクロールする */
export const CommentPanelNarrow: Story = {
  beforeEach: withComments(commentsOf(3)),
  parameters: { msw: handlers(documentResponse({ tabs: groupedTabs })) },
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "コメント 3 件" }));
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByRole("dialog", { name: /^コメント/ })).toBeInTheDocument();
  },
};

/** 狭い幅のコメントのパネルを開いたまま、エラーの通知 `messages` を出す */
const toastsOverComments = (messages: string[]): Story => ({
  ...CommentPanelNarrow,
  beforeEach: () => {
    notifications.clean();
    return withComments(commentsOf(3))();
  },
  play: async (context) => {
    await CommentPanelNarrow.play?.(context);
    for (const message of messages) toast.error(message);
  },
});

/** 画面の高さの 75% のパネルの上で、長い理由の通知をスクロールして最後まで参照できる */
export const CommentPanelNarrowLongToast: Story = toastsOverComments([
  `project-index（http://127.0.0.1:8786）が要求を処理できませんでした。配信元の設定 /home/user/repo/${"nested-folder/".repeat(10)}project-index.yaml を読み込めませんでした。https://example.com/${"path-without-break".repeat(8)} を参照し、設定の内容を修正してください。`,
]);

/** 画面の高さの 75% のパネルの上で、上限の件数の通知をスクロールして全て閉じられる */
export const CommentPanelNarrowManyToasts: Story = toastsOverComments(
  Array.from({ length: 5 }, (_, index) => `配信元 sample-${String(index + 1)} の一覧を取得できませんでした。`),
);

/** 狭い幅で、上限の件数のエラーが残っていても、コメントの削除を取り消せる */
export const CommentPanelNarrowUndoOverErrors: Story = {
  ...CommentPanelNarrowManyToasts,
  play: async (context) => {
    await CommentPanelNarrowManyToasts.play?.(context);
    const body = within(context.canvasElement.ownerDocument.body);
    const [first] = await body.findAllByRole("button", { name: /削除/ });
    if (first) await userEvent.click(first);
    await expect(await body.findByRole("button", { name: "元に戻す" })).toBeInTheDocument();
  },
};

/** 差分を強調しているときの差分の案内。狭い幅でも 1 行に並べ、解除のボタンはアイコンのみにする */
export const DiffBanner: Story = {
  parameters: { msw: handlers(documentResponse({ diff: diffOf })) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("button", { name: "差分の強調を解除" })).toBeInTheDocument();
  },
};

/** 差分を確認しているとき。開いている文書を含まない group も、変化のマーカーを持つ page があれば開いて始まる */
export const ChangedInOtherGroup: Story = {
  beforeEach: withSidebar({}),
  parameters: {
    msw: handlers(
      documentResponse({
        tabs: [
          {
            ...groupedDesignTab,
            items: groupedDesignTab.items.map((item) =>
              item.title === "インターフェース定義"
                ? {
                    ...item,
                    items: [
                      { ...page("文書の取得", "docs/d"), change: "modified" },
                      page("メタデータの取得", "docs/e"),
                    ],
                  }
                : item,
            ),
          },
          ruleTab,
        ],
        diff: { base: "8b1d4e0", change: null, changedItems: [] },
      }),
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("button", { name: "インターフェース定義" }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(
      canvas.getByRole("button", { name: "モジュール構成" }),
    ).toHaveAttribute("aria-expanded", "false");
  },
};

/** nav の group を 4 段まで入れ子にした配信元。入れ子の段の数は配信元の設定（`nav`）で決まり、画面は段の数を制限しない */
export const DeepNestedGroups: Story = {
  beforeEach: withSidebar({}),
  parameters: {
    msw: handlers(
      documentResponse({
        path: "docs/d",
        tabs: [
          {
            ...groupedDesignTab,
            items: [
              group("画面", [page("文書の画面", "docs/a")]),
              {
                ...group("設計書", []),
                items: [
                  {
                    ...group("サーバー", []),
                    items: [
                      {
                        ...group("画面の API", [
                          page("文書の取得", "docs/d"),
                          page("メタデータの取得", "docs/e"),
                        ]),
                      },
                      page("起動", "docs/f"),
                    ],
                  },
                ],
              },
            ],
          },
          ruleTab,
        ],
      }),
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("button", { name: "画面の API" }),
    ).toHaveAttribute("aria-expanded", "true");
    // パンくずは外側から内側までの group を全て並べる
    const breadcrumb = canvas.getByRole("navigation", { name: "パンくず" });
    await expect(
      within(breadcrumb)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
        .slice(2),
    ).toEqual(["設計書", "サーバー", "画面の API", "文書の取得"]);
  },
};

const PREVIEW = "*/_api/sources/:source/preview";

const LONG_TITLE = "文書の画面から Markdown と YAML の文書の本文を編集してレビュー中のパネルからまとめて直コミットする決まり";

/** 規約の文書（YAML）の本文の項目。変換が目印を付けたブロックごとに描く */
const ruleBlocks = (long = false): DocEdit["blocks"] => {
  const description = long
    ? "文書の画面から、Markdown の文書とスキーマを持つ YAML の文書の本文を、種類ごとの個別の対応を持たずにスキーマの型から選んだ部品で編集し、レビュー中のパネルからまとめて直コミットする決まりを定め、本文を編集するときに参照する。"
    : "文書の画面から本文を編集する決まりを定め、本文を編集するときに参照する。";
  const overview = "文書の画面から、どの種類の文書の本文も編集できる。\n編集した内容はレビュー中のパネルからまとめてコミットする。";
  const rows = [
    { word: "直す", replacement: "修正" },
    { word: long ? "書き込みの API から直コミットできる種類の一覧に無い" : "消す", replacement: long ? "write_api_kinds に無い" : "削除" },
  ];
  const overviewPath = long ? "items[edit-document-body-from-doc-view-screen].body" : "items[overview].body";
  const overviewLabel = long ? "文書の画面から本文を編集してまとめて直コミットする決まりの概要" : "概要";
  return [
    { path: "description", label: "説明", type: "string", value: description, markdown: description },
    {
      path: "status",
      label: "状態",
      type: "enum",
      value: "current",
      options: ["current", "draft", "deprecated"],
      markdown: "状態: current",
    },
    {
      path: overviewPath,
      label: overviewLabel,
      type: "markdown",
      value: overview,
      markdown: `## ${overviewLabel}\n\n${overview}`,
    },
    {
      path: "rows",
      label: "単語の対応表",
      type: "table",
      columns: ["word", "replacement"],
      value: rows,
      markdown: ["## 単語の対応表", "", "| word | replacement |", "| --- | --- |", ...rows.map((row) => `| ${row.word} | ${row.replacement} |`)].join("\n"),
    },
  ];
};

const ruleSource = [
  "id: rule-sample",
  "kind: rule",
  "name: 文書の編集",
  "description: 文書の画面から本文を編集する決まりを定め、本文を編集するときに参照する。",
  "status: current",
  "items:",
  "  - id: overview",
  "    name: 概要",
  "    body: |-",
  "      文書の画面から、どの種類の文書の本文も編集できる。",
  "      編集した内容はレビュー中のパネルからまとめてコミットする。",
  "rows:",
  "  - word: 直す",
  "    replacement: 修正",
  "  - word: 消す",
  "    replacement: 削除",
  "",
].join("\n");

const ruleEditOf = (long = false): DocEdit => ({
  docId: "docs-a",
  kind: "rule",
  filePath: "docs/a.yaml",
  version: "a1b2c3",
  baseCommit: "1111111",
  language: "yaml",
  source: ruleSource,
  blocks: ruleBlocks(long),
  titleBlock: { path: "name", label: "名前", type: "string", value: long ? LONG_TITLE : "文書の編集", markdown: "" },
});

const ruleEdit = ruleEditOf();

const ruleDoc = (edit: DocEdit = ruleEdit, title = "文書の編集") =>
  documentResponse({
    path: "docs/a",
    markdown: [`# ${title}`, "", ...edit.blocks.map((block) => block.markdown), ""].join("\n\n"),
    tabs: [{ ...designTab, items: [{ ...screenGroup, items: [page(title, "docs/a"), page("設定画面", "docs/b")] }] }, ruleTab],
    edit,
  });

/** 書き換えた YAML の概要と表だけを Markdown にするモックの変換 */
const previewOf = (content: string): string => {
  const lines = content.split("\n");
  const description = lines.find((line) => line.startsWith("description:"))?.slice("description:".length).trim() ?? "";
  const start = lines.findIndex((line) => line.trim() === "body: |-");
  const body = [];
  for (const line of start < 0 ? [] : lines.slice(start + 1)) {
    if (!line.startsWith("      ")) break;
    body.push(line.trim());
  }
  return [description, "", "## 概要", "", body.join("\n"), ""].join("\n");
};

/** 書き換えた YAML のプレビューの応答。タブで字下げした行（YAML として解析できない）があれば変換の失敗を返す */
const previewResponseOf = (content: string) => {
  const line = content.split("\n").findIndex((text) => text.startsWith("\t"));
  if (line >= 0) {
    return {
      markdown: null,
      conversionError: {
        reason: "invalid_yaml",
        kind: "rule",
        detail: "字下げにタブは使用できません",
        line: line + 1,
        column: 1,
      },
      fallback: false,
    };
  }
  return { markdown: previewOf(content), conversionError: null, fallback: false };
};

const editHandlers = (document: Record<string, unknown>) => [
  ...handlers(document),
  http.post(PREVIEW, async ({ request }) => {
    const { content } = (await request.json()) as { content: string };
    return HttpResponse.json(previewResponseOf(content));
  }),
];

/** ガイドの文書（Markdown）。ファイル全体の編集だけを持つ */
const guideDoc = documentResponse({
  path: "docs/a",
  markdown: "# 画面で参照する\n\n## 手順\n\n1. 文書を開く\n2. 編集を押す\n",
  edit: {
    docId: "guide",
    kind: "guide",
    filePath: "docs/guide.md",
    version: "d4e5f6",
    baseCommit: "1111111",
    language: "markdown",
    source: "# 画面で参照する\n\n## 手順\n\n1. 文書を開く\n2. 編集を押す\n",
    blocks: [],
    titleBlock: null,
  } satisfies DocEdit,
});

/** 編集中の変更をストアに入れてから描く */
const withEdits = (items: PendingEdit[]) => () => {
  usePendingEditsStore.setState({ bySource: { sample: items }, baseCommitBySource: { sample: "8b1d4e0" } });
  return () => usePendingEditsStore.setState({ bySource: {}, baseCommitBySource: {} });
};

/** 文書の本文の編集中の変更。`docId` は文書の取得の `edit.docId`（`docs/a` は `docs-a`）に合わせ、編集の表示が同じキーで引けるようにする */
const bodyEdit = (path: string, label: string, before: string, value: string, docPath = "docs/a"): PendingEdit => ({
  key: `body:${docPath.replaceAll("/", "-")}:${path}`,
  kind: "body",
  op: "update",
  docId: docPath.replaceAll("/", "-"),
  docKind: "rule",
  expectedVersion: "a1b2c3",
  docPath,
  values: { [path]: value },
  before: { [path]: before },
  label: `${label}（${docPath}）`,
});

const bodyEdits: PendingEdit[] = [
  bodyEdit("description", "説明", "文書の画面から本文を編集する決まりを定め、本文を編集するときに参照する。", ""),
  bodyEdit("@file", "ファイル全体", "# 画面で参照する", "# 画面で参照する（変更後）", "docs/b"),
];

/** 編集できる文書には、タイトルの横に編集のボタンが出る */
export const EditButton: Story = {
  parameters: { msw: editHandlers(ruleDoc()) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("button", { name: "編集" })).toBeInTheDocument();
  },
};

/** 書き込みの API が書き込めない種類（`write_api_kinds` に無い・`body: false`・SQLite の行）は、編集のボタンを出さない */
export const NotEditable: Story = {
  parameters: { msw: editHandlers({ ...ruleDoc(), edit: null }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole("heading", { level: 1 });
    await expect(canvas.queryByRole("button", { name: "編集" })).toBeNull();
  },
};

/** 表示した場所で修正。描いた本文のブロックごとに編集のボタンを出す */
export const EditFields: Story = {
  beforeEach: withEdits([]),
  parameters: { initialPath: "/sample/docs/a?edit=fields", msw: editHandlers(ruleDoc()) },
};

/** 短い文字列のブロックを押して、その場の入力欄で修正しているとき。書き換えはその場で編集中の変更に入る */
export const EditFieldsInline: Story = {
  beforeEach: withEdits([]),
  parameters: { initialPath: "/sample/docs/a?edit=fields", msw: editHandlers(ruleDoc()) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "説明 を編集" }));
    await userEvent.type(canvas.getByRole("textbox", { name: "説明" }), "（追記）");
    await expect(await canvas.findByRole("button", { name: "レビュー中 1 件" })).toBeInTheDocument();
  },
};

/** タイトルの横の編集のボタンを押して、タイトルをその場で修正しているとき */
export const EditFieldsTitle: Story = {
  beforeEach: withEdits([]),
  parameters: { initialPath: "/sample/docs/a?edit=fields", msw: editHandlers(ruleDoc()) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "名前 を編集" }));
    await expect(canvas.getByRole("textbox", { name: "名前" })).toHaveValue("文書の編集");
  },
};

/** 表のブロックを押して、セルを直接修正しているとき（見出しは描いたまま） */
export const EditFieldsTable: Story = {
  beforeEach: withEdits([]),
  parameters: { initialPath: "/sample/docs/a?edit=fields", msw: editHandlers(ruleDoc()) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "単語の対応表 を編集" }));
  },
};

/** Markdown の文字列の項目を、画面の横のパネルでエディタとプレビューを並べて編集する */
export const EditMarkdownField: Story = {
  beforeEach: withEdits([]),
  parameters: { initialPath: "/sample/docs/a?edit=fields", msw: editHandlers(ruleDoc()) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "概要 を編集" }));
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByRole("dialog", { name: "概要 の編集" })).toBeInTheDocument();
  },
};

/** 画面幅 48rem 未満で開いた Markdown の項目のパネル。画面の高さの 75% 以内で下から出し、見出しを残してエディタとプレビューをスクロールする */
export const EditMarkdownFieldNarrow: Story = {
  beforeEach: withEdits([]),
  parameters: { initialPath: "/sample/docs/a?edit=fields", msw: editHandlers(ruleDoc()) },
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "概要 を編集" }));
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByRole("dialog", { name: "概要 の編集" })).toBeInTheDocument();
  },
};

/** 長いタイトル・項目のパス・項目名・表のセルのとき（表示した場所で修正） */
export const EditFieldsLongValues: Story = {
  beforeEach: withEdits([]),
  parameters: { initialPath: "/sample/docs/a?edit=fields", msw: editHandlers(ruleDoc(ruleEditOf(true), LONG_TITLE)) },
};

/** 表示した場所で修正の変更がある間。ファイル全体へ切り替えられない理由を切り替えの下に出す */
export const EditFieldsSwitchBlocked: Story = {
  beforeEach: withEdits(bodyEdits.slice(0, 1)),
  parameters: { initialPath: "/sample/docs/a?edit=fields", msw: editHandlers(ruleDoc()) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("表示した場所で修正の変更をコミットするか元に戻すと切り替えられます。")).toBeInTheDocument();
  },
};

/** 長い項目名と項目のパスの、横のパネル */
export const EditMarkdownFieldLongValues: Story = {
  beforeEach: withEdits([]),
  parameters: { initialPath: "/sample/docs/a?edit=fields", msw: editHandlers(ruleDoc(ruleEditOf(true), LONG_TITLE)) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "文書の画面から本文を編集してまとめて直コミットする決まりの概要 を編集" }),
    );
  },
};

/** YAML の文書のファイル全体の編集。エディタとプレビューを左右に並べ、プレビューは書き換えを変換して描く */
export const EditWholeFileYaml: Story = {
  beforeEach: withEdits([]),
  parameters: { initialPath: "/sample/docs/a?edit=file", msw: editHandlers(ruleDoc()) },
};

/** ファイル全体を書き換えたとき。書き換えはその場で編集中の変更に入り、プレビューが追従する */
export const EditWholeFileChanged: Story = {
  beforeEach: withEdits([bodyEdit("@file", "ファイル全体", ruleSource, ruleSource.replace("どの種類の文書の本文も編集できる。", "Markdown と YAML の文書の本文を編集できる。"))]),
  parameters: { initialPath: "/sample/docs/a?edit=file", msw: editHandlers(ruleDoc()) },
};

/** ファイル全体の編集で YAML として解析できない書き換えをしたとき。エディタの上に理由を出し、プレビューは最後に変換できた内容のまま */
export const EditWholeFileInvalid: Story = {
  beforeEach: withEdits([bodyEdit("@file", "ファイル全体", ruleSource, ruleSource.replace("  - word: 消す", "\t- word: 消す"))]),
  parameters: { initialPath: "/sample/docs/a?edit=file", msw: editHandlers(ruleDoc()) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("alert")).toHaveTextContent("YAML として解析できません");
  },
};

/** 長いタイトルとパスの、ファイル全体の編集 */
export const EditWholeFileLongValues: Story = {
  beforeEach: withEdits([]),
  parameters: {
    initialPath: "/sample/docs/a?edit=file",
    msw: editHandlers({
      ...ruleDoc(ruleEditOf(true), LONG_TITLE),
      bodyPath: "docs/rule/rule-edit-document-body-from-doc-view-screen-and-commit-from-pending-panel.yaml",
    }),
  },
};

/** Markdown の文書はファイル全体の編集だけを持つ */
export const EditMarkdownDoc: Story = {
  beforeEach: withEdits([]),
  parameters: { initialPath: "/sample/docs/a?edit=file", msw: editHandlers(guideDoc) },
};

/** 文書の画面でレビュー中のパネルを開いたとき。本文の変更をメタデータの変更と同じパネルに並べる */
export const PendingPanelOnDocView: Story = {
  beforeEach: withEdits(bodyEdits),
  parameters: { msw: editHandlers(ruleDoc()) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "レビュー中 2 件" }));
  },
};

/** 長いラベルの本文の変更を並べたレビュー中のパネル */
export const PendingPanelLongLabels: Story = {
  beforeEach: withEdits([
    bodyEdit(
      "items[edit-document-body-from-doc-view-screen].body",
      "文書の画面から本文を編集してまとめて直コミットする決まりの概要",
      "文書の画面から、どの種類の文書の本文も編集できる。",
      "文書の画面から、Markdown と YAML の文書の本文を編集できる。",
      "docs/rule/rule-edit-document-body-from-doc-view-screen-and-commit-from-pending-panel.yaml",
    ),
  ]),
  parameters: { msw: editHandlers(ruleDoc()) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "レビュー中 1 件" }));
  },
};

/** 本文の変更が検査に合格しないとき。差分確認で、違反した項目のパスと理由を変更に出す */
export const BodyEditInvalid: Story = {
  beforeEach: withEdits(bodyEdits),
  parameters: {
    msw: [
      ...editHandlers(ruleDoc()),
      http.post(COMMITS, () =>
        HttpResponse.json(
          {
            type: "about:blank",
            status: 422,
            title: "EditsRejectedError",
            detail: "検査に合格しませんでした",
            nextSteps: [],
            errors: [{ key: "body:docs-a:description", path: "description", reason: "空にできません" }],
          },
          { status: 422, headers: { "Content-Type": "application/problem+json" } },
        ),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "レビュー中 2 件" }));
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("button", { name: "差分確認" }));
  },
};

/** 収まらない長さの名前の page と group の見出し（折り返さず末尾を「…」で省略する） */
const longNameTabs = [
  {
    title: "設計書",
    active: true,
    items: [
      group(
        "開発ドキュメントサーバー / 画面の API / 文書の取得と検索とリビジョンの一覧",
        [
          page("文書の画面", "docs/a"),
          page(
            "画面 / 文書の画面 / search-dialog.tsx（配信元を横断して文書を単語で探すダイアログ）",
            "docs/b",
          ),
          page("見つからない画面", "docs/c"),
        ],
      ),
    ],
  },
  ruleTab,
];

/** サイドバーの名前が長いとき（既定の幅） */
export const LongNames: Story = {
  beforeEach: withSidebar({}),
  parameters: { msw: handlers(documentResponse({ tabs: longNameTabs })) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const link = await canvas.findByRole("link", {
      name: /search-dialog\.tsx/,
    });
    await expect(link.querySelector("[title]")).toHaveAttribute(
      "title",
      "画面 / 文書の画面 / search-dialog.tsx（配信元を横断して文書を単語で探すダイアログ）",
    );
  },
};

/** サイドバーの名前が長く、幅を最大まで広げたとき */
export const LongNamesWide: Story = {
  beforeEach: withSidebar({ sidebarWidth: SIDEBAR_WIDTH.max }),
  parameters: { msw: handlers(documentResponse({ tabs: longNameTabs })) },
};

/** 画面の高さを超える本文（本文の領域の中だけがスクロールし、画面全体はスクロールしない） */
export const LongBody: Story = {
  beforeEach: withSidebar({}),
  parameters: {
    msw: handlers(
      documentResponse({
        markdown: [
          markdown,
          ...Array.from({ length: 12 }, (_, i) =>
            [
              `## 節 ${i + 1}`,
              "",
              "本文の領域の中でスクロールし、トップバー・種類のタブ・サイドバーは画面に残る。",
              "",
            ].join("\n"),
          ),
        ].join("\n"),
      }),
    ),
  },
};

/** 画面設計に最大の長さを持つ要素が無いため、長さの上限が無い値（コメントの本文・選んだ文字列・文書の名前）は 300 文字にする */
const LONG_TEXT_LENGTH = 300;

/** サイドバーの文書・コメント・配信元・ブランチ・レビュー中の変更は件数の上限が無いため、多い場面は 500 件 */
const MANY_COUNT = 500;

/** 長い配信元の ID（トップバーの配信元のボタン） */
const LONG_SOURCE = "s".repeat(LONG_TEXT_LENGTH);
const OVER_SOURCE = "s".repeat(LONG_TEXT_LENGTH * 2);

/** 長さが `length` の名前の group と page を持つタブ */
const longTabsOf = (length: number) => [
  {
    ...designTab,
    items: [
      {
        ...screenGroup,
        title: "画".repeat(length),
        items: [page("文".repeat(length), `docs/${"p".repeat(length)}`), page("p".repeat(length), "docs/b")],
      },
    ],
  },
  { ...ruleTab, title: "規".repeat(length) },
];

/** `count` 件の page */
const manyPagesOf = (count: number) =>
  Array.from({ length: count }, (_, index) => page(`文書 ${index + 1}`, index === 0 ? "docs/a" : `docs/p${index + 1}`));

/** `count` 件の page を持つタブ */
const manyTabsOf = (count: number) => [
  {
    ...designTab,
    items: [
      {
        ...screenGroup,
        items: manyPagesOf(count),
      },
    ],
  },
  ruleTab,
];

/** 長さが `length` の文書の名前・選んだ文字列・本文を持つコメント */
const longComments = (length: number) =>
  commentsOf(1).map((comment) => ({
    ...comment,
    // 件数の場面のコメント（c1〜）と並べても ID が重ならないようにする
    id: "long-1",
    docTitle: "文".repeat(length),
    quote: "引".repeat(length),
    body: `${"本".repeat(length / 2)}${"x".repeat(length / 2)}`,
  }));

/** レビュー中の変更 `count` 件（変更の名前は長さ `length`、文書は `docs/{prefix}1`〜） */
const pendingOf = (count: number, length = 10, prefix = "p"): PendingEdit[] =>
  Array.from({ length: count }, (_, index) =>
    bodyEdit("description", "説".repeat(length), "前", "後", `docs/${prefix}${index + 1}`),
  );

/** コメントとレビュー中の変更を同時に置く */
const withCommentsAndEdits = (comments: DocComment[], source: string, edits: PendingEdit[]) => () => {
  const restoreComments = withComments(comments)();
  usePendingEditsStore.setState({ bySource: { [source]: edits }, baseCommitBySource: { [source]: "8b1d4e0" } });
  return () => {
    restoreComments();
    usePendingEditsStore.setState({ bySource: {}, baseCommitBySource: {} });
  };
};

const openComments = (count: number) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByRole("button", { name: `コメント ${count} 件` }));
};

/** 長さの上限が無い値に 300 文字を入れる（サイドバーの名前・文書のタイトル・コメントの選んだ文字列と本文） */
export const LongText: Story = {
  beforeEach: withCommentsAndEdits(
    longComments(LONG_TEXT_LENGTH),
    LONG_SOURCE,
    pendingOf(1, LONG_TEXT_LENGTH),
  ),
  parameters: {
    initialPath: `/${LONG_SOURCE}/docs/a`,
    msw: handlers(
      documentResponse({
        tabs: longTabsOf(LONG_TEXT_LENGTH),
        path: `docs/${"p".repeat(LONG_TEXT_LENGTH)}`,
        diff: diffOf,
      }),
      { source: LONG_SOURCE, ref: "r".repeat(LONG_TEXT_LENGTH) },
    ),
  },
  play: openComments(1),
};

/** サイドバーの文書とコメントが 500 件 */
export const Many: Story = {
  beforeEach: withCommentsAndEdits(commentsOf(MANY_COUNT), "sample", pendingOf(MANY_COUNT)),
  parameters: {
    msw: handlers(documentResponse({ tabs: manyTabsOf(MANY_COUNT), diff: diffOf }), {
      sourceCount: MANY_COUNT,
      branchCount: MANY_COUNT,
    }),
  },
  play: openComments(MANY_COUNT),
};

/** 長い値と件数を多いの場面より多くする（値は 2 倍の 600 文字、サイドバーの文書とコメントは 600 件） */
export const OverLimit: Story = {
  beforeEach: withCommentsAndEdits(
    [...longComments(LONG_TEXT_LENGTH * 2), ...commentsOf(MANY_COUNT + 99)],
    OVER_SOURCE,
    [...pendingOf(1, LONG_TEXT_LENGTH * 2, "long"), ...pendingOf(MANY_COUNT + 99)],
  ),
  parameters: {
    initialPath: `/${OVER_SOURCE}/docs/a`,
    msw: handlers(
      documentResponse({
        tabs: [
          {
            ...designTab,
            title: "設".repeat(LONG_TEXT_LENGTH * 2),
            items: [
              {
                ...screenGroup,
                title: "画".repeat(LONG_TEXT_LENGTH * 2),
                items: [
                  page("文".repeat(LONG_TEXT_LENGTH * 2), `docs/${"p".repeat(LONG_TEXT_LENGTH * 2)}`),
                  ...manyPagesOf(MANY_COUNT + 100).slice(1),
                ],
              },
            ],
          },
          ruleTab,
        ],
        path: `docs/${"p".repeat(LONG_TEXT_LENGTH * 2)}`,
        diff: diffOf,
      }),
      {
        source: OVER_SOURCE,
        ref: "r".repeat(LONG_TEXT_LENGTH * 2),
        sourceCount: MANY_COUNT + 100,
        branchCount: MANY_COUNT + 100,
      },
    ),
  },
  play: openComments(MANY_COUNT + 100),
};

/** コメントが 0 件のときのコメントのパネル */
export const Empty: Story = {
  parameters: { msw: handlers(documentResponse()) },
  play: openComments(0),
};

/** 設定の設計書のキー一覧の 1 行。`value` が `null` のキーは、設定ファイルから既定値を取得できない */
type ConfigKey = {
  key: string;
  title: string;
  file: string;
  type: string;
  value: string | null;
  description: string;
  envVar?: string;
  secret?: boolean;
};

const DEFAULTS_FILE = "config/defaults.yaml";
const HOME_FILE = "\\~/.config/sample/settings.yaml";

const configKeys: ConfigKey[] = [
  { key: "server.port", title: "待ち受けのポート", file: DEFAULTS_FILE, type: "int", value: "8000", description: "HTTP の API を待ち受けるポート", envVar: "SAMPLE\\_PORT" },
  { key: "server.debug", title: "デバッグ", file: DEFAULTS_FILE, type: "bool", value: "false", description: "デバッグのログを出力するか" },
  { key: "server.prefix", title: "パスの接頭辞", file: DEFAULTS_FILE, type: "str", value: '""', description: "全てのパスに付ける接頭辞" },
  { key: "server.origins", title: "許可するオリジン", file: DEFAULTS_FILE, type: "list[str]", value: "http://localhost:3000・http://localhost:8000", description: "要求を受け付けるオリジン" },
  { key: "server.host", title: "待ち受けのアドレス", file: DEFAULTS_FILE, type: "str", value: null, description: "待ち受けのアドレス。省略すると 127.0.0.1" },
  { key: "auth.token", title: "認証のトークン", file: DEFAULTS_FILE, type: "str", value: null, description: "API の認証に使用するトークン", secret: true },
  { key: "state\\_dir", title: "状態の配置先", file: HOME_FILE, type: "str", value: null, description: "実行中の状態を配置するフォルダ" },
  { key: "LOG\\_LEVEL", title: "ログのレベル", file: "環境変数", type: "str", value: null, description: "出力するログの最低のレベル", envVar: "LOG\\_LEVEL" },
];

/** 設定の設計書の Markdown。既定値を取得できないキーのセルは空欄にする */
const configMarkdown = (keys: ConfigKey[]) => {
  const cells = keys.map((key) => key.value ?? "");
  // 変換は、全ての行が空の列を出力しない
  const hasDefault = cells.some((cell) => cell !== "");
  const row = (values: string[]) => `| ${values.join(" | ")} |`;
  const header = ["キー", "論理名", "ファイル", "型", ...(hasDefault ? ["既定値"] : []), "説明", "環境変数名", "秘密"];
  return [
    "# サーバー",
    "",
    "サーバーの設定値の一覧。",
    "",
    "## キー一覧",
    "",
    '<!-- table: {"kind": "data", "columns": {"説明": {"width": {"mode": "nowrap"}}}} -->',
    row(header),
    row(header.map(() => "---")),
    ...keys.map((key, index) =>
      row([
        key.key,
        key.title,
        key.file,
        key.type,
        ...(hasDefault ? [cells[index] ?? ""] : []),
        key.description,
        key.envVar ?? "",
        key.secret ? "✓" : "",
      ]),
    ),
    "<!-- /table -->",
    "",
  ].join("\n");
};

const configStory = (keys: ConfigKey[]): Story => ({
  beforeEach: withSidebar({}),
  parameters: { msw: handlers(documentResponse({ markdown: configMarkdown(keys) })) },
});

/** 長さが `length` の、切れ目の無い文字・桁の多い数・負の数の既定値 */
const longConfigKeysOf = (length: number): ConfigKey[] => [
  ...configKeys,
  { key: "long.path", title: "長いパス", file: DEFAULTS_FILE, type: "str", value: `/${"p".repeat(length - 1)}`, description: "切れ目の無い長い値" },
  { key: "long.text", title: "長い文", file: DEFAULTS_FILE, type: "str", value: "文".repeat(length), description: "長い日本語の値" },
  { key: "long.number", title: "桁の多い数", file: DEFAULTS_FILE, type: "int", value: "9007199254740991", description: "桁の多い数" },
  { key: "long.negative", title: "負の数", file: DEFAULTS_FILE, type: "float", value: "-1234567.891", description: "負の数" },
];

/** `count` 件のキー */
const manyConfigKeysOf = (count: number): ConfigKey[] =>
  Array.from({ length: count }, (_, index) => ({
    key: `limits.item${String(index + 1)}`,
    title: `上限 ${String(index + 1)}`,
    file: DEFAULTS_FILE,
    type: "int",
    value: String((index + 1) * 10),
    description: `${String(index + 1)} 件目の上限`,
  }));

/** 設定の設計書のキー一覧に既定値を表示する。取得できないキーと秘密のキーは空欄にする */
export const ConfigDefaults: Story = configStory(configKeys);

/** 既定値が 300 文字のとき */
export const ConfigDefaultsLongText: Story = configStory(longConfigKeysOf(LONG_TEXT_LENGTH));

/** キーが 500 件のとき */
export const ConfigDefaultsMany: Story = configStory(manyConfigKeysOf(MANY_COUNT));

/** 既定値が 600 文字、キーが 600 件のとき */
export const ConfigDefaultsOverLimit: Story = configStory([
  ...longConfigKeysOf(LONG_TEXT_LENGTH * 2),
  ...manyConfigKeysOf(MANY_COUNT + 100 - longConfigKeysOf(LONG_TEXT_LENGTH * 2).length),
]);

/** 全てのキーの既定値を取得できないとき。既定値の列を表示しない */
export const ConfigDefaultsEmpty: Story = configStory(configKeys.filter((key) => key.value === null));
