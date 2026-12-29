import { notifications } from "@mantine/notifications";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { HttpResponse, http } from "msw";
import { userEvent, within } from "storybook/test";

import { PendingPanel } from "@/shared/components/pending-panel/pending-panel";
import { toast } from "@/shared/lib/toast";
import { type PendingEdit, usePendingEditsStore } from "@/shared/stores/pending-edits-store";

const COMMITS = "*/_api/sources/sample/commits";
const PROBLEM_HEADERS = { "Content-Type": "application/problem+json" };

const tagEdit: PendingEdit = {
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
};

const termAdd: PendingEdit = {
  key: "terms:kind:add",
  kind: "terms",
  op: "add",
  docId: "kind",
  docKind: "terms",
  expectedVersion: null,
  docPath: null,
  values: { name: "種類", description: "文書の行の ID" },
  before: {},
  label: "用語集: 種類",
};

const termDelete: PendingEdit = {
  key: "terms:old-name:delete",
  kind: "terms",
  op: "delete",
  docId: "old-name",
  docKind: "terms",
  expectedVersion: "b2c3d4",
  docPath: "glossary.yaml",
  values: {},
  before: {},
  label: "用語集: 旧名",
};

type BodyEdit = { path: string; label: string; before: string; value: string; docPath?: string };

const bodyEdit = ({ path, label, before, value, docPath = "notes/n1.yaml" }: BodyEdit): PendingEdit => ({
  key: `body:${docPath}:${path}`,
  kind: "body",
  op: "update",
  docId: docPath,
  docKind: "note",
  expectedVersion: "c3d4e5",
  docPath,
  values: { [path]: value },
  before: { [path]: before },
  label: `${label}（${docPath}）`,
});

const summaryEdit = bodyEdit({ path: "summary", label: "概要", before: "概要", value: "修正後の概要" });
const fileEdit = bodyEdit({
  path: "@file",
  label: "ファイル全体",
  before: "title: n2\nsummary: 概要\n",
  value: "title: n2\nsummary: 修正後\n",
  docPath: "notes/n2.yaml",
});

/** 配信元 sample の編集中の変更を入れる */
const withEdits = (edits: PendingEdit[]) => () => {
  usePendingEditsStore.setState({
    bySource: { sample: edits },
    baseCommitBySource: edits.length === 0 ? {} : { sample: "00b7c00" },
  });
};

/** パネルのコミットから確認のダイアログを経てコミットする */
const commitFromPanel = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const canvas = within(canvasElement.ownerDocument.body);
  await userEvent.click(await canvas.findByRole("button", { name: "コミット" }));
  await userEvent.type(await canvas.findByRole("textbox", { name: /^コミットの説明/ }), "概要を修正する");
  const dialog = await canvas.findByRole("dialog", { name: /コミット/ });
  await userEvent.click(within(dialog).getByRole("button", { name: "コミット" }));
};

type FailedReply = { title: string; status: number; detail: string; nextSteps?: string[]; outcomeUnknown?: true };

/** 差分確認と直コミットが失敗した応答 */
const commitsFailed = ({ nextSteps = [], ...reply }: FailedReply) =>
  http.post(COMMITS, () =>
    HttpResponse.json(
      { type: "about:blank", nextSteps, ...reply },
      { status: reply.status, headers: PROBLEM_HEADERS },
    ),
  );

/** 差分確認を押す */
const checkDiff = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const canvas = within(canvasElement.ownerDocument.body);
  await userEvent.click(await canvas.findByRole("button", { name: "差分確認" }));
};

const RELOAD_STEP = "メタデータを再読み込みし、変更が反映されたかを確認してください。";

const meta = {
  title: "Layout/PendingPanel",
  component: PendingPanel,
  args: { source: "sample", branch: "develop", open: true, onOpenChange: () => {}, onLocate: () => {} },
} satisfies Meta<typeof PendingPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** メタデータの変更 3 件（タグの修正・用語の追加・用語の削除） */
export const MetadataEdits: Story = { beforeEach: withEdits([tagEdit, termAdd, termDelete]) };

/** 文書の本文の変更（項目のパスの修正・ファイル全体の編集）とメタデータの変更が並ぶ */
export const BodyEdits: Story = { beforeEach: withEdits([tagEdit, summaryEdit, fileEdit]) };

/** 差分確認を押した後。変更ごとに差分を出す */
export const DryRunDiff: Story = {
  beforeEach: withEdits([tagEdit, summaryEdit]),
  parameters: {
    msw: {
      handlers: [
        http.post(COMMITS, () =>
          HttpResponse.json({
            applied: false,
            results: [
              { key: tagEdit.key, status: "updated", version: "v2", diff: "   tags:\n     - name: topic:a\n+    - name: topic:b" },
              { key: summaryEdit.key, status: "updated", version: "v2", diff: "-summary: 概要\n+summary: 修正後の概要" },
            ],
            commit: null,
          }),
        ),
      ],
    },
  },
  play: checkDiff,
};

/** 差分確認で本文の変更が検査に合格しない。その変更の行に違反した項目のパスと理由を出す */
export const BodyEditInvalid: Story = {
  beforeEach: withEdits([summaryEdit]),
  parameters: {
    msw: {
      handlers: [
        http.post(COMMITS, () =>
          HttpResponse.json(
            {
              type: "about:blank",
              title: "EditsRejectedError",
              status: 422,
              detail: "検査に合格しませんでした",
              errors: [{ key: summaryEdit.key, path: "summary", reason: "1 文字以上の文字列にしてください" }],
            },
            { status: 422, headers: PROBLEM_HEADERS },
          ),
        ),
      ],
    },
  },
  play: checkDiff,
};

/** コミットで衝突し、修正を残したブランチ・PR の URL・衝突した理由を出す */
export const Conflict: Story = {
  beforeEach: withEdits([tagEdit, summaryEdit]),
  parameters: {
    msw: {
      handlers: [
        http.post(COMMITS, () =>
          HttpResponse.json({
            applied: false,
            results: [],
            commit: null,
            conflict: {
              branch: "project-index/conflict/20261127-101500-00b7c00",
              baseCommit: "00b7c00",
              reasons: [{ key: summaryEdit.key, reason: "summary はほかの変更で変わっています" }],
              script: { exitCode: 0, timedOut: false, prUrl: "https://github.com/o/r/pull/9", stderr: "" },
            },
          }),
        ),
      ],
    },
  },
  play: commitFromPanel,
};

/** コミットの送信後に project-index との接続が切れた */
export const CommitDisconnected: Story = {
  beforeEach: withEdits([summaryEdit]),
  parameters: {
    msw: [
      commitsFailed({
        title: "ProjectIndexUnreachableError",
        status: 503,
        detail:
          "project-index との接続が切れたため、コミットされたかが分かりません。通信に失敗しました（ReadError）",
        nextSteps: [RELOAD_STEP],
        outcomeUnknown: true,
      }),
    ],
  },
  play: commitFromPanel,
};

const sourceLoading = commitsFailed({
  title: "ProjectIndexUnreachableError",
  status: 503,
  detail: "project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。",
});

/** コミットで、project-index が配信元を読み込み中 */
export const CommitSourceLoading: Story = {
  beforeEach: withEdits([summaryEdit]),
  parameters: { msw: [sourceLoading] },
  play: commitFromPanel,
};

/** 差分確認で、project-index が配信元を読み込み中 */
export const DryRunSourceLoading: Story = {
  beforeEach: withEdits([summaryEdit]),
  parameters: { msw: [sourceLoading] },
  play: checkDiff,
};

/** コミットの失敗。リモートの失敗の理由が長く、切れ目の無いパスと URL を含む */
export const CommitFailedLongDetail: Story = {
  beforeEach: withEdits([summaryEdit]),
  parameters: {
    msw: [
      commitsFailed({
        title: "EditsRejectedError",
        status: 502,
        detail: `project-index が 502 を返却しました。git fetch に失敗しました: fatal: unable to access 'https://github.com/${"very-long-organization-name/".repeat(3)}repository.git/': Could not resolve host: github.com（/home/user/repo/${"nested-folder/".repeat(8)}project-index.yaml）`,
      }),
    ],
  },
  play: commitFromPanel,
};

const baseCommitUnusable = commitsFailed({
  title: "BaseCommitUnusableError",
  status: 409,
  detail: "編集を始めたときのコミットがありません（not_ancestor）",
});

/** 編集を始めたときのコミットを使えない。「最新の内容で続ける」を出す */
export const BaseCommitUnusable: Story = {
  beforeEach: withEdits([summaryEdit]),
  parameters: { msw: [baseCommitUnusable] },
  play: commitFromPanel,
};

/** 「最新の内容で続ける」の再取得の失敗 */
export const RestartFailed: Story = {
  beforeEach: withEdits([tagEdit]),
  parameters: {
    msw: [
      baseCommitUnusable,
      http.get("*/_api/sources/sample/metadata", () =>
        HttpResponse.json(
          {
            type: "about:blank",
            title: "ProjectIndexUnreachableError",
            status: 503,
            detail:
              "project-index（http://127.0.0.1:8786）に接続できませんでした。接続を拒否されました（Connection refused）",
            nextSteps: [],
          },
          { status: 503, headers: PROBLEM_HEADERS },
        ),
      ),
    ],
  },
  play: async (context) => {
    await commitFromPanel(context);
    const canvas = within(context.canvasElement.ownerDocument.body);
    await userEvent.click(await canvas.findByRole("button", { name: "最新の内容で続ける" }));
    await canvas.findByText("最新の内容を取得できませんでした");
  },
};

/** パネルを開いたまま、エラーの通知が残る。狭い幅ではパネルの上に出し、ボタンを隠さない */
export const ErrorToastOverPanel: Story = {
  beforeEach: () => {
    notifications.clean();
    withEdits([tagEdit, summaryEdit])();
  },
  play: async ({ canvasElement }) => {
    await within(canvasElement.ownerDocument.body).findByRole("button", { name: "差分確認" });
    toast.error("列の表示を保存できませんでした。");
  },
};

/** 変更の件数が多く、末尾までスクロールしたボタンの行に、残ったエラーの通知が重ならない */
export const ErrorToastManyEdits: Story = {
  beforeEach: () => {
    notifications.clean();
    withEdits(
      Array.from({ length: 15 }, (_, index) => ({
        ...tagEdit,
        key: `tags:n${String(index + 1)}:update`,
        docId: `n${String(index + 1)}`,
        label: `タグ: n${String(index + 1)}`,
      })),
    )();
  },
  play: async ({ canvasElement }) => {
    const commit = await within(canvasElement.ownerDocument.body).findByRole("button", { name: "コミット" });
    commit.scrollIntoView({ block: "end" });
    toast.error("列の表示を保存できませんでした。");
  },
};

/** 編集中の変更が 0 件 */
export const Empty: Story = { beforeEach: withEdits([]) };

/** 長い項目の名前と文書のパスの本文の変更。行を折り返し、パネルの幅を超えない */
export const LongLabels: Story = {
  beforeEach: withEdits([
    bodyEdit({
      path: "#items[書き込みの-api-から直コミットできる種類].body",
      label: "書き込みの API から直コミットできる種類 の 本文",
      before: "短い",
      value: "書き込みの API から直コミットできる種類の一覧に無い種類は、文書の画面に編集のボタンを出さない",
      docPath: "docs/interface/very/long/folder/name/for/the/document/IF-155-10.yaml",
    }),
  ]),
};

/** 幅 48rem 未満の場所で、下から出す */
export const Narrow: Story = {
  beforeEach: withEdits([tagEdit, summaryEdit]),
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
