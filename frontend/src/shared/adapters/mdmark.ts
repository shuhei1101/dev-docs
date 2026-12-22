import type { DetailedHTMLProps, HTMLAttributes, Ref } from "react";

import mdmarkVersionIni from "../../../../mdmark-version.ini?raw";

/** タグを読み込む、バージョンより前の部分（jsDelivr の npm。integrity は付けない） */
export const MDMARK_NPM_BASE = "https://cdn.jsdelivr.net/npm/@shuhei_nishikawa/mdmark@";

/** `develop` と commit の SHA を読み込む、バージョンより前の部分（jsDelivr の GitHub。integrity は付けない） */
export const MDMARK_GITHUB_BASE = "https://cdn.jsdelivr.net/gh/shuhei1101/mdmark@";

/** npm から読み込む値（タグ `v{x}.{y}.{z}`）の形式 */
export const MDMARK_TAG = /^v\d+\.\d+\.\d+$/;

/** 画面の配信が `index.html` に入れる、mdmark のバージョンの meta の name */
export const MDMARK_VERSION_META = "mdmark-version";

/** meta が無いとき（Vite の開発サーバーなど）に読み込む mdmark のバージョン（追従しているタグ） */
export const DEFAULT_MDMARK_VERSION = mdmarkVersionIni.split("\n", 1)[0] ?? "";

export type MdmarkTableValue = string | number | null | string[];

export type MdmarkTableRow = {
  key: string;
  values: Record<string, MdmarkTableValue>;
  editable?: boolean;
  className?: string;
  cellClassNames?: Record<string, string>;
};

export type MdmarkTableColumn = {
  key: string;
  title: string;
  pinned?: boolean;
  editable?: boolean;
  sortable?: boolean;
  addInput?: boolean;
  render?: (args: { value: MdmarkTableValue; row: MdmarkTableRow }) => Node;
};

type MdmarkFeatureToggle = { enabled?: boolean };

export type MdmarkTableAddFeature = MdmarkFeatureToggle & {
  keyTitle?: string;
  emptyKeyMessage?: string;
  duplicateKeyMessage?: string;
  validateKey?: (args: { key: string; values: Record<string, string> }) => string | null;
};

export type MdmarkTableFeatures = {
  sort?: MdmarkFeatureToggle;
  pin?: MdmarkFeatureToggle;
  resize?: MdmarkFeatureToggle;
  count?: MdmarkFeatureToggle;
  columns?: MdmarkFeatureToggle;
  reorder?: MdmarkFeatureToggle;
  add?: MdmarkTableAddFeature;
};

/** 表の状態（画面は中身を参照せず、`mdmark-table-state` の `detail` を保存して次に描き始めるときに代入する） */
export type MdmarkTableState = Record<string, unknown>;

export type MdmarkTableElement = HTMLElement & {
  columns: MdmarkTableColumn[];
  rows: MdmarkTableRow[];
  features: MdmarkTableFeatures;
  editCaret: "select" | "pointer";
  state: MdmarkTableState;
  focusRow: (key: string) => void;
};

/** `mdmark-cell-edit` の `detail` */
export type MdmarkCellEditDetail = {
  key: string;
  column: string;
  oldValue: MdmarkTableValue;
  value: string;
};

/** `mdmark-row-add` の `detail`（`addInput: false` の列のキーを含まない） */
export type MdmarkRowAddDetail = { key: string; values: Record<string, string> };

export type MdmarkCommentListItem = {
  id: string;
  docId?: string;
  docTitle?: string;
  quote?: string;
  location?: string;
  body: string;
  createdAt: string;
};

export type MdmarkCommentListAction = { key: string; label: string };

export type MdmarkCommentListElement = HTMLElement & {
  comments: MdmarkCommentListItem[];
  selected: string[];
  actions: MdmarkCommentListAction[];
  quoteLines: number;
  emptyText: string;
  externalForm: boolean;
  renderBody: (comment: MdmarkCommentListItem) => Node;
};

/** `mdmark-comment-edit-request` の `detail` */
export type MdmarkCommentEditRequestDetail = { id: string };

/** mdmark のモジュール（利用側が使用する関数の型は利用側が指定する） */
export type MdmarkModule = Record<string, unknown>;

type MdmarkElementAttributes<E> = Pick<
  DetailedHTMLProps<HTMLAttributes<E>, E>,
  "className" | "aria-label"
> & { ref?: Ref<E | null> };

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- JSX の組み込み要素の拡張は namespace の宣言のマージで行う
  namespace JSX {
    // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- 組み込み要素の型は interface の宣言のマージで追加する
    interface IntrinsicElements {
      "mdmark-table": MdmarkElementAttributes<MdmarkTableElement>;
      "mdmark-comment-list": MdmarkElementAttributes<MdmarkCommentListElement>;
    }
  }
}

/** meta のバージョンから mdmark の JS と CSS の URL を組み立てる */
export const mdmarkUrls = (doc: Document = document): { js: string; css: string } => {
  const content = doc.head
    .querySelector<HTMLMetaElement>(`meta[name="${MDMARK_VERSION_META}"]`)
    ?.content.trim();
  const version = content || DEFAULT_MDMARK_VERSION;
  // npm のバージョンは、タグの先頭の v を除いた値
  const base = MDMARK_TAG.test(version)
    ? `${MDMARK_NPM_BASE}${version.slice(1)}`
    : `${MDMARK_GITHUB_BASE}${version}`;
  return { js: `${base}/dist/index.js`, css: `${base}/dist/index.css` };
};

let loading: Promise<MdmarkModule> | null = null;

/** スタイルを `document.head` に 1 回だけ追加する */
const ensureStylesheet = (css: string): void => {
  if (document.head.querySelector(`link[href="${css}"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = css;
  document.head.append(link);
};

/** mdmark の配布物をモジュールの中で 1 回だけ読み込む（読み込むとカスタム要素を登録する） */
export const loadMdmark = (): Promise<MdmarkModule> => {
  const { js, css } = mdmarkUrls();
  ensureStylesheet(css);
  loading ??= (import(/* @vite-ignore */ js) as Promise<MdmarkModule>).catch(
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
};
