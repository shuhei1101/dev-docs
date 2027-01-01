import { act, render, renderHook, waitFor } from "@testing-library/react";
import { createElement, useRef } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { installFakeMdmarkElements, tableElement, type FakeMdmarkElement } from "@tests/helpers/mdmark-elements";

installFakeMdmarkElements();

const loadHooks = async (load: () => Promise<unknown>) => {
  vi.resetModules();
  vi.doMock("@/shared/adapters/mdmark", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    loadMdmark: vi.fn(load),
  }));
  return import("@/shared/hooks/use-mdmark-element");
};

const resolved = () => Promise.resolve({ mount: vi.fn() });

const tableRef = () => ({ current: document.createElement("mdmark-table") as unknown as FakeMdmarkElement });

beforeEach(() => {
  vi.doUnmock("@/shared/adapters/mdmark");
  vi.doUnmock("@/shared/lib/logger");
});

// 再描画では、変わった値のみを要素に再度指定する（正常系）
test("test_use_mdmark_element", async () => {
  const { useMdmarkElement } = await loadHooks(resolved);
  const ref = tableRef();
  const columns = [{ key: "a", title: "A" }];
  const rowsB = [{ key: "r1", values: { a: "1" } }];
  const rowsC = [{ key: "r1", values: { a: "2" } }];

  const view = renderHook(({ rows }) => useMdmarkElement(ref as never, { columns, rows } as never), {
    initialProps: { rows: rowsB },
  });
  view.rerender({ rows: rowsC });

  await waitFor(() => expect(ref.current.countOf("rows")).toBe(2));
  expect(ref.current.countOf("columns")).toBe(1);
  expect(ref.current.valueOf("rows")).toBe(rowsC);
});

// イベントの処理が変わった場合、再登録せずに、変更後の処理のみを呼ぶ（正常系）
test("test_use_mdmark_element_when_event", async () => {
  const { useMdmarkElement } = await loadHooks(resolved);
  const ref = tableRef();
  const addListener = vi.spyOn(ref.current, "addEventListener");
  const first = vi.fn();
  const second = vi.fn();

  const view = renderHook(({ onEdit }) => useMdmarkElement(ref as never, {}, { "mdmark-cell-edit": onEdit }), {
    initialProps: { onEdit: first },
  });
  view.rerender({ onEdit: second });
  ref.current.emit("mdmark-cell-edit", { key: "r1" });

  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
  expect(addListener.mock.calls.filter(([type]) => type === "mdmark-cell-edit")).toHaveLength(1);
});

// アンマウントの後に発生したイベントでは、処理を呼ばない（正常系）
test("test_use_mdmark_element_when_unmounted", async () => {
  const { useMdmarkElement } = await loadHooks(resolved);
  const ref = tableRef();
  const onEdit = vi.fn();

  const view = renderHook(() => useMdmarkElement(ref as never, {}, { "mdmark-cell-edit": onEdit }));
  view.unmount();
  ref.current.emit("mdmark-cell-edit", { key: "r1" });

  expect(onEdit).not.toHaveBeenCalled();
});

// mdmark の読み込みに失敗した場合、エラーを返却し、`mdmark_load_failed` をログに記録する（異常系）
test("test_use_mdmark_element_when_load_failed", async () => {
  const errorLog = vi.fn();
  vi.doMock("@/shared/lib/logger", () => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: errorLog },
  }));
  const { useMdmarkElement } = await loadHooks(() => Promise.reject(new Error("load failed")));
  const ref = tableRef();

  const { result } = renderHook(() => useMdmarkElement(ref as never, {}));

  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(errorLog.mock.calls[0]?.[0]).toBe("mdmark_load_failed");
});

// 読み込みの失敗の後に読み込めると、要素を再描画し、全ての値を指定する（正常系）
test("test_use_mdmark_element_when_recovered", async () => {
  vi.doMock("@/shared/lib/logger", () => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }));
  const failure = new Error("load failed");
  let failing = true;
  const { useMdmarkElement } = await loadHooks(() => (failing ? Promise.reject(failure) : resolved()));
  const columns = [{ key: "a", title: "A" }];
  const rows = [{ key: "r1", values: { a: "1" } }];
  const props: Record<string, unknown> = { columns, rows };
  const Table = () => {
    const ref = useRef(null);
    const { error } = useMdmarkElement(ref as never, props as never);
    return error === null ? createElement("mdmark-table", { ref }) : null;
  };
  const { container } = render(createElement(Table));
  await waitFor(() => {
    expect(container.querySelector("mdmark-table")).toBeNull();
  });

  failing = false;
  const { requestMdmark } = await import("@/shared/stores/mdmark-load-store");
  await act(async () => {
    await requestMdmark();
  });

  const table = tableElement(container);
  expect(table.valueOf("columns")).toBe(columns);
  expect(table.valueOf("rows")).toBe(rows);
});

// 同じセルには再描画の後も同じ要素を返却し、別のセルには別の要素を返却する（正常系）
test("test_use_cell_containers", async () => {
  const { useCellContainers } = await loadHooks(resolved);

  const view = renderHook(() => useCellContainers());
  const a1 = view.result.current("r1", "a");
  const a2 = view.result.current("r1", "a");
  const b = view.result.current("r1", "b");
  view.rerender();
  const a3 = view.result.current("r1", "a");

  expect(a2).toBe(a1);
  expect(a3).toBe(a1);
  expect(b).not.toBe(a1);
});
