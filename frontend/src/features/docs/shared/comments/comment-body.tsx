import { useInViewport } from "@mantine/hooks";
import { type Ref, useEffect, useRef, useState } from "react";

import classes from "@/features/docs/shared/comments/comment-body.module.css";
import type { DocComment } from "@/features/docs/shared/comments/comment-store";
import { useMdmark } from "@/features/docs/shared/use-mdmark";

/** 文書の一部ではないため、目次・先頭へ戻るボタン・見出しのリンクと開閉を出さない */
const CONFIG = {
  features: { "side-toc": false, "back-to-top": false, anchors: false, sections: false },
};

/** コメントした文書の画面の URL */
const documentUrl = ({ source, path }: DocComment): URL =>
  new URL(`/${[source, ...path.split("/")].map(encodeURIComponent).join("/")}`, window.location.origin);

/** コメントした文書とリビジョンを基準に解決した URL */
const resolveHref = (href: string, comment: DocComment): string => {
  const url = new URL(href, documentUrl(comment));
  const sameSource = url.pathname.startsWith(`/${encodeURIComponent(comment.source)}/`);
  if (sameSource && comment.ref !== null) url.searchParams.set("rev", comment.ref);
  return url.href;
};

/** 描いた本文のリンクを別のタブで開く指定にし、相対リンクと `#` のみのリンクを、コメントした文書を基準にした URL に書き換える */
export const openLinksInNewTab = ({ root, comment }: { root: HTMLElement; comment: DocComment }) => {
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const href = anchor.getAttribute("href") ?? "";
    const external = /^(?:https?:|\/\/)/i.test(href);
    if (!external && /^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
    if (!external) anchor.href = resolveHref(href, comment);
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
  }
};

type CommentBodyProps = { comment: DocComment };

const PlainBody = ({ body, ref }: { body: string; ref?: Ref<HTMLDivElement> }) => (
  <div ref={ref} className={classes["plain"]}>
    {body}
  </div>
);

const DrawnBody = ({ comment }: CommentBodyProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const { ready, error } = useMdmark(ref, {
    markdown: comment.body,
    docId: `comment:${comment.id}`,
    config: CONFIG,
    breaks: true,
    headingIds: false,
  });

  useEffect(() => {
    if (ready && ref.current !== null) openLinksInNewTab({ root: ref.current, comment });
  }, [ready, comment]);

  // 描けなかった本文は文字のまま出す。描く先の要素は、読み込みの失敗が解消したときに描けるように残す
  return (
    <>
      {error !== null && <PlainBody body={comment.body} />}
      <div ref={ref} className={classes["body"]} />
    </>
  );
};

/** コメントの本文を Markdown として描く。件数が多くても一覧の表示を待たせないよう、画面に入ったコメントから描き、それまでは文字のまま出す */
export const CommentBody = ({ comment }: CommentBodyProps) => {
  const { ref, inViewport } = useInViewport();
  const [seen, setSeen] = useState(false);
  if (inViewport && !seen) setSeen(true);
  return seen ? <DrawnBody comment={comment} /> : <PlainBody ref={ref} body={comment.body} />;
};
