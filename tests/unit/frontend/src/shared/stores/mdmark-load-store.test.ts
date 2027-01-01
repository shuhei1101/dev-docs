import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

const errorLog = vi.fn();

/** `loadMdmark` を `load` に差し替えて、新しいストアを読み込む */
const loadStore = async (load: () => Promise<unknown>) => {
  vi.resetModules();
  const loadMdmark = vi.fn(load);
  vi.doMock("@/shared/adapters/mdmark", () => ({ loadMdmark }));
  vi.doMock("@/shared/lib/logger", () => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: errorLog },
  }));
  return { loadMdmark, ...(await import("@/shared/stores/mdmark-load-store")) };
};

/** 1 回目のみ失敗する読み込み */
const failingOnce = (error: Error) => {
  let calls = 0;
  return () => {
    calls += 1;
    return calls === 1 ? Promise.reject(error) : Promise.resolve({ mount: vi.fn() });
  };
};

beforeEach(() => {
  errorLog.mockReset();
});

// 読み込みに成功した場合、モジュールを返却し、エラーを持たない（正常系）
test("test_request_mdmark", async () => {
  const module = { mount: vi.fn() };
  const { requestMdmark, useMdmarkLoadError } = await loadStore(() => Promise.resolve(module));

  expect(await requestMdmark()).toBe(module);
  expect(renderHook(() => useMdmarkLoadError()).result.current).toBeNull();
});

// 同時に呼んだ読み込みに失敗した場合、どちらにも `null` を返却してエラーを保持し、ログを 1 回のみ記録する（異常系）
test("test_request_mdmark_when_failed", async () => {
  const error = new Error("load failed");
  const { requestMdmark, useMdmarkLoadError } = await loadStore(() => Promise.reject(error));

  const results = await Promise.all([requestMdmark(), requestMdmark()]);

  expect(results).toEqual([null, null]);
  expect(renderHook(() => useMdmarkLoadError()).result.current).toBe(error);
  expect(errorLog).toHaveBeenCalledTimes(1);
  expect(errorLog).toHaveBeenCalledWith("mdmark_load_failed", { error });
});

// 失敗の後の読み込みでは、終わるまでエラーを残し、成功するとエラーを取り除く（正常系）
test("test_request_mdmark_when_recovered", async () => {
  const error = new Error("load failed");
  let deliver = () => {};
  let calls = 0;
  const { requestMdmark, useMdmarkLoadError } = await loadStore(() => {
    calls += 1;
    return calls === 1
      ? Promise.reject(error)
      : new Promise((resolve) => {
          deliver = () => {
            resolve({ mount: vi.fn() });
          };
        });
  });
  const { result } = renderHook(() => useMdmarkLoadError());
  await act(async () => {
    await requestMdmark();
  });

  const retry = requestMdmark();

  expect(result.current).toBe(error);

  await act(async () => {
    deliver();
    await retry;
  });

  expect(result.current).toBeNull();
});

// エラーを参照するのみでは、読み込みを始めない（正常系）
test("test_use_mdmark_load_error", async () => {
  const { loadMdmark, useMdmarkLoadError } = await loadStore(() => Promise.resolve({ mount: vi.fn() }));

  expect(renderHook(() => useMdmarkLoadError()).result.current).toBeNull();
  expect(loadMdmark).not.toHaveBeenCalled();
});

// 読み込みに失敗した後に文書が変わると、再度読み込み、成功するとエラーを取り除く（正常系）
test("test_use_mdmark_load", async () => {
  const error = new Error("load failed");
  const { useMdmarkLoad } = await loadStore(failingOnce(error));
  const { result, rerender } = renderHook(({ docId }) => useMdmarkLoad(docId), {
    initialProps: { docId: "a" },
  });
  await waitFor(() => {
    expect(result.current).toBe(error);
  });

  rerender({ docId: "b" });

  await waitFor(() => {
    expect(result.current).toBeNull();
  });
});

// 別の箇所で読み込みに成功すると、読み込みを要求していない箇所のエラーも取り除く（正常系）
test("test_use_mdmark_load_when_other_recovered", async () => {
  const error = new Error("load failed");
  let failing = true;
  const { useMdmarkLoad } = await loadStore(() =>
    failing ? Promise.reject(error) : Promise.resolve({ mount: vi.fn() }),
  );
  const body = renderHook(({ docId }) => useMdmarkLoad(docId), { initialProps: { docId: "a" } });
  const panel = renderHook(() => useMdmarkLoad());
  await waitFor(() => {
    expect(panel.result.current).toBe(error);
  });
  expect(body.result.current).toBe(error);

  failing = false;
  body.rerender({ docId: "b" });

  await waitFor(() => {
    expect(body.result.current).toBeNull();
  });
  expect(panel.result.current).toBeNull();
});

// 失敗の後に読み込めた場合、登録した処理を 1 回のみ呼び、登録を解除した処理を呼ばない（正常系）
test("test_on_mdmark_recovered", async () => {
  const { onMdmarkRecovered, requestMdmark } = await loadStore(failingOnce(new Error("load failed")));
  await requestMdmark();
  const listener = vi.fn();
  const released = vi.fn();
  onMdmarkRecovered(listener);
  onMdmarkRecovered(released)();

  expect(listener).not.toHaveBeenCalled();
  await requestMdmark();
  await requestMdmark();

  expect(listener).toHaveBeenCalledTimes(1);
  expect(released).not.toHaveBeenCalled();
});

// 読み込みに失敗していない場合、登録した処理をすぐに 1 回呼ぶ（正常系）
test("test_on_mdmark_recovered_when_not_failed", async () => {
  const { onMdmarkRecovered } = await loadStore(() => Promise.resolve({ mount: vi.fn() }));
  const listener = vi.fn();

  onMdmarkRecovered(listener);

  expect(listener).toHaveBeenCalledTimes(1);
});
