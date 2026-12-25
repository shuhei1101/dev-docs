import { useInViewport } from "@mantine/hooks";
import { type Ref, useEffect, useRef, useState } from "react";

import { type MdmarkCommentStore, useMdmark } from "@/features/docs/doc-view/hooks/use-mdmark";
import classes from "@/features/docs/shared/comments/comment-body.module.css";

/** コメントの本文にはコメントを付けない */
const NO_COMMENTS: MdmarkCommentStore = {
  load: () => Promise.resolve([]),
  save: () => Promise.reject(new Error("コメントの本文にはコメントを付けられません")),
  update: () => Promise.resolve(),
  remove: () => Promise.resolve(),
};

/** 文書の一部ではないため、目次・先頭へ戻るボタン・見出しのリンクと開閉を出さない */
const CONFIG = {
  features: { "side-toc": false, "back-to-top": false, anchors: false, sections: false },
};

type CommentBodyProps = { id: string; body: string };

const PlainBody = ({ body, ref }: { body: string; ref?: Ref<HTMLDivElement> }) => (
  <div ref={ref} className={classes["plain"]}>
    {body}
  </div>
);

const DrawnBody = ({ id, body }: CommentBodyProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const { ready, error } = useMdmark(ref, {
    markdown: body,
    docId: `comment:${id}`,
    commentStore: NO_COMMENTS,
    config: CONFIG,
  });

  // mdmark はリンクを同じタブで開くため、描いた後に外部のリンクを別のタブで開く指定にする
  useEffect(() => {
    if (!ready) return;
    for (const anchor of ref.current?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? []) {
      if (!/^https?:/i.test(anchor.getAttribute("href") ?? "")) continue;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
    }
  }, [ready, body]);

  // 描けなかった本文は文字のまま出す。描く先の要素は、読み込みの失敗が解消したときに描けるように残す
  return (
    <>
      {error !== null && <PlainBody body={body} />}
      <div ref={ref} className={classes["body"]} />
    </>
  );
};

/** コメントの本文を Markdown として描く。件数が多くても一覧の表示を待たせないよう、画面に入ったコメントから描き、それまでは文字のまま出す */
export const CommentBody = ({ id, body }: CommentBodyProps) => {
  const { ref, inViewport } = useInViewport();
  const [seen, setSeen] = useState(false);
  if (inViewport && !seen) setSeen(true);
  return seen ? (
    <DrawnBody id={id} body={body} />
  ) : (
    <PlainBody ref={ref} body={body} />
  );
};
