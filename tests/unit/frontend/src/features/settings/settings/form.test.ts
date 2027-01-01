import { expect, test } from "vitest";

import {
  applySource,
  findSource,
  removeSource,
  sourceFormSchema,
  sourceKey,
  storedStorage,
  toFormValues,
} from "@/features/settings/settings/form";

const row = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  config: [`/home/me/${id}/dev-docs.yaml`],
  enabled: true,
  scope: { read: ["/home/me/**"], write: null },
  status: "serving",
  errors: [],
  configVersion: null,
  ...overrides,
});

const values = (overrides: Record<string, unknown> = {}) => ({
  id: "extra",
  config: "/a/dev-docs.yaml\n/a/local.yaml",
  enabled: true,
  read: "~/repo/**",
  write: "",
  outsideRead: true,
  ...overrides,
});

// 全ての項目が正しい場合、検証に合格する（正常系）
test("test_source_form_schema", () => {
  expect(sourceFormSchema([]).safeParse(values()).success).toBe(true);
});

// 使用済みの ID の場合、別の ID の入力を求めるエラーを返却する（異常系）
test("test_source_form_schema_when_duplicate_id", () => {
  const result = sourceFormSchema(["extra"]).safeParse(values());

  expect(result.success).toBe(false);
  const issue = result.error?.issues.find((item) => item.path[0] === "id");
  expect(issue?.message).toBe(
    "配信元の ID extra は既に使用されています。別の ID を入力してください。",
  );
});

// 読み取りの範囲に空の行がある場合、空の行の削除を求めるエラーを返却する（異常系）
test("test_source_form_schema_when_blank_line", () => {
  const result = sourceFormSchema([]).safeParse(
    values({ read: "~/repo/**\n\n~/work/**" }),
  );

  const issue = result.error?.issues.find((item) => item.path[0] === "read");
  expect(issue?.message).toBe(
    "読み取りの範囲に空の行があります。空の行を削除してください。",
  );
});

// 設定ファイルの配列を改行区切りにし、書き込みの範囲が無い場合は空にする（正常系）
test("test_to_form_values", () => {
  const result = toFormValues(
    row("a", { config: ["/a.yaml", "/b.yaml"] }) as never,
  );

  expect(result.config).toBe("/a.yaml\n/b.yaml");
  expect(result.write).toBe("");
});

// 配信元を末尾に追加し、設定ファイルを行ごとに分け、既存の配信元から状態などの表示用の項目を除く（正常系）
test("test_apply_source", () => {
  const sources = [row("a")] as never;

  const result = applySource(sources, values(), null);

  expect(result).toHaveLength(2);
  expect(result[1]).toMatchObject({
    id: "extra",
    config: ["/a/dev-docs.yaml", "/a/local.yaml"],
  });
  expect(result[0]).toMatchObject({
    id: "a",
    config: ["/home/me/a/dev-docs.yaml"],
  });
  expect(result[0]).not.toHaveProperty("status");
});

// 書き込みの範囲を空にして編集した場合、書き込みの範囲のキーを除く（正常系）
test("test_apply_source_when_edit", () => {
  const sources = [
    row("a", { scope: { read: ["/x/**"], write: ["/x"] } }),
  ] as never;

  const result = applySource(sources, values({ id: "a", write: "" }), 0);

  expect(result[0]?.scope).not.toHaveProperty("write");
});

// 指定した番号の配信元のみを除いて返却する（正常系）
test("test_remove_source", () => {
  const result = removeSource([row("a"), row("b")] as never, 0);

  expect(result.map((item) => item.id)).toEqual(["b"]);
});

// 範囲の外からの参照は、保存済みの値を使用し、追加の場合は有効にする（正常系）
test("test_to_form_values_when_outside_read", () => {
  const disabled = toFormValues(row("a", { outsideRead: false }) as never);
  const added = toFormValues(null);

  expect(disabled.outsideRead).toBe(false);
  expect(added.outsideRead).toBe(true);
});

// 範囲の外からの参照が無効の配信元のみに、`outside_read` を付ける（正常系）
test("test_apply_source_when_outside_read", () => {
  const sources = [
    row("a", { outsideRead: false }),
    row("b", { outsideRead: true }),
  ] as never;

  const result = applySource(
    sources,
    values({ id: "extra", outsideRead: false }),
    null,
  );

  expect(result[0]).toMatchObject({ id: "a", outside_read: false });
  expect(result[1]).not.toHaveProperty("outside_read");
  expect(result[2]).toMatchObject({ id: "extra", outside_read: false });
});

// ID をキーにし、ID が無い場合は設定ファイルのパスをつないでキーにする（正常系）
test("test_source_key", () => {
  const withId = sourceKey(row("a") as never);
  const withoutId = sourceKey(
    row("x", { id: null, config: ["/p/a.yaml", "/p/b.yaml"] }) as never,
  );

  expect(withId).toBe("a");
  expect(withoutId).toBe("/p/a.yaml\n/p/b.yaml");
});

// キーが一致する配信元の番号を返却し、無い場合は -1 を返却する（正常系）
test("test_find_source", () => {
  const sources = [row("c"), row("a"), row("b")] as never;

  expect(findSource(sources, "b")).toBe(2);
  expect(findSource(sources, "z")).toBe(-1);
});

// 保存済みの「読み書きの方法」を返却し、保存していない場合と追加の場合は `null` を返却する（正常系）
test("test_stored_storage", () => {
  expect(
    storedStorage(row("local", { storage: { type: "disk" } }) as never),
  ).toBe("disk");
  expect(storedStorage(row("sample") as never)).toBeNull();
  expect(storedStorage(null)).toBeNull();
});

// 「読み書きの方法」は、保存済みの値を使用し、保存していない場合と追加の場合は「自動」にする（正常系）
test("test_to_form_values_when_storage", () => {
  expect(
    toFormValues(row("local", { storage: { type: "disk" } }) as never).storage,
  ).toBe("disk");
  expect(toFormValues(row("sample") as never).storage).toBe("auto");
  expect(toFormValues(null).storage).toBe("auto");
});

// 「読み書きの方法」を選んだ配信元のみに `storage` を付け、「自動」の配信元には付けない（正常系）
test("test_apply_source_when_storage", () => {
  const sources = [
    row("local", { storage: { type: "disk" } }),
    row("sample"),
  ] as never;

  const added = applySource(sources, values({ storage: "disk" }), null);
  const edited = applySource(
    sources,
    values({ id: "sample", storage: "auto" }),
    1,
  );

  expect(added[0]).toMatchObject({ id: "local", storage: { type: "disk" } });
  expect(added[1]).not.toHaveProperty("storage");
  expect(added[2]).toMatchObject({ id: "extra", storage: { type: "disk" } });
  expect(edited[0]).toMatchObject({ id: "local", storage: { type: "disk" } });
  expect(edited[1]).not.toHaveProperty("storage");
});
