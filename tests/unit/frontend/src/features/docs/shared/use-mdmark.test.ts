import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { defined } from "@tests/helpers/defined";

const MDMARK_URL = "https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@develop/dist/index.js";

const fake = () => {
  const handle = { update: vi.fn(), destroy: vi.fn() };
  const mount = vi.fn(() => handle);
  return { handle, mount };
};

const loadHook = async () => {
  vi.resetModules();
  return (await import("@/features/docs/shared/use-mdmark")).useMdmark;
};

const options = (markdown: string, docId = "s@main:a.md") =>
  ({ markdown, docId, commentStore: {} }) as never;

beforeEach(() => {
  vi.resetModules();
  vi.doUnmock(MDMARK_URL);
  vi.doUnmock("@/shared/adapters/mdmark");
  vi.doUnmock("@/shared/lib/logger");
});

test("test_use_mdmark", async () => {
  const { handle, mount } = fake();
  vi.doMock(MDMARK_URL, () => ({ mount }));
  const useMdmark = await loadHook();
  const ref = { current: document.createElement("div") };

  const view = renderHook(({ markdown }) => useMdmark(ref, options(markdown)), {
    initialProps: { markdown: "# A" },
  });
  await waitFor(() => expect(mount).toHaveBeenCalledTimes(1));
  view.rerender({ markdown: "# B" });
  await waitFor(() => expect(handle.update).toHaveBeenCalledTimes(1));
  view.unmount();

  expect(handle.destroy).toHaveBeenCalledTimes(1);
  expect(mount).toHaveBeenCalledTimes(1);
});

test("test_use_mdmark_when_doc_changes", async () => {
  const { handle, mount } = fake();
  vi.doMock(MDMARK_URL, () => ({ mount }));
  const useMdmark = await loadHook();
  const ref = { current: document.createElement("div") };

  const view = renderHook(({ docId }) => useMdmark(ref, options("# A", docId)), {
    initialProps: { docId: "s@main:a.md" },
  });
  await waitFor(() => expect(mount).toHaveBeenCalledTimes(1));
  view.rerender({ docId: "s@main:b.md" });

  await waitFor(() => expect(mount).toHaveBeenCalledTimes(2));
  expect(handle.destroy.mock.invocationCallOrder[0]).toBeLessThan(defined(mount.mock.invocationCallOrder[1]));
});

test("test_use_mdmark_when_doc_changes_ready", async () => {
  const { mount } = fake();
  vi.doMock(MDMARK_URL, () => ({ mount }));
  const useMdmark = await loadHook();
  const ref = { current: document.createElement("div") };

  const view = renderHook(({ docId }) => useMdmark(ref, options("# A", docId)), {
    initialProps: { docId: "s@main:a.md" },
  });
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  view.rerender({ docId: "s@main:b.md" });

  expect(view.result.current.ready).toBe(false);
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  expect(mount).toHaveBeenCalledTimes(2);
});

test("test_use_mdmark_when_load_failed", async () => {
  vi.doMock("@/shared/adapters/mdmark", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    loadMdmark: vi.fn(() => Promise.reject(new Error("load failed"))),
  }));
  const errorLog = vi.fn();
  vi.doMock("@/shared/lib/logger", () => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: errorLog },
  }));
  const useMdmark = await loadHook();
  const ref = { current: document.createElement("div") };

  const { result } = renderHook(() => useMdmark(ref, options("# A")));

  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(errorLog.mock.calls[0]?.[0]).toBe("mdmark_load_failed");
});

test("test_use_mdmark_when_aliases", async () => {
  const { mount } = fake();
  vi.doMock(MDMARK_URL, () => ({ mount }));
  const useMdmark = await loadHook();
  const ref = { current: document.createElement("div") };
  const aliases = [
    { id: "scope", name: "作業範囲", aliases: ["scope"], description: "触ってよい範囲", aliasType: "term" },
  ];

  renderHook(() => useMdmark(ref, { ...(options("# A") as object), aliases } as never));

  await waitFor(() => expect(mount).toHaveBeenCalledTimes(1));
  const opts = (mount.mock.calls[0] as unknown[])[0] as { index: { terms: unknown[] } };
  expect(opts.index.terms).toHaveLength(1);
});

test("test_use_mdmark_when_base_changes", async () => {
  const { handle, mount } = fake();
  vi.doMock(MDMARK_URL, () => ({ mount }));
  const useMdmark = await loadHook();
  const ref = { current: document.createElement("div") };

  const view = renderHook(
    ({ baseMarkdown }) =>
      useMdmark(ref, { ...(options("# A") as object), baseMarkdown } as never),
    { initialProps: { baseMarkdown: null as string | null } },
  );
  await waitFor(() => expect(mount).toHaveBeenCalledTimes(1));
  view.rerender({ baseMarkdown: "# Z" });
  await waitFor(() => expect(handle.update).toHaveBeenCalledTimes(1));
  view.rerender({ baseMarkdown: null });
  await waitFor(() => expect(handle.update).toHaveBeenCalledTimes(2));

  expect(handle.update.mock.calls).toEqual([
    [{ markdown: "# A", baseMarkdown: "# Z" }],
    [{ markdown: "# A", baseMarkdown: null }],
  ]);
});

test("test_use_mdmark_when_callbacks_change", async () => {
  const { mount } = fake();
  vi.doMock(MDMARK_URL, () => ({ mount }));
  const useMdmark = await loadHook();
  const ref = { current: document.createElement("div") };
  const first = { onColumnsChange: vi.fn(), update: vi.fn() };
  const second = { onColumnsChange: vi.fn(), update: vi.fn(() => Promise.resolve()) };
  const props = (fns: typeof first) =>
    ({
      ...(options("# A") as object),
      onColumnsChange: fns.onColumnsChange,
      commentStore: { load: vi.fn(), save: vi.fn(), update: fns.update, remove: vi.fn() },
    }) as never;

  const view = renderHook(({ fns }) => useMdmark(ref, props(fns)), {
    initialProps: { fns: first },
  });
  await waitFor(() => expect(mount).toHaveBeenCalledTimes(1));
  view.rerender({ fns: second });
  const opts = (mount.mock.calls[0] as unknown[])[0] as {
    onColumnsChange: (event: unknown) => void;
    commentStore: { update: (target: unknown) => Promise<void> };
  };
  opts.onColumnsChange({ tableIndex: 0, hidden: ["a"] });
  await opts.commentStore.update({ docId: "s@main:a.md", id: "c1", body: "b" });

  expect(second.onColumnsChange).toHaveBeenCalledWith({ tableIndex: 0, hidden: ["a"] });
  expect(second.update).toHaveBeenCalledWith({ docId: "s@main:a.md", id: "c1", body: "b" });
  expect(first.onColumnsChange).not.toHaveBeenCalled();
  expect(mount).toHaveBeenCalledTimes(1);
});

test("test_to_mdmark_index", async () => {
  const { toMdmarkIndex } = await import("@/features/docs/shared/use-mdmark");
  const aliases = [
    {
      id: "scope",
      name: "作業範囲",
      aliases: ["scope", "担当範囲"],
      description: "触ってよい範囲",
      aliasType: "term",
      avoid: ["担当領域"],
    },
    {
      id: "settings",
      name: "設定のリファレンス",
      aliases: ["settings"],
      description: "設定のキーの一覧",
      aliasType: "doc",
    },
    { id: "serve", name: "起動", aliases: ["serve"], aliasType: "command", command: "dev-docs serve" },
  ];

  const index = toMdmarkIndex(aliases as never);

  expect(index.terms).toEqual([
    {
      id: "scope",
      term: "作業範囲",
      aliases: ["scope", "担当範囲"],
      meaning: "触ってよい範囲",
      avoid: ["担当領域"],
    },
  ]);
  expect(index.docs).toEqual([
    {
      id: "settings",
      path: "settings",
      title: "設定のリファレンス",
      description: "設定のキーの一覧",
      aliases: ["settings"],
    },
  ]);
});

test("test_use_mdmark_when_map_config", async () => {
  const { mount } = fake();
  vi.doMock(MDMARK_URL, () => ({ mount }));
  const useMdmark = await loadHook();
  const ref = { current: document.createElement("div") };

  renderHook(() => useMdmark(ref, options("# A")));

  await waitFor(() => expect(mount).toHaveBeenCalledTimes(1));
  const opts = (mount.mock.calls[0] as unknown[])[0] as {
    config: { map: { kinds: Record<string, unknown>; lines: Record<string, unknown> } };
  };
  expect(opts.config.map.kinds).toHaveProperty("question");
  expect(opts.config.map.lines).toHaveProperty("read");
  expect(opts.config.map.lines["-.->"]).toMatchObject({ dash: "dashed" });
  expect(opts.config.map.lines["==>"]).toMatchObject({ width: "thick" });
});

test("test_use_mdmark_when_mount_failed", async () => {
  const failure = new Error("mount failed");
  vi.doMock(MDMARK_URL, () => ({
    mount: () => {
      throw failure;
    },
  }));
  const errorLog = vi.fn();
  vi.doMock("@/shared/lib/logger", () => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: errorLog },
  }));
  const useMdmark = await loadHook();
  const ref = { current: document.createElement("div") };

  const { result } = renderHook(() => useMdmark(ref, options("# A")));

  await waitFor(() => {
    expect(result.current.error).toBe(failure);
  });
  expect(errorLog.mock.calls.map(([event]) => event as string)).toEqual(["mdmark_mount_failed"]);
  const { useMdmarkLoadError } = await import("@/shared/stores/mdmark-load-store");
  expect(renderHook(() => useMdmarkLoadError()).result.current).toBeNull();
});

test("test_use_mdmark_when_recovered", async () => {
  const { mount } = fake();
  const load = vi.fn(() => Promise.resolve({ mount }));
  load.mockRejectedValueOnce(new Error("load failed"));
  vi.doMock("@/shared/adapters/mdmark", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    loadMdmark: load,
  }));
  vi.doMock("@/shared/lib/logger", () => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }));
  const useMdmark = await loadHook();
  const ref = { current: document.createElement("div") };
  const view = renderHook(({ docId }) => useMdmark(ref, options("# A", docId)), {
    initialProps: { docId: "s@main:a.md" },
  });
  await waitFor(() => {
    expect(view.result.current.error).toBeTruthy();
  });

  view.rerender({ docId: "s@main:b.md" });

  await waitFor(() => {
    expect(view.result.current.ready).toBe(true);
  });
  expect(view.result.current.error).toBeNull();
  expect(mount).toHaveBeenCalledTimes(1);
  expect((mount.mock.calls[0] as unknown[])[0]).toMatchObject({ docId: "s@main:b.md" });
});

test("test_use_mdmark_when_other_recovered", async () => {
  const { mount } = fake();
  const load = vi.fn(() => Promise.resolve({ mount }));
  load.mockRejectedValueOnce(new Error("load failed"));
  vi.doMock("@/shared/adapters/mdmark", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    loadMdmark: load,
  }));
  vi.doMock("@/shared/lib/logger", () => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }));
  const useMdmark = await loadHook();
  const { requestMdmark } = await import("@/shared/stores/mdmark-load-store");
  const ref = { current: document.createElement("div") };
  const view = renderHook(() => useMdmark(ref, options("# A")));
  await waitFor(() => {
    expect(view.result.current.error).toBeTruthy();
  });
  const requestsUntilFailed = load.mock.calls.length;

  await act(async () => {
    await requestMdmark();
  });

  await waitFor(() => {
    expect(view.result.current.ready).toBe(true);
  });
  expect(requestsUntilFailed).toBe(1);
  expect(view.result.current.error).toBeNull();
  expect(mount).toHaveBeenCalledTimes(1);
});

test("test_use_mdmark_when_unmounted_before_recovered", async () => {
  const { mount } = fake();
  const load = vi.fn(() => Promise.resolve({ mount }));
  load.mockRejectedValueOnce(new Error("load failed"));
  vi.doMock("@/shared/adapters/mdmark", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    loadMdmark: load,
  }));
  vi.doMock("@/shared/lib/logger", () => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }));
  const useMdmark = await loadHook();
  const { requestMdmark } = await import("@/shared/stores/mdmark-load-store");
  const ref = { current: document.createElement("div") };
  const view = renderHook(() => useMdmark(ref, options("# A")));
  await waitFor(() => {
    expect(view.result.current.error).toBeTruthy();
  });

  view.unmount();
  await requestMdmark();

  expect(load).toHaveBeenCalledTimes(2);
  expect(mount).not.toHaveBeenCalled();
});

test("test_use_mdmark_when_no_comment_store", async () => {
  const { mount } = fake();
  vi.doMock(MDMARK_URL, () => ({ mount }));
  const useMdmark = await loadHook();
  const ref = { current: document.createElement("div") };

  renderHook(() => useMdmark(ref, { markdown: "# A", docId: "comment:c1" }));

  await waitFor(() => { expect(mount).toHaveBeenCalledTimes(1); });
  const { commentStore } = (mount.mock.calls[0] as unknown[])[0] as {
    commentStore: { load: (target: unknown) => Promise<unknown>; save: (target: unknown) => Promise<unknown> };
  };
  await expect(commentStore.load({ docId: "comment:c1" })).resolves.toEqual([]);
  await expect(commentStore.save({ docId: "comment:c1", comment: {} })).rejects.toThrow();
});
