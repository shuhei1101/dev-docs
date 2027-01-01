import { act, renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { useLocating } from "@/features/docs/doc-view/hooks/use-locating";
import type { DocComment } from "@/features/docs/shared/comments/comment-store";

const comment = (docId: string) => ({ id: "c1", docId }) as DocComment;

// 別の文書のコメントを選ぶと、その文書を 1 回開き、コメントを位置を示す対象にする（正常系）
test("test_use_locating", () => {
  const openDoc = vi.fn();
  const { result } = renderHook(() => useLocating("a", openDoc));

  act(() => result.current.locate(comment("b")));

  expect(openDoc).toHaveBeenCalledTimes(1);
  expect(openDoc).toHaveBeenCalledWith(comment("b"));
  expect(result.current.locating).toEqual(comment("b"));
});

// 開いている文書のコメントを選ぶと、文書を再度開かずに、コメントを位置を示す対象にする（正常系）
test("test_use_locating_when_same_doc", () => {
  const openDoc = vi.fn();
  const { result } = renderHook(() => useLocating("a", openDoc));

  act(() => result.current.locate(comment("a")));

  expect(openDoc).not.toHaveBeenCalled();
  expect(result.current.locating).toEqual(comment("a"));
});

// コメントの文書から別の文書へ移動すると、位置を示す対象を解除する（正常系）
test("test_use_locating_when_doc_left", () => {
  const { result, rerender } = renderHook(
    ({ docId }) => useLocating(docId, vi.fn()),
    { initialProps: { docId: "a" } },
  );
  act(() => result.current.locate(comment("b")));

  rerender({ docId: "b" });
  expect(result.current.locating).toEqual(comment("b"));

  rerender({ docId: "c" });
  expect(result.current.locating).toBeNull();
});

// 位置を示し終えると、位置を示す対象を解除する（正常系）
test("test_use_locating_when_located", () => {
  const { result } = renderHook(() => useLocating("a", vi.fn()));
  act(() => result.current.locate(comment("a")));

  act(() => result.current.onLocated());

  expect(result.current.locating).toBeNull();
});
