import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Code,
  Group,
  List,
  Modal,
  Paper,
  Stack,
  Text,
  Textarea,
  Tooltip,
  UnstyledButton,
  VisuallyHidden,
} from "@mantine/core";
import { Undo2 } from "lucide-react";
import { Fragment, useReducer, useState } from "react";

import type { ConfirmRequest } from "@/shared/components/confirm-dialog";
import { useCommitEdits, useRestartFromLatest } from "@/shared/components/pending-panel/queries";
import {
  type EditValue,
  type PendingEdit,
  usePendingEdits,
  usePendingEditsStore,
} from "@/shared/stores/pending-edits-store";
import type { CommitResult, ConflictResult, ConflictScript } from "@/shared/api/generated/model";
import classes from "@/shared/components/pending-panel/pending-panel.module.css";
import { SidePanel } from "@/shared/components/side-panel/side-panel";
import { AppError, NoResponseError, type Problem } from "@/shared/core/app-error";
import { useDiscardGuard } from "@/shared/hooks/use-discard-guard";

const OP_LABEL = { update: "変更", add: "追加", delete: "削除" } as const;
const MESSAGE_MAX = 200;
const SHA_CHARS = 7;
/** 編集を始めたときのコミットが起点に使用できないときの problem の `title` */
const BASE_COMMIT_UNUSABLE = "BaseCommitUnusableError";

/** 失敗した操作（`restart` は「最新の内容で続ける」の再取得） */
type FailedOperation = "diff" | "commit" | "restart";

/** 操作ごとの、失敗のまとめの見出し */
const FAILED_TITLE = {
  diff: "差分を確認できませんでした",
  commit: "コミットできませんでした",
  restart: "最新の内容を取得できませんでした",
} satisfies Record<FailedOperation, string>;

/** コミットされたかが分からないときの見出し */
const UNKNOWN_TITLE = "コミットされたかを確認できませんでした";

type Outcome =
  | { kind: "diff"; result: CommitResult }
  | { kind: "committed"; result: CommitResult }
  | { kind: "conflict"; conflict: ConflictResult; labels: string[] }
  | {
      kind: "failed";
      problem: Problem | null;
      message: string;
      /** 応答を受け取れなかったか */
      noResponse: boolean;
      operation: FailedOperation;
    }
  | { kind: "dropped"; labels: string[] }
  | null;

/** 送信の例外を失敗の結果にする */
const toFailed = (error: unknown, operation: FailedOperation): Outcome => ({
  kind: "failed",
  problem: error instanceof AppError ? error.problem : null,
  message: error instanceof Error ? error.message : String(error),
  noResponse: error instanceof NoResponseError,
  operation,
});

const toText = (value: EditValue | undefined): string =>
  Array.isArray(value) ? value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join(", ") : (value ?? "");

/** 本文の変更の、パネルに 1 行で出せない値（ファイル全体・表・複数行）の案内 */
const DIFF_ONLY = "差分確認で表示します";

/** 本文の変更で、変更前と変更後を 1 行で並べられない値か */
const isDiffOnly = (edit: PendingEdit, path: string, value: EditValue): boolean =>
  edit.kind === "body" &&
  (path === "@file" || typeof value !== "string" || value.includes("\n") || toText(edit.before[path]).includes("\n"));

/** 失敗の Problem Details の `errors[]` を、変更の `key` ごとの理由にする */
const reasonsOf = (problem: Problem | null): Map<string, string[]> => {
  const reasons = new Map<string, string[]>();
  for (const item of problem?.errors ?? []) {
    if (item.key === undefined || item.key === null) continue;
    const text = item.path ? `${item.path}: ${item.reason}` : item.reason;
    reasons.set(item.key, [...(reasons.get(item.key) ?? []), text]);
  }
  return reasons;
};

/** 差分の行を、行頭の `-`・`+` で色分けする */
const Diff = ({ text }: { text: string }) => (
  <pre className={classes["diff"]}>
    {text.split("\n").map((line, index) => (
      <span
        key={`${index}:${line}`}
        className={classes["diffLine"]}
        data-sign={line.startsWith("+") ? "add" : line.startsWith("-") ? "delete" : undefined}
      >
        {line}
      </span>
    ))}
  </pre>
);

type EditItemProps = {
  edit: PendingEdit;
  diff: string | undefined;
  reasons: string[];
  busy: boolean;
  onLocate: () => void;
  onDiscard: () => void;
};

/** 編集中の変更 1 件と、その差分・理由 */
const EditItem = ({ edit, diff, reasons, busy, onLocate, onDiscard }: EditItemProps) => (
  <Paper component="li" withBorder p="xs" className={classes["item"]}>
    <Group align="flex-start" gap="xs" wrap="nowrap">
      <Badge variant="outline">
        {OP_LABEL[edit.op]}
      </Badge>
      <UnstyledButton
        // 長い項目の名前と文書のパスは折り返し、パネルの幅を超えない
        className={classes["locate"]}
        aria-label={`${edit.label} の行へ移動`}
        onClick={onLocate}
      >
        {edit.label}
        {edit.op === "update" &&
          Object.entries(edit.values).map(([column, value]) =>
            isDiffOnly(edit, column, value) ? (
              <Text key={column} size="xs" c="dimmed" component="span" className={classes["value"]}>
                {DIFF_ONLY}
              </Text>
            ) : (
              <Text key={column} size="xs" component="span" className={`${classes["value"]} ${classes["mono"]}`}>
                {toText(edit.before[column])} → {toText(value)}
              </Text>
            ),
          )}
      </UnstyledButton>
      <Tooltip label="元に戻す">
        <ActionIcon aria-label={`${edit.label} を元に戻す`} disabled={busy} onClick={onDiscard}>
          <Undo2 size={16} />
        </ActionIcon>
      </Tooltip>
    </Group>
    {diff !== undefined && <Diff text={diff} />}
    {reasons.map((reason) => (
      <Text key={reason} size="xs" c="red" className={classes["value"]}>
        {reason}
      </Text>
    ))}
  </Paper>
);

type ConfirmProps = {
  open: boolean;
  source: string;
  branch: string;
  count: number;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onCommit: (message: string) => void;
};

/** コミットの説明を入力したまま閉じる前に出す確認のダイアログの文面 */
const DISCARD_CONFIRM: ConfirmRequest = {
  title: "入力した内容を破棄して閉じますか?",
  description: "入力したコミットの説明は保存されません。編集中の変更はそのまま残ります。",
  confirmText: "破棄して閉じる",
  variant: "destructive",
};

/** 既定のブランチへプッシュする前の確認 */
const CommitConfirm = ({ open, source, branch, count, busy, onOpenChange, onCommit }: ConfirmProps) => {
  const [message, setMessage] = useState("");
  const tooLong = message.length > MESSAGE_MAX;
  const empty = message.trim() === "";
  const { requestClose, overlayProps } = useDiscardGuard({
    dirty: !empty,
    discard: DISCARD_CONFIRM,
    onClose: () => {
      setMessage("");
      onOpenChange(false);
    },
  });
  // 次に開いたときに説明を空から始めるため、送信する説明を受け取ってから空に戻す
  const commit = () => {
    setMessage("");
    onCommit(message);
  };
  return (
    <Modal opened={open} onClose={requestClose} overlayProps={overlayProps} title="コミットしますか?">
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {source} の {branch} へ、{count} 件の変更を 1 つのコミットにしてプッシュします。プッシュした後は取り消せません。
        </Text>
        <Textarea
          id="commit-message"
          label="コミットの説明"
          withAsterisk
          aria-required
          description="コミットの説明を入力するとコミットできます。"
          inputWrapperOrder={["label", "input", "description", "error"]}
          value={message}
          autosize
          minRows={3}
          data-autofocus
          error={tooLong ? "200 文字以内で入力してください" : undefined}
          onChange={(event) => setMessage(event.target.value)}
        />
        <Group justify="flex-end">
          <Button onClick={requestClose}>キャンセル</Button>
          <Button variant="filled" disabled={busy || tooLong || empty} onClick={commit}>
            コミット
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
};

type FailedOutcome = Extract<Outcome, { kind: "failed" }>;

/** 応答が無かったことのまとめ。コミットの場合のみ、コミットされたかの確認方法を続ける */
const NoResponseSummary = ({ outcome }: { outcome: FailedOutcome }) => (
  <Alert color="red" role="alert" title="サーバーから応答がありませんでした">
    <Stack gap="xs">
      <Text size="sm">
        {outcome.message}
        {outcome.operation === "commit" &&
          "コミットされたかが分かりません。メタデータを再読み込みし、変更が反映されたかを確認してください。"}
      </Text>
      <Text size="sm">編集中の変更はそのままです。</Text>
    </Stack>
  </Alert>
);

/** 送信の失敗のまとめ */
const FailureSummary = ({ outcome }: { outcome: FailedOutcome }) => {
  if (outcome.noResponse) return <NoResponseSummary outcome={outcome} />;
  const hasReasons = (outcome.problem?.errors ?? []).some((item) => item.key);
  const unusable = outcome.problem?.title === BASE_COMMIT_UNUSABLE;
  const title = outcome.problem?.outcomeUnknown === true ? UNKNOWN_TITLE : FAILED_TITLE[outcome.operation];
  return (
    <Alert color="red" role="alert" title={title}>
      <Stack gap="xs">
        <Text size="sm">
          {hasReasons
            ? "変更ごとの理由を確認してください。"
            : (outcome.problem?.detail ?? outcome.message)}
        </Text>
        {(outcome.problem?.nextSteps ?? []).map((step) => (
          <Text key={step} size="sm">
            {step}
          </Text>
        ))}
        <Text size="sm">
          {unusable
            ? "編集中の変更はそのままです。「最新の内容で続ける」を押すと、最新の内容を再取得し、変更を残したまま送信できます。"
            : "編集中の変更はそのままです。"}
        </Text>
      </Stack>
    </Alert>
  );
};

/** 衝突したときのスクリプトの結果の文 */
const ScriptResult = ({ script }: { script: ConflictScript | null }) => {
  if (script === null) {
    return (
      <Text size="sm">
        衝突したときのスクリプトが登録されていないため、PR は作成していません。ブランチはこの端末のクローンにだけあります。
      </Text>
    );
  }
  if (script.exitCode === 0 && !script.timedOut) {
    return script.prUrl ? (
      <Anchor size="sm" href={script.prUrl} target="_blank" rel="noreferrer">
        PR を開く
      </Anchor>
    ) : (
      <Text size="sm">衝突したときのスクリプトを実行しました。</Text>
    );
  }
  return (
    <div>
      <Text size="sm">
        {script.timedOut
          ? "衝突したときのスクリプトが制限時間を過ぎたため止めました。"
          : `衝突したときのスクリプトが失敗しました（終了コード ${script.exitCode}）。`}
      </Text>
      {script.stderr !== "" && <pre className={classes["stderr"]}>{script.stderr}</pre>}
    </div>
  );
};

/** 衝突して修正をブランチに残した結果のまとめ */
const ConflictSummary = ({ outcome }: { outcome: Extract<Outcome, { kind: "conflict" }> }) => (
  <Alert role="group" title="ほかの変更と衝突したため、修正をブランチに残しました">
    <Stack gap="xs">
      <Text size="sm">
        ブランチ <Code>{outcome.conflict.branch}</Code>（編集を始めたときの{" "}
        <Code>{outcome.conflict.baseCommit.slice(0, SHA_CHARS)}</Code> から）
      </Text>
      <ScriptResult script={outcome.conflict.script} />
      <Text size="sm" className={classes["heading"]}>
        ブランチに残した変更
      </Text>
      <List size="sm">
        {outcome.labels.map((label) => (
          <List.Item key={label}>{label}</List.Item>
        ))}
      </List>
      <Text size="sm" className={classes["heading"]}>
        衝突した理由
      </Text>
      <List size="sm">
        {outcome.conflict.reasons.map((item) => (
          <List.Item key={`${item.key ?? ""}:${item.reason}`}>{item.reason}</List.Item>
        ))}
      </List>
      <Text size="sm">ブランチに残した変更は、編集中の変更から除きました。</Text>
    </Stack>
  </Alert>
);

/** 差分確認が衝突を返却したときの、変更の `key` ごとの理由 */
const conflictReasonsOf = (conflict: ConflictResult | null | undefined): Map<string, string[]> => {
  const reasons = new Map<string, string[]>();
  for (const item of conflict?.reasons ?? []) {
    if (item.key === null) continue;
    reasons.set(item.key, [...(reasons.get(item.key) ?? []), item.reason]);
  }
  return reasons;
};

/** 直前の結果を、変更の `key` ごとの差分と理由にする */
const outcomeByEdit = (outcome: Outcome) => ({
  diffs: new Map(
    outcome?.kind === "diff" ? outcome.result.results.map((item) => [item.key, item.diff]) : [],
  ),
  reasons:
    outcome?.kind === "diff"
      ? conflictReasonsOf(outcome.result.conflict)
      : reasonsOf(outcome?.kind === "failed" ? outcome.problem : null),
});

/** 差分確認で衝突する（このままコミットすると修正がブランチに残る）ことの注意 */
const DryRunConflictNotice = () => (
  <Alert color="red" role="alert" title="コミットすると、ほかの変更と衝突して修正がブランチに残ります" />
);

/** 「最新の内容で続ける」で、最新の値と食い違うため取り消した変更 */
const DroppedSummary = ({ labels }: { labels: string[] }) => (
  <Alert role="group" title="最新の内容と食い違うため、次の変更を取り消しました">
    <Stack gap="xs">
      <List size="sm">
        {labels.map((label) => (
          <List.Item key={label}>{label}</List.Item>
        ))}
      </List>
      <Text size="sm">最新の値を確認して、もう一度編集してください。</Text>
    </Stack>
  </Alert>
);

/** 送信の失敗か、差分確認の衝突の注意 */
const OutcomeAlert = ({ outcome }: { outcome: Outcome }) => {
  if (outcome?.kind === "failed") return <FailureSummary outcome={outcome} />;
  if (outcome?.kind === "diff" && outcome.result.conflict) return <DryRunConflictNotice />;
  return null;
};

/** 読み上げる結果のまとめ。差分確認の結果は変更ごとの差分で示すため、文は画面に表示しない */
const OutcomeSummary = ({ outcome }: { outcome: Outcome }) => {
  if (outcome?.kind === "conflict") return <ConflictSummary outcome={outcome} />;
  if (outcome?.kind === "dropped") return <DroppedSummary labels={outcome.labels} />;
  if (outcome?.kind === "diff" && !outcome.result.conflict) {
    return <VisuallyHidden>{`${String(outcome.result.results.length)} 件の変更の差分を表示しました`}</VisuallyHidden>;
  }
  if (outcome?.kind !== "committed" || !outcome.result.commit) return null;
  return (
    <Alert
      color="green"
      role="group"
      title={`${outcome.result.commit.branch} にコミットしました（${outcome.result.commit.sha.slice(0, SHA_CHARS)}）`}
    />
  );
};

/** 表示中の結果と、結果が出た回数 */
type ShownOutcome = { outcome: Outcome; outcomeCount: number };

const showNext = ({ outcomeCount }: ShownOutcome, outcome: Outcome): ShownOutcome => ({
  outcome,
  outcomeCount: outcomeCount + 1,
});

/**
 * 結果の読み上げ。文ごと追加された `role="status"` の要素を読み上げない支援技術があるため、
 * 結果が無い間も要素を配置する。同じ文の結果が続いた場合も、中の要素を作り直して読み上げる
 */
const OutcomeStatus = ({ outcome, outcomeCount }: ShownOutcome) => (
  <div role="status" className={classes["status"]}>
    <Fragment key={outcomeCount}>
      <OutcomeSummary outcome={outcome} />
    </Fragment>
  </div>
);

type PanelActionsProps = {
  busy: boolean;
  /** 2 つ目のボタンの文言（`コミット`・`再試行`・`最新の内容で続ける`） */
  label: string;
  onDryRun: () => void;
  onCommit: () => void;
};

/** 差分確認と、コミット（再試行・最新の内容で続ける）のボタンの行。狭い幅ではパネルの下に残す */
const PanelActions = ({ busy, label, onDryRun, onCommit }: PanelActionsProps) => (
  <Group gap="xs">
    <Button disabled={busy} onClick={onDryRun}>
      差分確認
    </Button>
    <Button variant="filled" disabled={busy} onClick={onCommit}>
      {label}
    </Button>
  </Group>
);

type Props = {
  source: string;
  branch: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLocate: (edit: PendingEdit) => void;
};

/** 配信元の編集中の変更と、差分確認・コミットの結果と失敗 */
export const PendingPanel = ({ source, branch, open, onOpenChange, onLocate }: Props) => {
  const edits = usePendingEdits(source);
  const remove = usePendingEditsStore((state) => state.remove);
  const commit = useCommitEdits(source);
  const restart = useRestartFromLatest(source);
  const [{ outcome, outcomeCount }, showOutcome] = useReducer(showNext, { outcome: null, outcomeCount: 0 });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const branchLabel = branch ?? "既定のブランチ";

  const send = async (dryRun: boolean, message?: string) => {
    setConfirmOpen(false);
    const labels = edits.map((edit) => edit.label);
    try {
      const result = await commit.mutateAsync({ dryRun, message });
      if (!dryRun && result.conflict) {
        showOutcome({ kind: "conflict", conflict: result.conflict, labels });
        return;
      }
      showOutcome({ kind: dryRun ? "diff" : "committed", result });
    } catch (error) {
      showOutcome(toFailed(error, dryRun ? "diff" : "commit"));
    }
  };

  /** 編集中の変更を残したまま、メタデータを最新の内容で再取得し、最新の値と食い違う変更を取り消す */
  const restartFromLatest = async () => {
    try {
      const { dropped } = await restart.mutateAsync();
      showOutcome(dropped.length > 0 ? { kind: "dropped", labels: dropped.map((edit) => edit.label) } : null);
    } catch (error) {
      showOutcome(toFailed(error, "restart"));
    }
  };

  const { diffs, reasons } = outcomeByEdit(outcome);
  const unusable = outcome?.kind === "failed" && outcome.problem?.title === BASE_COMMIT_UNUSABLE;
  const busy = commit.isPending || restart.isPending;

  const description =
    edits.length > 0 ? `${source} の ${branchLabel} へ、${edits.length} 件の変更をまとめてコミットします。` : undefined;
  const actions = edits.length > 0 && (
    <PanelActions
      busy={busy}
      label={unusable ? "最新の内容で続ける" : outcome?.kind === "failed" ? "再試行" : "コミット"}
      onDryRun={() => void send(true)}
      onCommit={unusable ? () => void restartFromLatest() : () => setConfirmOpen(true)}
    />
  );

  return (
    <>
      <SidePanel
        opened={open}
        onClose={() => onOpenChange(false)}
        title="レビュー中"
        description={description}
        size="sm"
        narrowHeight="short"
        bodyClassName={classes["body"]}
        footer={actions || undefined}
      >
        <OutcomeAlert outcome={outcome} />
        <OutcomeStatus outcome={outcome} outcomeCount={outcomeCount} />
        {edits.length === 0 && (
          <Text size="sm" c="dimmed">
            編集中の変更はありません。
          </Text>
        )}
        <Stack component="ul" gap="xs" className={classes["list"]}>
          {edits.map((edit) => (
            <EditItem
              key={edit.key}
              edit={edit}
              diff={diffs.get(edit.key)}
              reasons={reasons.get(edit.key) ?? []}
              busy={busy}
              onLocate={() => onLocate(edit)}
              onDiscard={() => remove(source, edit.key)}
            />
          ))}
        </Stack>
      </SidePanel>
      <CommitConfirm
        open={confirmOpen}
        source={source}
        branch={branchLabel}
        count={edits.length}
        busy={busy}
        onOpenChange={setConfirmOpen}
        onCommit={(message) => void send(false, message)}
      />
    </>
  );
};
