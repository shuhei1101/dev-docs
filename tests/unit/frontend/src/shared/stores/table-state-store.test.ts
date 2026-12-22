import { afterEach, expect, test } from "vitest";

import { createTableStateStore } from "@/shared/stores/table-state-store";

const NAME = "dev-docs:test:table-state";

afterEach(() => {
  localStorage.clear();
});

test("test_create_table_state_store", () => {
  const state = { sort: { column: "id", direction: "asc" }, hidden: ["tags"] };
  createTableStateStore(NAME).getState().save("terms", state as never);

  const restored = createTableStateStore(NAME);

  expect(restored.getState().states["terms"]).toEqual(state);
  expect(localStorage.getItem(NAME)).not.toBeNull();
});
