/** 本文の Markdown と、本文の URL に入れたリビジョン */
export type LinkSource = { markdown: string; linkRef: string | null };

/** リンクと画像の URL（`](` の後ろから、空白か `)` の手前まで） */
const LINK_URL = /(?<=\]\()[^\s)]+/g;

/** 本文の画像の取得の URL（`ref` の値の前・`ref` の値・後ろ） */
const IMAGE_URL = /^(\/_api\/sources\/[^/]+\/files\/[^?#]*\?ref=)([^&#]*)(.*)$/;

/** GitHub のファイル・フォルダの URL（リビジョンの前・リビジョンとパス・`?` か `#` 以降） */
const GITHUB_URL =
  /^(https:\/\/github\.com\/[^/]+\/[^/]+\/(?:blob|tree)\/)([^?#]*)(.*)$/;

/** 変換が作成した形式の URL から、リビジョンを除いた対象のキーを求める（該当しない URL は null） */
const targetKey = ({
  url,
  linkRef,
}: {
  url: string;
  linkRef: string;
}): string | null => {
  const [, before, path = "", after = ""] =
    IMAGE_URL.exec(url) ?? GITHUB_URL.exec(url) ?? [];
  // 変換が作成した形式でない
  if (before === undefined) return null;
  // リビジョンは `/` を含む場合があるため、GitHub の URL は `linkRef` と同じ数のセグメントを取る
  const count = GITHUB_URL.test(url) ? linkRef.split("/").length : 1;
  const segments = path.split("/");
  const ref = segments.slice(0, count).join("/");
  const rest = segments.slice(count).join("/");
  try {
    return decodeURIComponent(ref) === linkRef
      ? `${before}${rest}${after}`
      : null;
  } catch {
    // デコードできないリビジョンは、変換が作成した URL ではない
    return null;
  }
};

/** 比較元の本文の画像と GitHub の URL のうち、リビジョンのみが異なる URL を、比較先の本文の URL に置き換える */
export const alignBaseLinks = ({
  base,
  head,
}: {
  base: LinkSource;
  head: LinkSource;
}): string => {
  const { linkRef: baseRef } = base;
  const { linkRef: headRef } = head;
  if (baseRef === null || headRef === null) return base.markdown;
  const headUrls = new Map<string, string>();
  for (const [url] of head.markdown.matchAll(LINK_URL)) {
    const key = targetKey({ url, linkRef: headRef });
    if (key !== null) headUrls.set(key, url);
  }
  return base.markdown.replace(LINK_URL, (url) => {
    const key = targetKey({ url, linkRef: baseRef });
    return key === null ? url : (headUrls.get(key) ?? url);
  });
};
