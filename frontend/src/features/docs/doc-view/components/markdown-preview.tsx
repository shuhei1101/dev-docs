import { useRef } from "react";

import classes from "@/features/docs/doc-view/components/markdown-preview.module.css";

import { useMdmark } from "@/features/docs/shared/use-mdmark";

type Props = { markdown: string; docId: string };

/** 編集中の Markdown を mdmark で描いたプレビュー */
export const MarkdownPreview = ({ markdown, docId }: Props) => {
  const ref = useRef<HTMLDivElement>(null);
  // プレビューと本文のブロックは文書の一部なので、右側の目次と先頭へ戻るボタンを出さない
  useMdmark(ref, {
    markdown,
    docId: `preview:${docId}`,
    config: { features: { "side-toc": false, "back-to-top": false } },
  });
  return <div ref={ref} className={classes["preview"]} />;
};
