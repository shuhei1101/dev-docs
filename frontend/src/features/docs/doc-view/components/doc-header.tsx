import type { ReactNode } from "react";

import { Badge } from "@/shared/components/ui/badge";
import { formatJst } from "@/shared/lib/format";

type Props = {
  title: string;
  kind?: string;
  path?: string;
  updatedAt?: string;
  /** タイトルの横に出す操作（編集のボタン） */
  actions?: ReactNode;
  /** タイトルの代わりに描く要素（表示した場所で修正するときの、編集のボタンを持つタイトル） */
  titleNode?: ReactNode;
};

/** 文書のタイトルと情報（種類・パス・更新日時） */
export const DocHeader = ({ title, kind, path, updatedAt, actions, titleNode }: Props) => (
  <header className="space-y-2">
    <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border pb-2">
      {titleNode ?? <h1 className="min-w-0 text-doc-title font-doc-title wrap-anywhere">{title}</h1>}
      {actions}
    </div>
    {(kind !== undefined || path !== undefined) && (
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        {kind !== undefined && <Badge variant="secondary">{kind}</Badge>}
        {path !== undefined && (
          <code className="font-mono text-xs">{path}</code>
        )}
        {updatedAt !== undefined && (
          <time dateTime={updatedAt}>更新 {formatJst(updatedAt)}</time>
        )}
      </div>
    )}
  </header>
);
