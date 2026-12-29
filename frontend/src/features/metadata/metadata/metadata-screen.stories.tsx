import type { Meta, StoryObj } from "@storybook/react-vite";
import { HttpResponse, delay, http } from "msw";
import { userEvent, within } from "storybook/test";

import { MetadataScreen } from "@/features/metadata/metadata/metadata-screen";
import { type PendingEdit, usePendingEditsStore } from "@/shared/stores/pending-edits-store";
import type { MetadataColumn, MetadataKind, MetadataResponse } from "@/shared/api/generated/model";

const METADATA = "*/_api/sources/sample/metadata";
const COMMITS = "*/_api/sources/sample/commits";
const SETTINGS = "*/_api/settings/sources";
const METADATA_PATH = "/sample/_metadata";
const PANEL_PATH = "/sample/_metadata?panel=edits";

const column = (key: string, label: string, overrides: Partial<MetadataColumn> = {}): MetadataColumn => ({
  key,
  label,
  type: "text",
  editable: true,
  ...overrides,
});

const kind = (overrides: Partial<MetadataKind> & Pick<MetadataKind, "id" | "title">): MetadataKind => ({
  served: true,
  hint: null,
  columns: [],
  canAdd: false,
  canDelete: false,
  createKind: null,
  rows: [],
  ...overrides,
});

const metadata: MetadataResponse = {
  source: "sample",
  branch: "develop",
  baseCommit: "00b7c00",
  kinds: [
    kind({
      id: "terms",
      title: "用語集",
      columns: [column("name", "用語"), column("aliases", "別名", { type: "list" }), column("description", "説明")],
      canAdd: true,
      canDelete: true,
      createKind: "terms",
      rows: [
        {
          id: "source",
          docKind: "terms",
          docPath: "glossary.yaml",
          version: "a1b2c3",
          editable: true,
          values: { name: "配信元", aliases: ["source"], description: "project-index.yaml を持つフォルダ 1 つ" },
        },
        {
          id: "old-name",
          docKind: "terms",
          docPath: "glossary.yaml",
          version: "b2c3d4",
          editable: true,
          values: { name: "旧称", aliases: [], description: "使用しない呼び名" },
        },
      ],
    }),
    kind({
      id: "aliases",
      title: "エイリアス",
      columns: [
        column("name", "名前"),
        column("aliases", "別名", { type: "list" }),
        column("path", "文書", { editable: false }),
      ],
      rows: [
        {
          id: "n1",
          docKind: "note",
          docPath: "docs/note/n1.yaml",
          version: "c3d4e5",
          editable: true,
          values: { name: "直コミット", aliases: ["direct commit"], path: "docs/note/n1.yaml" },
        },
      ],
    }),
    kind({
      id: "tags",
      title: "タグ",
      columns: [column("path", "文書", { editable: false }), column("tags", "タグ", { type: "list" })],
      rows: [
        {
          id: "n1",
          docKind: "note",
          docPath: "docs/note/n1.yaml",
          version: "c3d4e5",
          editable: true,
          values: { path: "docs/note/n1.yaml", tags: ["topic:a"] },
        },
      ],
    }),
    kind({
      id: "rules",
      title: "rule-inject の索引",
      columns: [
        column("rule", "規約"),
        column("paths", "適用するパス", { type: "list" }),
        column("tools", "ツール", { type: "list" }),
        column("args", "引数", { editable: false }),
      ],
      canDelete: true,
      createKind: "rule_index",
      rows: [
        {
          id: "r1",
          docKind: "rule_index",
          docPath: "rules.yaml",
          version: "d4e5f6",
          editable: false,
          values: { rule: "docs/rule/a.yaml", paths: ["**/*.py"], tools: [], args: "" },
        },
      ],
    }),
    kind({
      id: "config",
      title: "配信元の設定",
      columns: [
        column("id", "種類", { editable: false }),
        column("paths", "パス", { type: "list", editable: false }),
        column("direct_commit", "直コミット", { editable: false }),
      ],
      rows: [
        { id: "note", docKind: null, docPath: null, version: null, editable: false, values: { id: "note", paths: ["docs/note/*.yaml"], direct_commit: "✓" } },
        { id: "rule_index", docKind: null, docPath: null, version: null, editable: false, values: { id: "rule_index", paths: ["rules.yaml"], direct_commit: "" } },
      ],
    }),
    kind({
      id: "files",
      title: "管理用の YAML",
      columns: [
        column("records", "行", { editable: false }),
        column("path", "ファイル", { editable: false }),
        column("description", "概要"),
      ],
      rows: [
        {
          id: "f1",
          docKind: "files",
          docPath: "src/app.py",
          version: "f6a7b8",
          editable: true,
          values: { records: "files", path: "src/app.py", description: "アプリの組み立て" },
        },
      ],
    }),
  ],
};

const indexNotServed: MetadataResponse = {
  ...metadata,
  kinds: metadata.kinds.map((item) =>
    item.id === "rules"
      ? { ...item, served: false, rows: [], hint: "documents:\n  - id: rule_index\n    paths: [rules.yaml]\n    records: rules" }
      : item,
  ),
};

const edits: PendingEdit[] = [
  {
    key: "tags:n1:update",
    kind: "tags",
    op: "update",
    docId: "n1",
    docKind: "note",
    expectedVersion: "c3d4e5",
    docPath: "notes/n1.yaml",
    values: { tags: ["topic:a", "topic:b"] },
    before: { tags: ["topic:a"] },
    label: "タグ: n1",
  },
  {
    key: "terms:kind:add",
    kind: "terms",
    op: "add",
    docId: "kind",
    docKind: "terms",
    expectedVersion: null,
    docPath: null,
    values: { name: "種類" },
    before: {},
    label: "用語集: 種類",
  },
  {
    key: "terms:old-name:delete",
    kind: "terms",
    op: "delete",
    docId: "old-name",
    docKind: "terms",
    expectedVersion: "b2c3d4",
    docPath: "glossary.yaml",
    values: {},
    before: {},
    label: "用語集: 旧称",
  },
];

const listed = (body: MetadataResponse) => [
  http.get(METADATA, () => HttpResponse.json(body)),
  http.get(SETTINGS, () => HttpResponse.json({ settingsPath: "/pi/settings.yaml", sources: [], version: "v1" })),
];

const problem = (status: number, body: Record<string, unknown>) =>
  http.post(COMMITS, () =>
    HttpResponse.json(
      { type: "about:blank", status, detail: "", nextSteps: [], ...body },
      { status, headers: { "Content-Type": "application/problem+json" } },
    ),
  );

/** project-index が配信元を読み込み中の 503 */
const sourceLoading = () =>
  HttpResponse.json(
    {
      type: "about:blank",
      title: "ProjectIndexUnreachableError",
      status: 503,
      detail:
        "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）。しばらく待ってから、もう一度お試しください。",
      nextSteps: [],
      projectIndex: {
        address: "http://127.0.0.1:8786",
        reason: "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）",
        kind: "loading",
      },
    },
    { status: 503, headers: { "Content-Type": "application/problem+json" } },
  );

/** 編集中の変更をストアに入れてから描く */
const withEdits = (items: PendingEdit[]) => () => {
  usePendingEditsStore.setState({ bySource: { sample: items } });
  return {};
};

/** パネルのコミットから確認のダイアログを経てコミットする */
const commitFromPanel = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const body = within(canvasElement.ownerDocument.body);
  await userEvent.click(await body.findByRole("button", { name: "コミット" }));
  const dialog = within(await body.findByRole("dialog", { name: "コミットしますか?" }));
  await userEvent.type(dialog.getByRole("textbox", { name: /^コミットの説明/ }), "用語とタグを修正する");
  await userEvent.click(dialog.getByRole("button", { name: "コミット" }));
};

const meta = {
  title: "Metadata/MetadataScreen",
  component: MetadataScreen,
  args: { source: "sample" },
  parameters: { initialPath: METADATA_PATH },
  loaders: [withEdits([])],
} satisfies Meta<typeof MetadataScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  parameters: { msw: listed(metadata) },
};

export const KindNotServed: Story = {
  parameters: { msw: listed(indexNotServed), initialPath: `${METADATA_PATH}?tab=rules` },
};

export const ReadOnlyConfig: Story = {
  parameters: { msw: listed(metadata), initialPath: `${METADATA_PATH}?tab=config` },
};

export const PendingEdits: Story = {
  loaders: [withEdits(edits)],
  parameters: { msw: listed(metadata), initialPath: PANEL_PATH },
};

export const DryRun: Story = {
  loaders: [withEdits(edits)],
  parameters: {
    initialPath: PANEL_PATH,
    msw: [
      ...listed(metadata),
      http.post(COMMITS, () =>
        HttpResponse.json({
          applied: false,
          results: [
            { key: "tags:n1:update", status: "updated", version: "x1", diff: "-   - topic:a\n+   - topic:a\n+   - topic:b" },
            { key: "terms:kind:add", status: "created", version: "x2", diff: "+ - name: 種類" },
            { key: "terms:old-name:delete", status: "deleted", version: null, diff: "- - name: 旧称" },
          ],
          commit: null,
        }),
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole("button", { name: "差分確認" }));
  },
};

export const ValidationFailed: Story = {
  loaders: [withEdits(edits)],
  parameters: {
    initialPath: PANEL_PATH,
    msw: [
      ...listed(metadata),
      problem(422, {
        title: "EditsRejectedError",
        detail: "検査に合格しませんでした",
        errors: [{ key: "terms:kind:add", path: "description", reason: "空にできません" }],
      }),
    ],
  },
  play: commitFromPanel,
};

const CONFLICT_BRANCH = "project-index/conflict/20261123-103000-0a1b2c3";

/** 衝突して修正をブランチに残した 200 の応答 */
const conflicted = (script: Record<string, unknown> | null) =>
  http.post(COMMITS, () =>
    HttpResponse.json({
      applied: false,
      results: [],
      commit: null,
      conflict: {
        branch: CONFLICT_BRANCH,
        baseCommit: "00b7c00a9a63ce55977e39adde09ecf434f02a36",
        reasons: [{ key: "tags:n1:update", reason: "n1 のタグが、編集を始めた後のほかの変更で書き換わっています" }],
        script,
      },
    }),
  );

export const OtherItemChanged: Story = {
  loaders: [withEdits(edits.slice(0, 1))],
  parameters: {
    initialPath: PANEL_PATH,
    msw: [
      ...listed(metadata),
      http.post(COMMITS, () =>
        HttpResponse.json({
          applied: true,
          results: [{ key: "tags:n1:update", status: "updated", version: "e5f6a7", diff: "+   - topic:b" }],
          commit: { sha: "1b2c3d4e5f", branch: "develop" },
        }),
      ),
    ],
  },
  play: commitFromPanel,
};

export const ConflictKeptOnBranch: Story = {
  loaders: [withEdits(edits.slice(0, 2))],
  parameters: {
    initialPath: PANEL_PATH,
    msw: [
      ...listed(metadata),
      conflicted({ exitCode: 0, timedOut: false, prUrl: "https://github.com/shuhei1101/sample/pull/42", stderr: "" }),
    ],
  },
  play: commitFromPanel,
};

export const ConflictScriptFailed: Story = {
  loaders: [withEdits(edits.slice(0, 1))],
  parameters: {
    initialPath: PANEL_PATH,
    msw: [
      ...listed(metadata),
      conflicted({ exitCode: 1, timedOut: false, prUrl: null, stderr: "gh: authentication required" }),
    ],
  },
  play: commitFromPanel,
};

export const ConflictScriptNotConfigured: Story = {
  loaders: [withEdits(edits.slice(0, 1))],
  parameters: { initialPath: PANEL_PATH, msw: [...listed(metadata), conflicted(null)] },
  play: commitFromPanel,
};

export const BaseCommitUnusable: Story = {
  loaders: [withEdits(edits.slice(0, 1))],
  parameters: {
    initialPath: PANEL_PATH,
    msw: [
      ...listed(metadata),
      problem(409, {
        title: "BaseCommitUnusableError",
        detail: "編集を始めたときのコミット 00b7c00 が develop の履歴にありません",
        nextSteps: [],
      }),
    ],
  },
  play: commitFromPanel,
};

export const NotPermitted: Story = {
  loaders: [withEdits(edits.slice(0, 1))],
  parameters: {
    initialPath: PANEL_PATH,
    msw: [
      ...listed(metadata),
      problem(403, {
        title: "EditsRejectedError",
        detail: "直コミットを許可していない種類があります",
        nextSteps: ["project-index の端末の設定の sources[].direct_commit.write_api_kinds に種類を追加してください。"],
        errors: [{ key: "tags:n1:update", reason: "note は直コミットを許可していません" }],
      }),
    ],
  },
  play: commitFromPanel,
};

export const RemoteUnreachable: Story = {
  loaders: [withEdits(edits.slice(0, 1))],
  parameters: {
    initialPath: PANEL_PATH,
    msw: [
      ...listed(metadata),
      problem(502, { title: "EditsRejectedError", detail: "project-index が 502 を返却しました。git fetch に失敗しました" }),
    ],
  },
  play: commitFromPanel,
};

export const Loading: Story = {
  parameters: {
    msw: [
      http.get(METADATA, async () => {
        await delay("infinite");
        return HttpResponse.json(metadata);
      }),
    ],
  },
};

export const ProjectIndexUnreachable: Story = {
  parameters: {
    msw: [
      http.get(METADATA, () =>
        HttpResponse.json(
          {
            type: "about:blank",
            title: "ProjectIndexUnreachableError",
            status: 503,
            detail: "project-index（http://127.0.0.1:8786）に接続できませんでした。",
            nextSteps: [],
            projectIndex: {
              address: "http://127.0.0.1:8786",
              reason: "接続を拒否されました（Connection refused）",
              kind: "unreachable",
            },
          },
          { status: 503, headers: { "Content-Type": "application/problem+json" } },
        ),
      ),
    ],
  },
};

/** project-index が配信元を読み込み中 */
export const SourceLoading: Story = {
  parameters: { msw: [http.get(METADATA, sourceLoading)] },
};

export const EmptyKind: Story = {
  parameters: {
    msw: listed({
      ...metadata,
      kinds: metadata.kinds.map((item) => (item.id === "terms" ? { ...item, rows: [] } : item)),
    }),
  },
};

/** 行の値を押して編集を始めたとき。入力欄の入力位置が押した文字の位置に来る */
export const EditingCell: Story = {
  parameters: { msw: listed(metadata) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // 表のカスタム要素は、編集できるセルを押すと入力欄を開く
    await userEvent.click(await canvas.findByText("project-index.yaml を持つフォルダ 1 つ"));
  },
};

/** 画面設計の最大の長さ（コミットの説明の 200 文字）の 3 倍の 600 文字 */
const LONG_TEXT_LENGTH = 600;

const withTerms = (rows: MetadataKind["rows"]): MetadataResponse => ({
  ...metadata,
  kinds: metadata.kinds.map((item) => (item.id === "terms" ? { ...item, rows } : item)),
});

/** 表の行は件数の上限が無いため、多い場面は行 500 件 */
const MANY_COUNT = 500;

/** 長さが `length` の値（用語・別名・説明。別名は切れ目の無い文字）を持つ行 */
const longTerm = (length: number): MetadataKind["rows"][number] => ({
  id: `long-${"i".repeat(length)}`,
  docKind: "terms",
  docPath: "glossary.yaml",
  version: "d4e5f6",
  editable: true,
  values: {
    name: "長い用語".repeat(length / 4),
    aliases: ["a".repeat(length)],
    description: "説明の文".repeat(length / 4),
  },
});

/** `count` 行の用語 */
const manyTerms = (count: number): MetadataKind["rows"] =>
  Array.from({ length: count }, (_, index) => ({
    id: `term-${index + 1}`,
    docKind: "terms",
    docPath: "glossary.yaml",
    version: `v${index + 1}`,
    editable: true,
    values: { name: `用語 ${index + 1}`, aliases: [`term-${index + 1}`], description: `用語 ${index + 1} の説明` },
  }));

/** 長さの上限が無い値（用語・別名・説明）に 600 文字の値を入れる */
export const LongText: Story = {
  parameters: { msw: listed(withTerms([longTerm(LONG_TEXT_LENGTH), ...manyTerms(2)])) },
};

/** 用語集の行が 500 件 */
export const Many: Story = {
  parameters: { msw: listed(withTerms(manyTerms(MANY_COUNT))) },
};

/** 長い値と件数を多いの場面より多くする（値は 2 倍の 1200 文字、行は 600 件） */
export const OverLimit: Story = {
  parameters: { msw: listed(withTerms([longTerm(LONG_TEXT_LENGTH * 2), ...manyTerms(MANY_COUNT + 100)])) },
};

/** 選んでいる種類の行が 0 件 */
export const Empty: Story = {
  parameters: { ...EmptyKind.parameters },
};

const RULES_PATH = `${METADATA_PATH}?tab=rules`;
const RULES_PANEL_PATH = `${RULES_PATH}&panel=edits`;

/** 索引の直コミットを許可した配信元（索引の行は `rows`） */
const withRules = (rows: MetadataKind["rows"]): MetadataResponse => ({
  ...metadata,
  kinds: metadata.kinds.map((item) => (item.id === "rules" ? { ...item, canAdd: true, rows } : item)),
});

const ruleRow = (index: number, values: MetadataKind["rows"][number]["values"]): MetadataKind["rows"][number] => ({
  id: `rules.yaml#${String(index)}`,
  docKind: "rule_index",
  docPath: "rules.yaml",
  version: `r${String(index)}`,
  editable: true,
  values: { tools: [], args: "", ...values },
});

const rules = [
  ruleRow(0, { rule: "docs/rule/a.yaml", paths: ["**/*.py"] }),
  ruleRow(1, { rule: "docs/rule/b.yaml", paths: ["frontend/**/*.tsx", "frontend/**/*.css"], tools: ["Write"] }),
];

/** `count` 行の索引 */
const manyRules = (count: number): MetadataKind["rows"] =>
  Array.from({ length: count }, (_, index) =>
    ruleRow(index, { rule: `docs/rule/rule-${String(index + 1)}.yaml`, paths: [`src/part-${String(index + 1)}/**`] }),
  );

/** 索引の行を追加する変更 */
const ruleAdd = (rule: string, paths: string[]): PendingEdit => ({
  key: "rules:new-1:add",
  kind: "rules",
  op: "add",
  docId: "new-1",
  docKind: "rule_index",
  expectedVersion: null,
  docPath: null,
  values: { rule, paths },
  before: {},
  label: `rule-inject の索引: ${rule}`,
});

const openRuleAdd = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByRole("button", { name: "行追加" }));
  return canvas;
};

/** 索引の直コミットを許可した配信元の、索引の行 */
export const RulesEditable: Story = {
  parameters: { msw: listed(withRules(rules)), initialPath: RULES_PATH },
};

/** 索引の行の追加の入力（ID の入力欄を持たず、規約・適用するパス・ツールを入力する） */
export const RuleAddInput: Story = {
  parameters: { msw: listed(withRules(rules)), initialPath: RULES_PATH },
  play: async (context) => {
    const canvas = await openRuleAdd(context);
    await userEvent.type(canvas.getByRole("textbox", { name: "規約" }), "docs/rule/c.yaml");
    await userEvent.type(canvas.getByRole("textbox", { name: "適用するパス" }), "src/**/*.py, tests/**");
  },
};

/** 規約を入力せずに追加を押したとき */
export const RuleAddEmpty: Story = {
  parameters: { msw: listed(withRules(rules)), initialPath: RULES_PATH },
  play: async (context) => {
    const canvas = await openRuleAdd(context);
    await userEvent.click(canvas.getByRole("button", { name: "追加" }));
  },
};

/** 索引の行を追加する変更があり、レビュー中のパネルを開いたとき */
export const RulePendingAdd: Story = {
  loaders: [withEdits([ruleAdd("docs/rule/c.yaml", ["src/**/*.py", "tests/**"])])],
  parameters: { msw: listed(withRules(rules)), initialPath: RULES_PANEL_PATH },
};

/** 長さが `length` の値（切れ目の無い規約のパス・適用するパス）を持つ索引の行と、同じ長さの追加の変更 */
const longRule = (length: number) => ({
  rule: `docs/rule/${"r".repeat(length)}.yaml`,
  paths: [`src/${"p".repeat(length)}/**`],
});

/** 索引の長さの上限が無い値（規約・適用するパス）に 600 文字の値を入れる */
export const RulesLongText: Story = {
  loaders: [withEdits([ruleAdd(longRule(LONG_TEXT_LENGTH).rule, longRule(LONG_TEXT_LENGTH).paths)])],
  parameters: {
    msw: listed(withRules([ruleRow(0, longRule(LONG_TEXT_LENGTH)), ...rules.slice(1)])),
    initialPath: RULES_PANEL_PATH,
  },
};

/** 索引の行が 500 件 */
export const RulesMany: Story = {
  parameters: { msw: listed(withRules(manyRules(MANY_COUNT))), initialPath: RULES_PATH },
};

/** 索引の長い値と件数を多いの場面より多くする（値は 2 倍の 1200 文字、行は 601 件） */
export const RulesOverLimit: Story = {
  loaders: [withEdits([ruleAdd(longRule(LONG_TEXT_LENGTH * 2).rule, longRule(LONG_TEXT_LENGTH * 2).paths)])],
  parameters: {
    msw: listed(withRules([...manyRules(MANY_COUNT + 100), ruleRow(MANY_COUNT + 100, longRule(LONG_TEXT_LENGTH * 2))])),
    initialPath: RULES_PANEL_PATH,
  },
};

/** 索引の行が 0 件 */
export const RulesEmpty: Story = {
  parameters: { msw: listed(withRules([])), initialPath: RULES_PATH },
};
