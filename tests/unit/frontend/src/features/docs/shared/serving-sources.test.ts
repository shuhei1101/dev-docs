import { expect, test } from "vitest";

import { servingSources, unservedSources } from "@/features/docs/shared/serving-sources";
import { settingsSource, settingsView } from "@tests/helpers/fixtures";

// 配信中の配信元のみを、書き込みの可否とともに返却する（正常系）
test("test_serving_sources", () => {
  const view = settingsView([settingsSource("s"), settingsSource("broken", { status: "error" })]);

  expect(servingSources(view as never)).toEqual([{ id: "s", writable: true }]);
});

// 書き込みの範囲が空の配信元のみを、書き込み不可にする（正常系）
test("test_serving_sources_when_write_scope", () => {
  const view = settingsView([
    settingsSource("a", { scope: { read: [], write: null } }),
    settingsSource("b", { scope: { read: [], write: [] } }),
    settingsSource("c", { scope: { read: [], write: ["docs/"] } }),
  ]);

  expect(servingSources(view as never).map((item) => item.writable)).toEqual([true, false, true]);
});

// 設定を取得していない場合、配信中の配信元を空で返却する（正常系）
test("test_serving_sources_when_undefined", () => {
  expect(servingSources(undefined)).toEqual([]);
});

// 検証で除外された配信元のみを、除外した理由とともに返却する（正常系）
test("test_unserved_sources", () => {
  const view = settingsView([
    settingsSource("s"),
    settingsSource("broken", {
      status: "not_served",
      errors: [{ path: "documents[0]", reason: "paths は必須です" }],
    }),
    settingsSource("off", { status: "disabled" }),
  ]);

  const unserved = unservedSources(view as never);

  expect(unserved.map((item) => item.source)).toEqual(["broken"]);
  expect(unserved[0]?.reason).toContain("project-index が起動時の検証で除外しました。");
  expect(unserved[0]?.reason).toContain("documents[0] paths は必須です");
});

// 設定を取得していない場合、配信していない配信元を空で返却する（正常系）
test("test_unserved_sources_when_undefined", () => {
  expect(unservedSources(undefined)).toEqual([]);
});
