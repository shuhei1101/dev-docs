import { isNotFound } from "@tanstack/react-router";
import { HttpResponse, http } from "msw";
import { expect, test } from "vitest";

import {
  baseMarkdownQueryOptions,
  documentQueryOptions,
  loadDocument,
} from "@/features/docs/doc-view/queries";
import { PROBLEM_HEADERS, documentResponse, problem } from "@tests/helpers/fixtures";
import { server } from "@tests/helpers/msw-server";
import { createTestQueryClient } from "@tests/helpers/render";
import { defined } from "@tests/helpers/defined";

const run = (options: { queryFn?: unknown }, queryClient = createTestQueryClient()) =>
  (options.queryFn as (context: unknown) => Promise<unknown>)({
    queryKey: [],
    signal: new AbortController().signal,
    client: queryClient,
    meta: undefined,
  });

// パスの有無に応じた URL へ、リビジョンと比較元を付けて要求する（正常系）
test("test_document_query_options", async () => {
  const urls: string[] = [];
  server.use(
    http.get("/_api/sources/s/docs", ({ request }) => {
      urls.push(request.url);
      return HttpResponse.json(documentResponse());
    }),
    http.get("/_api/sources/s/docs/a.md", ({ request }) => {
      urls.push(request.url);
      return HttpResponse.json(documentResponse());
    }),
  );

  await run(documentQueryOptions("s", "", { rev: "v2", base: "v1" }));
  await run(documentQueryOptions("s", "a.md", { rev: "v2", base: "v1" }));

  expect(urls).toHaveLength(2);
  expect(new URL(defined(urls[0])).pathname).toBe("/_api/sources/s/docs");
  expect(new URL(defined(urls[1])).pathname).toBe("/_api/sources/s/docs/a.md");
  for (const url of urls) {
    expect(new URL(url).searchParams.get("ref")).toBe("v2");
    expect(new URL(url).searchParams.get("diff")).toBe("v1");
  }
});

// `#` を含むパスを欠落させずに送信する（正常系）
test("test_document_query_options_when_path_has_hash", async () => {
  // 準備
  const urls: string[] = [];
  server.use(
    http.get("/_api/sources/s/docs/*", ({ request }) => {
      urls.push(request.url);
      return HttpResponse.json(documentResponse());
    }),
  );

  // 実行
  await run(documentQueryOptions("s", "rules/rules.yaml#0", { rev: "v2", base: "v1" }));

  // 検証
  expect(urls).toHaveLength(1);
  const url = new URL(defined(urls[0]));
  expect(url.pathname).toBe("/_api/sources/s/docs/rules%2Frules.yaml%230");
  expect(url.searchParams.get("ref")).toBe("v2");
  expect(url.searchParams.get("diff")).toBe("v1");
});

// 比較元のリビジョンの本文・表のキー・リンクのリビジョンを返却する（正常系）
test("test_base_markdown_query_options", async () => {
  server.use(
    http.get("/_api/sources/s/docs/a.md", ({ request }) =>
      new URL(request.url).searchParams.get("ref") === "v1"
        ? HttpResponse.json(documentResponse({ markdown: "# A", tableKeys: ["t1"], linkRef: "c1" }))
        : HttpResponse.json(documentResponse()),
    ),
  );

  expect(await run(baseMarkdownQueryOptions("s", "a.md", "v1"))).toEqual({
    markdown: "# A",
    tableKeys: ["t1"],
    linkRef: "c1",
  });
});

// 比較元に文書が無い場合、エラーにせず `null` を返却する（正常系）
test("test_base_markdown_query_options_when_added", async () => {
  server.use(
    http.get("/_api/sources/s/docs/a.md", () =>
      HttpResponse.json(problem(404, { missing: "doc", value: "a.md" }), {
        status: 404,
        headers: PROBLEM_HEADERS,
      }),
    ),
  );

  expect(await run(baseMarkdownQueryOptions("s", "a.md", "v1"))).toBeNull();
});

// `#` を含むパスの比較元の本文を取る（正常系）
test("test_base_markdown_query_options_when_path_has_hash", async () => {
  // 準備
  const urls: string[] = [];
  server.use(
    http.get("/_api/sources/s/docs/*", ({ request }) => {
      urls.push(request.url);
      return HttpResponse.json(documentResponse({ markdown: "# A", tableKeys: ["t1"], linkRef: "c1" }));
    }),
  );

  // 実行
  const result = await run(baseMarkdownQueryOptions("s", "rules/rules.yaml#0", "v1"));

  // 検証
  expect(urls).toHaveLength(1);
  const url = new URL(defined(urls[0]));
  expect(url.pathname).toBe("/_api/sources/s/docs/rules%2Frules.yaml%230");
  expect(url.searchParams.get("ref")).toBe("v1");
  expect(result).toEqual({ markdown: "# A", tableKeys: ["t1"], linkRef: "c1" });
});

// 文書が無い場合、無いものの種類を持つ、見つからないエラーを送出する（異常系）
test("test_load_document_when_not_found", async () => {
  server.use(
    http.get("/_api/sources/s/docs/a.md", () =>
      HttpResponse.json(problem(404, { missing: "doc", value: "a.md" }), {
        status: 404,
        headers: PROBLEM_HEADERS,
      }),
    ),
  );

  const caught = await loadDocument({
    context: { queryClient: createTestQueryClient() },
    params: { source: "s", _splat: "a.md" },
    deps: {},
  } as never).catch((error: unknown) => error);

  expect(isNotFound(caught)).toBe(true);
  expect((caught as { data: { missing: string } }).data.missing).toBe("doc");
});
