import { useEffect } from "react";
import { create } from "zustand";

import { type MdmarkModule, loadMdmark } from "@/shared/adapters/mdmark";
import { logger } from "@/shared/lib/logger";

type MdmarkLoadState = {
  /** 最後の読み込みの失敗（失敗していなければ null） */
  error: unknown;
};

const useMdmarkLoadStore = create<MdmarkLoadState>()(() => ({ error: null }));

/** mdmark の配布物を読み込む。失敗はストアに記録し、null を返却する */
export const requestMdmark = async (): Promise<MdmarkModule | null> => {
  try {
    const module = await loadMdmark();
    useMdmarkLoadStore.setState({ error: null });
    return module;
  } catch (error) {
    // 並行する要求は同じ例外を受け取るため、1 回だけ記録する
    if (useMdmarkLoadStore.getState().error !== error) {
      logger.error("mdmark_load_failed", { error });
      useMdmarkLoadStore.setState({ error });
    }
    return null;
  }
};

/** mdmark の読み込みの失敗を購読する（読み込みは始めない） */
export const useMdmarkLoadError = (): unknown => useMdmarkLoadStore((state) => state.error);

/** 描き始めたときと `retryKey` が変わったときに mdmark の読み込みを要求し、読み込みの失敗を返却する */
export const useMdmarkLoad = (retryKey = ""): unknown => {
  useEffect(() => {
    void requestMdmark();
  }, [retryKey]);
  return useMdmarkLoadError();
};
