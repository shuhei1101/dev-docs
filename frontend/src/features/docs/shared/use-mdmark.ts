import { type RefObject, useEffect, useRef, useState } from "react";

import type { AliasItem } from "@/shared/api/generated/model";
import { logger } from "@/shared/lib/logger";
import { onMdmarkRecovered, requestMdmark, useMdmarkLoadError } from "@/shared/stores/mdmark-load-store";

import diagramKinds from "../../../../../src/dev_docs/features/convert/diagram_kinds.json";

/** 変換が出す map の範囲の Mermaid のクラスの `map.kinds` と線の名前・矢印の `map.lines`（結合テストの mdmark の点検も同じファイルを使用する） */
export const MDMARK_MAP = {
  ...diagramKinds.map,
  lines: { ...diagramKinds.map.lines, ...diagramKinds.arrows },
};

export type MdmarkComment = {
  id: string;
  quote: string;
  prefix: string;
  suffix: string;
  body: string;
};

export type MdmarkCommentDraft = Omit<MdmarkComment, "id">;

export type MdmarkCommentStore = {
  load: (target: { docId: string }) => Promise<MdmarkComment[]>;
  save: (target: {
    docId: string;
    comment: MdmarkCommentDraft;
  }) => Promise<MdmarkComment>;
  update: (target: { docId: string; id: string; body: string }) => Promise<void>;
  remove: (target: { docId: string; id: string }) => Promise<void>;
};

/** コメントを付けない本文（プレビュー・コメントの本文）のストア */
const NO_COMMENTS: MdmarkCommentStore = {
  load: () => Promise.resolve([]),
  save: () => Promise.reject(new Error("この本文にはコメントを付けられません")),
  update: () => Promise.resolve(),
  remove: () => Promise.resolve(),
};

/** `onColumnsChange` が受け取る列の表示（`tableIndex` は列の表示・非表示の機能を持つ表だけの出る順の番号） */
export type MdmarkColumnsChange = { tableIndex: number; hidden: string[] };

export type MdmarkColumnsChangeHandler = (event: MdmarkColumnsChange) => void;

export type MdmarkOptions = {
  markdown: string;
  docId: string;
  /** 文書の取得の `aliases`（mdmark の索引にして指定する） */
  aliases?: AliasItem[] | undefined;
  /** 省くと、コメントを付けない空のストアを使用する */
  commentStore?: MdmarkCommentStore;
  /** 機能のオン・オフ（`comments` は既定でオフ） */
  config?: { features?: Record<string, boolean>; map?: typeof MDMARK_MAP };
  /** 1 つの改行を改行として描くか（mdmark の既定は false） */
  breaks?: boolean;
  /** 見出しに `id` を付け、URL の `#` の見出しへ移動するか（mdmark の既定は true） */
  headingIds?: boolean;
  /** 比較元の本文（変わった箇所を本文で強調する。null は強調しない） */
  baseMarkdown?: string | null;
  /** 列の表示・非表示の機能を持つ表で列を出し入れしたとき */
  onColumnsChange?: MdmarkColumnsChangeHandler;
};

export type MdmarkIndexDoc = {
  id: string;
  path: string;
  title: string;
  description?: string;
  aliases: string[];
};

export type MdmarkIndexTerm = {
  id: string;
  term: string;
  aliases: string[];
  meaning: string;
  avoid?: string[];
};

export type MdmarkIndex = { docs: MdmarkIndexDoc[]; terms: MdmarkIndexTerm[] };

type MdmarkMountOptions = Omit<MdmarkOptions, "aliases"> & { index: MdmarkIndex };

export type MdmarkHandle = {
  update: (options: { markdown: string; baseMarkdown?: string | null }) => void;
  destroy: () => void;
  reloadComments: () => Promise<void>;
  focusComment: (id: string) => void;
};

type MdmarkMountModule = {
  mount: (options: MdmarkMountOptions & { el: HTMLElement }) => MdmarkHandle;
};

/** 文書の取得の `aliases` を mdmark の `opts.index`（`docs`・`terms`）にする */
export const toMdmarkIndex = (aliases: AliasItem[]): MdmarkIndex => {
  const terms: MdmarkIndexTerm[] = [];
  const docs: MdmarkIndexDoc[] = [];
  for (const item of aliases) {
    if (item.aliasType === "term") {
      // 説明の無い用語は mdmark が除くので含めない
      if (!item.description) continue;
      terms.push({
        id: item.id,
        term: item.name,
        aliases: item.aliases,
        meaning: item.description,
        ...(item.avoid ? { avoid: item.avoid } : {}),
      });
    } else if (item.aliasType === "doc") {
      docs.push({
        id: item.id,
        path: item.id,
        title: item.name,
        ...(item.description ? { description: item.description } : {}),
        aliases: item.aliases,
      });
    }
  }
  return { docs, terms };
};

type State = {
  handle: MdmarkHandle | null;
  ready: boolean;
  error: unknown;
  /** `handle` が描いている文書 */
  docId: string | null;
};

/** 要素に mdmark で本文を描き、本文の変更で `update`、アンマウントするときに `destroy` する。`ready` は今の文書を描き終えたとき `true` */
export const useMdmark = (
  ref: RefObject<HTMLElement | null>,
  options: MdmarkOptions,
): State => {
  const [state, setState] = useState<State>({
    handle: null,
    ready: false,
    error: null,
    docId: null,
  });
  const loadError = useMdmarkLoadError();
  const latest = useRef(options);
  const rendered = useRef({
    markdown: options.markdown,
    baseMarkdown: options.baseMarkdown ?? null,
  });
  useEffect(() => {
    latest.current = options;
  });

  // 文書が変わったら破棄して再描画する
  useEffect(() => {
    let cancelled = false;
    let handle: MdmarkHandle | null = null;
    let stopWaiting = () => {};
    const draw = async () => {
      try {
        const module = (await requestMdmark()) as MdmarkMountModule | null;
        const element = ref.current;
        if (cancelled || element === null) return;
        if (module === null) {
          // 読み込みの失敗は loadError が持つ。別の部品が再取得に成功したら描く
          stopWaiting = onMdmarkRecovered(() => void draw());
          return;
        }
        const { aliases = [], ...rest } = latest.current;
        const baseMarkdown = rest.baseMarkdown ?? null;
        rendered.current = { markdown: rest.markdown, baseMarkdown };
        // mount は文書ごとに 1 回のため、関数は呼ばれたときの最新の options の関数を呼ぶ
        const current = () => latest.current;
        const store = () => current().commentStore ?? NO_COMMENTS;
        handle = module.mount({
          el: element,
          ...rest,
          baseMarkdown,
          config: { ...rest.config, map: MDMARK_MAP },
          index: toMdmarkIndex(aliases),
          commentStore: {
            load: (target) => store().load(target),
            save: (target) => store().save(target),
            update: (target) => store().update(target),
            remove: (target) => store().remove(target),
          },
          onColumnsChange: (event) => current().onColumnsChange?.(event),
        });
        setState({
          handle,
          ready: true,
          error: null,
          docId: latest.current.docId,
        });
      } catch (error) {
        if (cancelled) return;
        logger.error("mdmark_mount_failed", { error });
        setState({ handle: null, ready: false, error, docId: null });
      }
    };
    void draw();
    return () => {
      cancelled = true;
      stopWaiting();
      handle?.destroy();
    };
  }, [options.docId, ref]);

  // 同じ文書で本文か比較元が変わったら更新する
  const { handle } = state;
  const mounted = state.docId === options.docId;
  const baseMarkdown = options.baseMarkdown ?? null;
  useEffect(() => {
    if (!mounted || handle === null) return;
    const previous = rendered.current;
    if (previous.markdown === options.markdown && previous.baseMarkdown === baseMarkdown)
      return;
    rendered.current = { markdown: options.markdown, baseMarkdown };
    handle.update({ markdown: options.markdown, baseMarkdown });
  }, [handle, mounted, options.markdown, baseMarkdown]);

  return { ...state, ready: state.ready && mounted, error: loadError ?? state.error };
};
