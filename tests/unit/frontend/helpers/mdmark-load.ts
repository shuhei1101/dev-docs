import { act } from "@testing-library/react";
import { onTestFinished, vi } from "vitest";

import { loadMdmark } from "@/shared/adapters/mdmark";
import { logger } from "@/shared/lib/logger";

/** `vi.mock("@/shared/adapters/mdmark", …)` の factory から呼ぶ、実際の読み込みを失敗に切り替えられる偽物 */
export const spyMdmarkAdapter = async (importOriginal: () => Promise<Record<string, unknown>>) => {
  const original = await importOriginal();
  return { ...original, loadMdmark: vi.fn(original["loadMdmark"] as typeof loadMdmark) };
};

/**
 * mdmark の読み込みを失敗させる。`recover` で成功に戻して、もう一度読み込む。
 * 読み込みの失敗はテストの間で共有されるため、テストの終わりにも戻す
 */
export const failMdmarkLoad = (message = "読み込みの失敗の理由") => {
  const load = vi.mocked(loadMdmark);
  const succeed = load.getMockImplementation();
  vi.spyOn(logger, "error").mockImplementation(() => {});
  load.mockRejectedValue(new Error(message));
  const allow = () => {
    if (succeed !== undefined) load.mockImplementation(succeed);
  };
  const recover = async () => {
    allow();
    const { requestMdmark } = await import("@/shared/stores/mdmark-load-store");
    await act(async () => {
      await requestMdmark();
    });
  };
  onTestFinished(recover);
  return { message, allow, recover };
};
