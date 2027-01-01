import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test, vi } from "vitest";
import type { ReactNode } from "react";

import { useCommitEdits, useRestartFromLatest } from "@/shared/components/pending-panel/queries";
import { type PendingEdit, usePendingEditsStore } from "@/shared/stores/pending-edits-store";
import { AppError } from "@/shared/core/app-error";
import { PROBLEM_HEADERS, docEdit, documentResponse, metadataResponse, problem } from "@tests/helpers/fixtures";
import { server } from "@tests/helpers/msw-server";
import { createTestQueryClient } from "@tests/helpers/render";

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

const committed = (applied: boolean) => ({
  applied,
  results: [
    { key: "tags:n1:update", status: "updated", version: "v2", diff: "d1" },
    { key: "tags:n2:update", status: "updated", version: "v3", diff: "d2" },
  ],
  commit: applied ? { sha: "0a1b2c3", branch: "develop" } : null,
});

const renderCommit = () => {
  const queryClient = createTestQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useCommitEdits("sample"), { wrapper });
};

beforeEach(() => {
  usePendingEditsStore.setState({
    bySource: { sample: [edit("n1"), edit("n2")] },
    baseCommitBySource: { sample: "aaa1111" },
  });
});

// コミットに成功すると、編集中の変更を空にし、メタデータを再取得する（正常系）
test("test_use_commit_edits", async () => {
  const get = vi.fn(() => HttpResponse.json(metadataResponse()));
  server.use(
    http.get("/_api/sources/sample/metadata", get),
    http.post("/_api/sources/sample/commits", () => HttpResponse.json(committed(true))),
  );
  const queryClient = createTestQueryClient();
  await queryClient.fetchQuery({
    queryKey: ["/_api/sources/sample/metadata"],
    queryFn: () => fetch("/_api/sources/sample/metadata").then((response) => response.json()),
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useCommitEdits("sample"), { wrapper });

  await result.current.mutateAsync({ dryRun: false, message: "タグを修正する" });

  expect(usePendingEditsStore.getState().bySource["sample"] ?? []).toHaveLength(0);
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
});

// 差分確認のみの場合、編集中の変更を残す（正常系）
test("test_use_commit_edits_when_dry_run", async () => {
  server.use(http.post("/_api/sources/sample/commits", () => HttpResponse.json(committed(false))));
  const { result } = renderCommit();

  await result.current.mutateAsync({ dryRun: true });

  expect(usePendingEditsStore.getState().bySource["sample"]).toHaveLength(2);
});

// 検査に合格しない場合、エラーを返却し、編集中の変更を残す（異常系）
test("test_use_commit_edits_when_rejected", async () => {
  server.use(
    http.post("/_api/sources/sample/commits", () =>
      HttpResponse.json(
        problem(422, { title: "EditsRejectedError", errors: [{ key: "tags:n2:update", path: "tags", reason: "違反" }] }),
        { status: 422, headers: PROBLEM_HEADERS },
      ),
    ),
  );
  const { result } = renderCommit();

  await expect(result.current.mutateAsync({ dryRun: false, message: "m" })).rejects.toBeInstanceOf(AppError);

  await waitFor(() => expect(result.current.error).toBeInstanceOf(AppError));
  expect(usePendingEditsStore.getState().bySource["sample"]).toHaveLength(2);
});

// コミットが衝突した場合、基準のコミットを付けて送信し、衝突の結果を返却して、編集中の変更を空にする（異常系）
test("test_use_commit_edits_when_conflict", async () => {
  const conflict = {
    branch: "project-index/conflict/20261123-103000-aaa1111",
    baseCommit: "aaa1111",
    reasons: [{ key: "tags:n1:update", reason: "tags が変わっています" }],
    script: { exitCode: 0, timedOut: false, prUrl: "https://github.com/o/r/pull/9", stderr: "" },
  };
  const sent: unknown[] = [];
  server.use(
    http.post("/_api/sources/sample/commits", async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json({ applied: false, results: [], commit: null, conflict });
    }),
  );
  const { result } = renderCommit();

  const response = await result.current.mutateAsync({ dryRun: false, message: "m" });

  expect(sent[0]).toMatchObject({ baseCommit: "aaa1111" });
  expect(usePendingEditsStore.getState().bySource["sample"] ?? []).toHaveLength(0);
  expect(response.conflict).toEqual(conflict);
});

// 最新のメタデータを取得し、変更を残して基準のコミットを更新する（正常系）
test("test_use_restart_from_latest", async () => {
  const urls: string[] = [];
  server.use(
    http.get("/_api/sources/sample/metadata", ({ request }) => {
      urls.push(request.url);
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
  const queryClient = createTestQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useRestartFromLatest("sample"), { wrapper });

  await result.current.mutateAsync();

  expect(new URL(urls[0] ?? "", "http://localhost").searchParams.has("ref")).toBe(false);
  expect(usePendingEditsStore.getState().bySource["sample"]).toHaveLength(2);
  expect(usePendingEditsStore.getState().baseCommitBySource["sample"]).toBe("ccc3333");
});

const bodyEdit = (docId: string, path: string, before: string): PendingEdit => ({
  key: `body:${docId}:${path}`,
  kind: "body",
  op: "update",
  docId,
  docKind: "note",
  expectedVersion: `v-${docId}`,
  docPath: `docs/${docId}.yaml`,
  values: { [path]: "修正後" },
  before: { [path]: before },
  label: `${path}（docs/${docId}.yaml）`,
});

const renderRestart = () => {
  const queryClient = createTestQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useRestartFromLatest("sample"), { wrapper });
};

const latestDoc = (docId: string) =>
  HttpResponse.json(documentResponse({ source: "sample", path: `docs/${docId}`, edit: docEdit({ docId, baseCommit: "ccc3333" }) }));

// 本文の変更のみの場合、メタデータの代わりに最新の文書を取得し、基準のコミットを更新する（正常系）
test("test_use_restart_from_latest_when_body", async () => {
  usePendingEditsStore.setState({
    bySource: { sample: [bodyEdit("n1", "summary", "概要")] },
    baseCommitBySource: { sample: "aaa1111" },
  });
  const metadata = vi.fn(() => HttpResponse.json(metadataResponse()));
  const urls: string[] = [];
  server.use(
    http.get("/_api/sources/sample/metadata", metadata),
    http.get("/_api/sources/sample/docs/*", ({ request }) => {
      urls.push(request.url);
      return latestDoc("n1");
    }),
  );
  const { result } = renderRestart();

  await result.current.mutateAsync();

  expect(metadata).not.toHaveBeenCalled();
  expect(new URL(urls[0] ?? "", "http://localhost").searchParams.has("ref")).toBe(false);
  expect(usePendingEditsStore.getState().bySource["sample"]).toHaveLength(1);
  expect(usePendingEditsStore.getState().baseCommitBySource["sample"]).toBe("ccc3333");
});

// 本文を変更した文書が最新の内容に無い場合、その変更のみを取り消して返却する（異常系）
test("test_use_restart_from_latest_when_body_doc_missing", async () => {
  usePendingEditsStore.setState({
    bySource: { sample: [bodyEdit("n1", "summary", "概要"), bodyEdit("n2", "summary", "概要")] },
    baseCommitBySource: { sample: "aaa1111" },
  });
  server.use(
    http.get("/_api/sources/sample/docs/docs/n1.yaml", () => latestDoc("n1")),
    http.get("/_api/sources/sample/docs/docs/n2.yaml", () =>
      HttpResponse.json(problem(404, { missing: "doc", value: "docs/n2.yaml" }), { status: 404, headers: PROBLEM_HEADERS }),
    ),
  );
  const { result } = renderRestart();

  const { dropped } = await result.current.mutateAsync();

  expect(dropped.map((item) => item.key)).toEqual(["body:n2:summary"]);
  expect((usePendingEditsStore.getState().bySource["sample"] ?? []).map((item) => item.key)).toEqual(["body:n1:summary"]);
  expect(usePendingEditsStore.getState().baseCommitBySource["sample"]).toBe("ccc3333");
});
