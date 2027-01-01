import { QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test, vi } from "vitest";

import { ConfirmDialogProvider } from "@/shared/components/confirm-dialog";
import { PendingPanel } from "@/shared/components/pending-panel/pending-panel";
import { type PendingEdit, usePendingEditsStore } from "@/shared/stores/pending-edits-store";
import { clickOutside, nextTask, waitForClosed } from "@tests/helpers/dialog";
import { PROBLEM_HEADERS, metadataResponse, problem } from "@tests/helpers/fixtures";
import { server } from "@tests/helpers/msw-server";
import { createTestQueryClient, renderWithTheme } from "@tests/helpers/render";

const edit = (docId: string): PendingEdit => ({
  key: `tags:${docId}:update`,
  kind: "tags",
  op: "update",
  docId,
  docKind: "note",
  expectedVersion: `v-${docId}`,
  docPath: `notes/${docId}.yaml`,
  values: { tags: ["topic:b"] },
  before: { tags: ["topic:a"] },
  label: `タグ: ${docId}`,
});

const panel = (onLocate: (edit: PendingEdit) => void = () => {}) => (
  <PendingPanel source="sample" branch="develop" open onOpenChange={() => {}} onLocate={onLocate} />
);

/** 画面と同じく、パネルの外側に確認のダイアログの Provider を配置する。`show(false)` はパネルを描画から除く */
const renderPanel = (onLocate?: (edit: PendingEdit) => void) => {
  const client = createTestQueryClient();
  const ui = (shown: boolean) => (
    <QueryClientProvider client={client}>
      <ConfirmDialogProvider>{shown && panel(onLocate)}</ConfirmDialogProvider>
    </QueryClientProvider>
  );
  const view = renderWithTheme(ui(true));
  return { show: (shown: boolean) => { view.rerender(ui(shown)); } };
};

beforeEach(() => {
  usePendingEditsStore.setState({
    bySource: { sample: [edit("n1"), edit("n2")] },
    baseCommitBySource: { sample: "aaa1111" },
  });
});

// 「差分確認」を押すと、変更ごとの差分を出し、編集中の変更を残す（正常系）
test("test_pending_panel_when_dry_run", async () => {
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json({
        applied: false,
        results: [
          { key: "tags:n1:update", status: "updated", version: "v2", diff: "+   - topic:b n1" },
          { key: "tags:n2:update", status: "updated", version: "v3", diff: "+   - topic:b n2" },
        ],
        commit: null,
      }),
    ),
  );
  renderPanel();

  await userEvent.click(screen.getByRole("button", { name: "差分確認" }));

  expect(await screen.findByText(/topic:b n1/)).toBeInTheDocument();
  expect(screen.getByText(/topic:b n2/)).toBeInTheDocument();
  expect(usePendingEditsStore.getState().bySource["sample"]).toHaveLength(2);
});

// 検査に合格しない場合、変更ごとの理由と「再試行」を出し、編集中の変更が残る旨を出す（異常系）
test("test_pending_panel_when_rejected", async () => {
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json(
        problem(422, {
          title: "検査に合格しませんでした",
          errors: [{ key: "tags:n2:update", path: "tags", reason: "使用できないタグです" }],
        }),
        { status: 422, headers: PROBLEM_HEADERS },
      ),
    ),
  );
  renderPanel();

  await userEvent.click(screen.getByRole("button", { name: "コミット" }));
  const dialog = await screen.findByRole("dialog", { name: "コミットしますか?" });
  await userEvent.type(within(dialog).getByRole("textbox", { name: /^コミットの説明/ }), "タグを修正する");
  await userEvent.click(within(dialog).getByRole("button", { name: "コミット" }));

  expect(await screen.findByText("tags: 使用できないタグです")).toBeInTheDocument();
  expect(screen.getByText("コミットできませんでした")).toBeInTheDocument();
  expect(screen.getByText(/変更ごとの理由を確認してください。/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "再試行" })).toBeInTheDocument();
  expect(screen.getByText(/編集中の変更はそのままです。/)).toBeInTheDocument();
});

// コミットの説明が空の場合、「コミット」を無効にし、送信しない（正常系）
test("test_pending_panel_when_message_empty", async () => {
  const post = vi.fn(() => HttpResponse.json({ applied: true, results: [], commit: null }));
  server.use(http.post("/_api/sources/sample/commits", post));
  renderPanel();

  await userEvent.click(screen.getByRole("button", { name: "コミット" }));
  const dialog = await screen.findByRole("dialog", { name: "コミットしますか?" });
  const confirm = within(dialog).getByRole("button", { name: "コミット" });
  await userEvent.click(confirm);

  expect(confirm).toBeDisabled();
  expect(post).not.toHaveBeenCalled();
});

const BRANCH = "project-index/conflict/20261123-103000-aaa1111";

const conflicted = (script: Record<string, unknown> | null) => ({
  applied: false,
  results: [],
  commit: null,
  conflict: {
    branch: BRANCH,
    baseCommit: "aaa1111aaa1111aaa1111aaa1111aaa1111aaa1",
    reasons: [{ key: "tags:n1:update", reason: "tags が変わっています" }],
    script,
  },
});

const commitWith = async (message = "タグを修正する") => {
  await userEvent.click(screen.getByRole("button", { name: "コミット" }));
  const dialog = await screen.findByRole("dialog", { name: "コミットしますか?" });
  await userEvent.type(within(dialog).getByRole("textbox", { name: /^コミットの説明/ }), message);
  await userEvent.click(within(dialog).getByRole("button", { name: "コミット" }));
};

// コミットが衝突した場合、ブランチ・PR へのリンク・理由を出し、編集中の変更を空にする（異常系）
test("test_pending_panel_when_conflict", async () => {
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json(conflicted({ exitCode: 0, timedOut: false, prUrl: "https://github.com/o/r/pull/9", stderr: "" })),
    ),
  );
  renderPanel();

  await commitWith();

  expect(await screen.findByText("ほかの変更と衝突したため、修正をブランチに残しました")).toBeInTheDocument();
  expect(screen.getByText(new RegExp(BRANCH))).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "PR を開く" })).toHaveAttribute("href", "https://github.com/o/r/pull/9");
  expect(screen.getByText("タグ: n1")).toBeInTheDocument();
  expect(screen.getByText("タグ: n2")).toBeInTheDocument();
  expect(screen.getByText("tags が変わっています")).toBeInTheDocument();
  expect(usePendingEditsStore.getState().bySource["sample"] ?? []).toHaveLength(0);
});

// 衝突の後のスクリプトが失敗した場合、終了コードとエラー出力を出し、PR へのリンクを出さない（異常系）
test("test_pending_panel_when_conflict_script_failed", async () => {
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json(conflicted({ exitCode: 1, timedOut: false, prUrl: null, stderr: "authentication required" })),
    ),
  );
  renderPanel();

  await commitWith();

  expect(await screen.findByText("衝突したときのスクリプトが失敗しました（終了コード 1）。")).toBeInTheDocument();
  expect(screen.getByText("authentication required")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "PR を開く" })).toBeNull();
});

// 衝突の後のスクリプトが登録されていない場合、PR を作成していない旨を出す（異常系）
test("test_pending_panel_when_conflict_script_not_configured", async () => {
  server.use(http.post("/_api/sources/sample/commits", () => HttpResponse.json(conflicted(null))));
  renderPanel();

  await commitWith();

  expect(await screen.findByText(/衝突したときのスクリプトが登録されていないため、PR は作成していません。/)).toBeInTheDocument();
});

// 差分確認で衝突を検出した場合、コミットすると衝突する旨と理由を出し、編集中の変更を残す（異常系）
test("test_pending_panel_when_dry_run_conflict", async () => {
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json({ ...conflicted(null), conflict: { ...conflicted(null).conflict, branch: null } }),
    ),
  );
  renderPanel();

  await userEvent.click(screen.getByRole("button", { name: "差分確認" }));

  expect(await screen.findByText("コミットすると、ほかの変更と衝突して修正がブランチに残ります")).toBeInTheDocument();
  expect(screen.getByText("tags が変わっています")).toBeInTheDocument();
  expect(usePendingEditsStore.getState().bySource["sample"]).toHaveLength(2);
});

// 基準のコミットを使用できない場合、「最新の内容で続ける」を押すと、変更を残して基準のコミットを更新する（異常系）
test("test_pending_panel_when_base_commit_unusable", async () => {
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json(problem(409, { title: "BaseCommitUnusableError", detail: "not_ancestor" }), {
        status: 409,
        headers: PROBLEM_HEADERS,
      }),
    ),
    http.get("/_api/sources/sample/metadata", () => {
      const latest = metadataResponse();
      return HttpResponse.json({
        ...latest,
        baseCommit: "ccc3333",
        kinds: latest.kinds.map((kind) =>
          kind.id === "tags"
            ? { ...kind, rows: [{ ...(kind.rows[0] as object | undefined), id: "n1", values: { tags: ["topic:a"] } }, { ...(kind.rows[0] as object | undefined), id: "n2", values: { tags: ["topic:a"] } }] }
            : kind,
        ),
      });
    }),
  );
  renderPanel();

  await commitWith();
  const restart = await screen.findByRole("button", { name: "最新の内容で続ける" });
  await userEvent.click(restart);

  await waitFor(() => expect(usePendingEditsStore.getState().baseCommitBySource["sample"]).toBe("ccc3333"));
  expect(screen.queryByText("BaseCommitUnusableError")).toBeNull();
  expect(usePendingEditsStore.getState().bySource["sample"]).toHaveLength(2);
});

// 最新の内容で続ける際に値が食い違う変更がある場合、その変更のみを取り消し、取り消したことを出す（異常系）
test("test_pending_panel_when_restart_dropped", async () => {
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json(problem(409, { title: "BaseCommitUnusableError", detail: "not_ancestor" }), {
        status: 409,
        headers: PROBLEM_HEADERS,
      }),
    ),
    http.get("/_api/sources/sample/metadata", () => {
      const latest = metadataResponse();
      return HttpResponse.json({
        ...latest,
        baseCommit: "ccc3333",
        kinds: latest.kinds.map((kind) =>
          kind.id === "tags"
            ? { ...kind, rows: [{ ...(kind.rows[0] as object | undefined), id: "n1", values: { tags: ["topic:x"] } }, { ...(kind.rows[0] as object | undefined), id: "n2", values: { tags: ["topic:a"] } }] }
            : kind,
        ),
      });
    }),
  );
  renderPanel();

  await commitWith();
  await userEvent.click(await screen.findByRole("button", { name: "最新の内容で続ける" }));

  expect(await screen.findByText("最新の内容と食い違うため、次の変更を取り消しました")).toBeInTheDocument();
  expect(screen.getByText("タグ: n1")).toBeInTheDocument();
  expect((usePendingEditsStore.getState().bySource["sample"] ?? []).map((item) => item.key)).toEqual(["tags:n2:update"]);
});

// 本文の変更は修正前後の値を、ファイル全体の変更は差分確認の案内を出し、押した変更を通知する（正常系）
test("test_pending_panel_when_body", async () => {
  const onLocate = vi.fn();
  const body = (path: string, before: string, value: string): PendingEdit => ({
    key: `body:n1:${path}`,
    kind: "body",
    op: "update",
    docId: "n1",
    docKind: "note",
    expectedVersion: "v-n1",
    docPath: "notes/n1.yaml",
    values: { [path]: value },
    before: { [path]: before },
    label: `${path}（notes/n1.yaml）`,
  });
  usePendingEditsStore.setState({
    bySource: { sample: [edit("n1"), body("summary", "概要", "修正後の概要"), body("@file", "title: n1\n", "title: n2\n")] },
    baseCommitBySource: { sample: "aaa1111" },
  });
  renderPanel(onLocate);

  await userEvent.click(screen.getByText("summary（notes/n1.yaml）"));

  expect(screen.getByText("概要 → 修正後の概要")).toBeInTheDocument();
  expect(screen.getByText("差分確認で表示します")).toBeInTheDocument();
  expect(screen.getByText("タグ: n1")).toBeInTheDocument();
  expect(onLocate).toHaveBeenCalledWith(expect.objectContaining({ key: "body:n1:summary" }));
});

const COMMIT_TITLE = "コミットしますか?";
const DISCARD_TITLE = "入力した内容を破棄して閉じますか?";

const openCommitConfirm = async (name = "コミット") => {
  await userEvent.click(screen.getByRole("button", { name }));
  return screen.findByRole("dialog", { name: COMMIT_TITLE });
};

const messageInput = (dialog: HTMLElement) => within(dialog).getByRole("textbox", { name: /^コミットの説明/ });

// コミットの確認を開くと、空の必須の入力欄にフォーカスし、入力するとコミットできる旨を出す（正常系）
test("test_commit_confirm", async () => {
  renderPanel();

  const dialog = await openCommitConfirm();

  const input = within(dialog).getByRole("textbox", { name: /^コミットの説明/ });
  expect(input).toHaveValue("");
  expect(input).toHaveAttribute("aria-required", "true");
  expect(document.querySelector(`label[for="${input.id}"]`)).toHaveTextContent("コミットの説明 *");
  expect(within(dialog).getByText("コミットの説明を入力するとコミットできます。")).toBeInTheDocument();
  await waitFor(() => expect(input).toHaveFocus());
});

// 説明が空か空白のみの場合、外側をクリックすると、破棄を確認せずに閉じる（正常系）
test("test_commit_confirm_when_outside_click", async () => {
  renderPanel();

  for (const message of ["", "  "]) {
    const dialog = await openCommitConfirm();
    if (message !== "") await userEvent.type(messageInput(dialog), message);
    await clickOutside(dialog);
    await waitForClosed(COMMIT_TITLE);
    await nextTask();
    expect(screen.queryByRole("dialog", { name: DISCARD_TITLE })).not.toBeInTheDocument();
  }
});

// 説明の入力後に外側のクリック・Esc・「閉じる」・「キャンセル」で破棄を確認し、取り消すと説明を残す（正常系）
test("test_commit_confirm_when_discard_cancelled", async () => {
  renderPanel();
  const dialog = await openCommitConfirm();
  await userEvent.type(messageInput(dialog), "タグを修正する");
  const operations = [
    () => clickOutside(dialog),
    () => userEvent.keyboard("{Escape}"),
    () => userEvent.click(within(dialog).getByRole("button", { name: "閉じる" })),
    () => userEvent.click(within(dialog).getByRole("button", { name: "キャンセル" })),
  ];

  for (const operate of operations) {
    await operate();
    const confirm = await screen.findByRole("dialog", { name: DISCARD_TITLE });
    expect(confirm).toHaveTextContent("入力したコミットの説明は保存されません。編集中の変更はそのまま残ります。");
    expect(within(confirm).getByRole("button", { name: "破棄して閉じる" })).toBeInTheDocument();
    await userEvent.click(within(confirm).getByRole("button", { name: "キャンセル" }));
    await waitForClosed(DISCARD_TITLE);
    expect(messageInput(screen.getByRole("dialog", { name: COMMIT_TITLE }))).toHaveValue("タグを修正する");
  }
});

/** 説明を入力してから外側をクリックし、破棄の確認を開く */
const openDiscardConfirm = async () => {
  const dialog = await openCommitConfirm();
  await userEvent.type(messageInput(dialog), "タグを修正する");
  await clickOutside(dialog);
  return screen.findByRole("dialog", { name: DISCARD_TITLE });
};

// 破棄して閉じた後と、コミットに失敗した後に再度開くと、説明を空にする（正常系）
test("test_commit_confirm_when_reopened", async () => {
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json(problem(422, { title: "検査に合格しませんでした" }), { status: 422, headers: PROBLEM_HEADERS }),
    ),
  );
  renderPanel();

  // 破棄して閉じた場合
  await openDiscardConfirm();
  await userEvent.click(screen.getByRole("button", { name: "破棄して閉じる" }));
  await waitForClosed(COMMIT_TITLE);
  const reopened = await openCommitConfirm();
  expect(messageInput(reopened)).toHaveValue("");

  // コミットが失敗した場合
  await userEvent.type(messageInput(reopened), "タグを修正する");
  await userEvent.click(within(reopened).getByRole("button", { name: "コミット" }));
  await screen.findByRole("button", { name: "再試行" });
  expect(messageInput(await openCommitConfirm("再試行"))).toHaveValue("");
  expect(usePendingEditsStore.getState().bySource["sample"]).toHaveLength(2);
});

// 破棄を確定すると、2 つのダイアログを閉じ、「コミット」にフォーカスを戻す（正常系）
test("test_commit_confirm_when_discard_confirmed", async () => {
  renderPanel();
  await openDiscardConfirm();

  await userEvent.click(screen.getByRole("button", { name: "破棄して閉じる" }));

  await waitForClosed(DISCARD_TITLE);
  await waitForClosed(COMMIT_TITLE);
  await waitFor(() => expect(screen.getByRole("button", { name: "コミット" })).toHaveFocus());
});

// パネルをアンマウントすると、破棄の確認を閉じる（正常系）
test("test_commit_confirm_when_unmounted", async () => {
  const { show } = renderPanel();
  await openDiscardConfirm();

  show(false);

  await waitForClosed(DISCARD_TITLE);
});

const NO_RESPONSE = "サーバーから応答がありませんでした";
const COMMIT_UNKNOWN = /コミットされたかが分かりません。/;

// 応答が無い場合の説明を操作ごとに分ける（異常系）
test.each([
  [
    "差分確認",
    async () => {
      await userEvent.click(screen.getByRole("button", { name: "差分確認" }));
    },
    0,
  ],
  ["コミット", () => commitWith(), 1],
])("test_pending_panel_when_no_response: %s", async (_name, send, unknown) => {
  // 準備
  server.use(http.post("/_api/sources/sample/commits", () => HttpResponse.error()));
  renderPanel();

  // 実行
  await send();

  // 検証
  expect(await screen.findByText(NO_RESPONSE)).toBeInTheDocument();
  expect(screen.getByText(/サーバーとの通信に失敗しました。/)).toBeInTheDocument();
  expect(screen.getByText("編集中の変更はそのままです。")).toBeInTheDocument();
  expect(screen.queryAllByText(COMMIT_UNKNOWN)).toHaveLength(unknown);
});

// 最新の内容で続ける操作の応答が無い（異常系）
test("test_pending_panel_when_restart_no_response", async () => {
  // 準備
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json(problem(409, { title: "BaseCommitUnusableError", detail: "not_ancestor" }), {
        status: 409,
        headers: PROBLEM_HEADERS,
      }),
    ),
    http.get("/_api/sources/sample/metadata", () => HttpResponse.error()),
  );
  renderPanel();
  await commitWith();

  // 実行
  await userEvent.click(await screen.findByRole("button", { name: "最新の内容で続ける" }));

  // 検証
  expect(await screen.findByText(NO_RESPONSE)).toBeInTheDocument();
  expect(screen.queryByText(COMMIT_UNKNOWN)).toBeNull();
  expect(usePendingEditsStore.getState().bySource["sample"]).toHaveLength(2);
});

// 見出しを操作ごとに分ける（異常系）
test.each([
  [
    "差分確認",
    async () => {
      await userEvent.click(screen.getByRole("button", { name: "差分確認" }));
    },
    "差分を確認できませんでした",
  ],
  ["コミット", () => commitWith(), "コミットできませんでした"],
])("test_pending_panel_when_failed: %s", async (_name, send, title) => {
  // 準備
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json(problem(502, { title: "EditsRejectedError", detail: "project-index の失敗の理由" }), {
        status: 502,
        headers: PROBLEM_HEADERS,
      }),
    ),
  );
  renderPanel();

  // 実行
  await send();

  // 検証
  expect(await screen.findByText(title)).toBeInTheDocument();
  expect(screen.getByText(/project-index の失敗の理由/)).toBeInTheDocument();
  expect(screen.queryByText(/EditsRejectedError/)).toBeNull();
});

// コミットされたかが分からない（異常系）
test("test_pending_panel_when_outcome_unknown", async () => {
  // 準備
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json(
        problem(503, { detail: "接続が切れました。", nextSteps: ["再読み込みしてください。"], outcomeUnknown: true }),
        { status: 503, headers: PROBLEM_HEADERS },
      ),
    ),
  );
  renderPanel();

  // 実行
  await commitWith();

  // 検証
  expect(await screen.findByText("コミットされたかを確認できませんでした")).toBeInTheDocument();
  expect(screen.getByText(/接続が切れました。/)).toBeInTheDocument();
  expect(screen.getByText(/再読み込みしてください。/)).toBeInTheDocument();
});

// 最新の内容で続ける操作の失敗（異常系）
test("test_pending_panel_when_restart_failed", async () => {
  // 準備
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json(problem(409, { title: "BaseCommitUnusableError", detail: "not_ancestor" }), {
        status: 409,
        headers: PROBLEM_HEADERS,
      }),
    ),
    http.get("/_api/sources/sample/metadata", () =>
      HttpResponse.json(problem(503), { status: 503, headers: PROBLEM_HEADERS }),
    ),
  );
  renderPanel();
  await commitWith();

  // 実行
  await userEvent.click(await screen.findByRole("button", { name: "最新の内容で続ける" }));

  // 検証
  expect(await screen.findByText("最新の内容を取得できませんでした")).toBeInTheDocument();
  expect(usePendingEditsStore.getState().bySource["sample"]).toHaveLength(2);
});

/** 直コミットの応答。差分確認は変更ごとの差分を、コミットは作ったコミットを返却する */
const committed = (dryRun: boolean) => ({
  applied: !dryRun,
  results: [
    { key: "tags:n1:update", status: "updated", version: "v2", diff: "+   - topic:b n1" },
    { key: "tags:n2:update", status: "updated", version: "v3", diff: "+   - topic:b n2" },
  ],
  commit: dryRun ? null : { branch: "develop", sha: "bbb2222bbb2222bbb2222bbb2222bbb2222bbb2" },
});

const clickDryRun = async () => {
  await userEvent.click(screen.getByRole("button", { name: "差分確認" }));
};

/** 409 の後に最新の内容で続け、最新の値と食い違う n1 の変更を取り消す */
const restartWithDropped = async () => {
  await commitWith();
  await userEvent.click(await screen.findByRole("button", { name: "最新の内容で続ける" }));
};

const changedMetadata = () => {
  const latest = metadataResponse();
  return {
    ...latest,
    kinds: latest.kinds.map((kind) =>
      kind.id === "tags"
        ? {
            ...kind,
            rows: ["topic:x", "topic:a"].map((tag, index) => ({
              ...(kind.rows[0] as object | undefined),
              id: `n${String(index + 1)}`,
              values: { tags: [tag] },
            })),
          }
        : kind,
    ),
  };
};

// 結果を、先に配置した読み上げの要素の中に追加する（正常系）
test.each([
  {
    name: "コミットの成功",
    respond: () => HttpResponse.json(committed(false)),
    operate: () => commitWith(),
    texts: ["develop にコミットしました（bbb2222）"],
  },
  {
    name: "衝突の結果",
    respond: () => HttpResponse.json(conflicted(null)),
    operate: () => commitWith(),
    texts: ["ほかの変更と衝突したため、修正をブランチに残しました", BRANCH, "タグ: n2", "tags が変わっています"],
  },
  {
    name: "取り消した変更",
    respond: () =>
      HttpResponse.json(problem(409, { title: "BaseCommitUnusableError", detail: "not_ancestor" }), {
        status: 409,
        headers: PROBLEM_HEADERS,
      }),
    operate: restartWithDropped,
    texts: ["最新の内容と食い違うため、次の変更を取り消しました", "タグ: n1", "最新の値を確認して、もう一度編集してください。"],
  },
])("test_pending_panel_when_result_announced: $name", async ({ respond, operate, texts }) => {
  // 準備
  server.use(
    http.post("/_api/sources/sample/commits", respond),
    http.get("/_api/sources/sample/metadata", () => HttpResponse.json(changedMetadata())),
  );
  renderPanel();
  const status = screen.getByRole("status");
  expect(status).toBeEmptyDOMElement();

  // 実行
  await operate();

  // 検証
  const result = await within(status).findByRole("group");
  for (const text of texts) expect(result).toHaveTextContent(text);
  expect(screen.getByRole("status")).toBe(status);
});

// 衝突の無い差分確認の結果を、画面に表示しない文で読み上げる（正常系）
test("test_pending_panel_when_diff_announced", async () => {
  // 準備
  server.use(http.post("/_api/sources/sample/commits", () => HttpResponse.json(committed(true))));
  renderPanel();
  const status = screen.getByRole("status");

  // 実行
  await clickDryRun();
  const message = await within(status).findByText("2 件の変更の差分を表示しました");
  await userEvent.click(screen.getByRole("button", { name: "タグ: n1 を元に戻す" }));

  // 検証
  await waitFor(() => { expect(screen.queryByText("タグ: n1")).toBeNull(); });
  expect(within(status).getByText("2 件の変更の差分を表示しました")).toBe(message);
});

// 同じ文の結果が続いた場合も読み上げる（正常系）
test("test_pending_panel_when_same_result_repeated", async () => {
  // 準備
  server.use(http.post("/_api/sources/sample/commits", () => HttpResponse.json(committed(true))));
  renderPanel();
  const status = screen.getByRole("status");
  await clickDryRun();
  const first = await within(status).findByText("2 件の変更の差分を表示しました");

  // 実行
  await clickDryRun();

  // 検証
  await waitFor(() => { expect(first).not.toBeInTheDocument(); });
  expect(within(status).getByText("2 件の変更の差分を表示しました")).toBeInTheDocument();
  expect(screen.getByRole("status")).toBe(status);
});

// 失敗と衝突の注意を、読み上げの要素の外に配置する（異常系）
test.each([
  {
    name: "失敗",
    respond: () => HttpResponse.json(problem(502), { status: 502, headers: PROBLEM_HEADERS }),
    title: "差分を確認できませんでした",
  },
  {
    name: "衝突の注意",
    respond: () => HttpResponse.json(conflicted(null)),
    title: "コミットすると、ほかの変更と衝突して修正がブランチに残ります",
  },
])("test_pending_panel_when_alert_outside_status: $name", async ({ respond, title }) => {
  // 準備
  server.use(http.post("/_api/sources/sample/commits", () => HttpResponse.json(committed(true))));
  renderPanel();
  const status = screen.getByRole("status");
  await clickDryRun();
  await within(status).findByText("2 件の変更の差分を表示しました");
  server.use(http.post("/_api/sources/sample/commits", respond));

  // 実行
  await clickDryRun();

  // 検証
  expect(await screen.findByRole("alert")).toHaveTextContent(title);
  expect(status).not.toContainElement(screen.getByRole("alert"));
  expect(status).toBeEmptyDOMElement();
});
