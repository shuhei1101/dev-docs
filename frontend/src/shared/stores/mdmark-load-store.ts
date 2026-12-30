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

/**
 * 読み込みの失敗が解消したときに、`listener` を 1 回だけ呼ぶ。失敗していなければすぐに呼ぶ。戻り値で解除する。
 * `useMdmarkLoadError` を副作用の依存に加えると、失敗が確定した時点でも実行され、読み込みの要求が 1 回増える
 */
export const onMdmarkRecovered = (listener: () => void): (() => void) => {
  if (useMdmarkLoadStore.getState().error === null) {
    listener();
    return () => {};
  }
  const unsubscribe = useMdmarkLoadStore.subscribe((state) => {
    if (state.error !== null) return;
    unsubscribe();
    listener();
  });
  return unsubscribe;
};

/** 描き始めたときと `retryKey` が変わったときに mdmark の読み込みを要求し、読み込みの失敗を返却する */
export const useMdmarkLoad = (retryKey = ""): unknown => {
  useEffect(() => {
    void requestMdmark();
  }, [retryKey]);
  return useMdmarkLoadError();
};
