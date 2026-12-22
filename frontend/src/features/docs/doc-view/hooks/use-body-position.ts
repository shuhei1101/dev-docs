import {
  useElementScrollRestoration,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { type RefObject, useEffect, useRef } from "react";

type BodyPositionOptions = {
  /** 本文の要素。スクロールする領域は、祖先の `data-scroll-restoration-id="doc-body"` の要素 */
  ref: RefObject<HTMLElement | null>;
  /** 今の `docId` の本文を描き終えたか */
  ready: boolean;
  docId: string;
  /** 項目の `id` から見出しの ID への対応 */
  itemAnchors: Record<string, string>;
};

/** `hash` が項目の `id` なら、置き換える見出しの ID を返却する（置き換えが不要なら undefined） */
const findAnchor = (
  itemAnchors: Record<string, string>,
  hash: string,
): string | undefined => {
  const anchor = Object.hasOwn(itemAnchors, hash)
    ? itemAnchors[hash]
    : undefined;
  return anchor === hash ? undefined : anchor;
};

/** 本文を描き終えた後に、保存したスクロール位置を復元するか、URL の `#` 以降が指す見出しへ移る */
export const useBodyPosition = ({
  ref,
  ready,
  docId,
  itemAnchors,
}: BodyPositionOptions): void => {
  const navigate = useNavigate();
  // `location` は次の文書を取得する間も先に変わるので、描画が確定した位置を使用する
  const location = useRouterState({
    select: (state) => state.resolvedLocation,
  });
  const saved = useElementScrollRestoration({ id: "doc-body" });
  const savedTop = saved?.scrollY;
  const entry = location && (location.state.__TSR_key ?? location.href);
  const hash = location?.hash ?? "";
  // 前回処理した履歴の項目と文書
  const handled = useRef<{ entry: string; docId: string } | null>(null);
  // 項目の `id` を置き換えた見出しの ID（置き換えた後の履歴の項目を処理するまで持つ）
  const replaced = useRef<string | null>(null);

  useEffect(() => {
    if (!ready || entry === undefined || handled.current?.entry === entry)
      return;
    const area = ref.current?.closest<HTMLElement>(
      '[data-scroll-restoration-id="doc-body"]',
    );
    const isReplaced = replaced.current === hash;
    replaced.current = null;

    // 戻る・進む・再読み込み: 見出しへの移動より、保存した位置を優先する
    if (savedTop !== undefined) {
      if (area) area.scrollTop = savedTop;
      handled.current = { entry, docId };
      return;
    }

    // 項目の `id` を指す URL: 履歴を追加せずに見出しの ID へ置き換え、置き換えた後の履歴の項目で移る
    const anchor = isReplaced ? undefined : findAnchor(itemAnchors, hash);
    if (anchor !== undefined) {
      replaced.current = anchor;
      void navigate({ to: ".", search: true, hash: anchor, replace: true });
      return;
    }

    // ルーターは `#` のある URL で本文の領域を先頭に戻さないので、別の文書を開いたときは先頭に戻す
    if (area && handled.current?.docId !== docId) area.scrollTop = 0;
    // ルーターの移動では `hashchange` が発火しないので、発火させて見出しへの移動を mdmark に任せる
    if (hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
    handled.current = { entry, docId };
  }, [ref, ready, docId, itemAnchors, navigate, entry, hash, savedTop]);
};
