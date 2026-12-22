import { Badge, Group, Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";

import classes from "@/features/docs/doc-view/components/doc-header.module.css";
import { formatJst } from "@/shared/lib/format";

type Props = {
  title: string;
  kind?: string | undefined;
  path?: string;
  updatedAt?: string;
  /** タイトルの横に出す操作（編集のボタン） */
  actions?: ReactNode;
  /** タイトルの代わりに描く要素（表示した場所で修正するときの、編集のボタンを持つタイトル） */
  titleNode?: ReactNode;
  /** 編集中か（狭い幅でタイトルの行と操作の行を分ける） */
  editing?: boolean;
};

/** 文書のタイトルと情報（種類・パス・更新日時） */
export const DocHeader = ({ title, kind, path, updatedAt, actions, titleNode, editing = false }: Props) => (
  <Stack component="header" gap="xs" className={classes["header"]}>
    <div className={classes["titleRow"]} data-editing={editing || undefined}>
      {titleNode ?? <h1 className={classes["title"]}>{title}</h1>}
      {actions !== undefined && actions !== null && <div className={classes["actions"]}>{actions}</div>}
    </div>
    {(kind !== undefined || path !== undefined) && (
      <Group gap="sm">
        {kind !== undefined && (
          <Badge variant="light" color="gray" radius="xl" title={kind} className={classes["kind"]}>
            {kind}
          </Badge>
        )}
        {path !== undefined && <code className={classes["path"]}>{path}</code>}
        {updatedAt !== undefined && (
          <Text component="time" size="sm" c="dimmed" dateTime={updatedAt}>
            更新 {formatJst(updatedAt)}
          </Text>
        )}
      </Group>
    )}
  </Stack>
);
