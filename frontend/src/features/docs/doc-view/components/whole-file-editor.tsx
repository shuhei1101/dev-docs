import { Alert, Badge, Button, Group, Input, Paper, Stack, Text, Textarea } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { useDeferredValue, useEffect, useState } from "react";

import classes from "@/features/docs/doc-view/components/whole-file-editor.module.css";
import { MarkdownPreview } from "@/features/docs/doc-view/components/markdown-preview";
import {
  PREVIEW_DELAY_MS,
  WHOLE_FILE,
  bodyEditKey,
  previewQueryOptions,
  upsertBodyEdit,
  usePendingBodyValue,
} from "@/features/docs/doc-view/edit";
import type { ConversionError, DocumentEdit } from "@/shared/api/generated/model";
import { FetchFailedAlert } from "@/shared/components/fetch-failed-alert";
import { MdmarkLoadFailedAlert } from "@/shared/components/mdmark-load-failed";
import { useMdmarkLoadError } from "@/shared/stores/mdmark-load-store";
import { usePendingEditsStore } from "@/shared/stores/pending-edits-store";

/** 値が `delayMs` 変わらなかったときの値（入力が止まった後に問い合わせる） */
const useSettledValue = (value: string, delayMs: number): string => {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
};

/** 直前の取得の失敗。次の取得の結果が出るまで残し、入力のたびに警告を点滅させない */
const useHeldFailure = (error: unknown, { recovered }: { recovered: boolean }): unknown => {
  const [failure, setFailure] = useState<unknown>(null);
  const next = recovered ? null : (error ?? failure);
  if (next !== failure) setFailure(next);
  return next;
};

type PreviewProps = {
  source: string;
  path: string;
  docId: string;
  initial: string;
  content: string;
  /** 元の内容から書き換えたか（書き換えていない間は文書の取得の `markdown` を出す） */
  enabled: boolean;
  onError: (error: ConversionError | null) => void;
};

/** 書き換えた YAML を変換したプレビュー（変換できない間は最後に変換できた内容） */
const YamlPreview = ({ source, path, docId, initial, content, enabled, onError }: PreviewProps) => {
  const preview = useQuery({ ...previewQueryOptions(source, path, content), enabled });
  const [last, setLast] = useState(initial);
  const next = enabled ? preview.data?.markdown : initial;
  // 変換できた応答: 最後に変換できた内容を更新する（描画の中で前の値から求める）
  if (next !== undefined && next !== null && next !== last) setLast(next);
  const failure = useHeldFailure(preview.error, {
    recovered: !enabled || (preview.isSuccess && !preview.isPlaceholderData),
  });
  const error = enabled ? (preview.data?.conversionError ?? null) : null;
  useEffect(() => onError(error), [error, onError]);
  return (
    <>
      {failure !== null && <FetchFailedAlert title="プレビューを表示できませんでした" error={failure} />}
      {enabled && preview.data?.fallback && (
        <Text size="xs" c="dimmed" mb="xs">
          この種類のプレビューは、配信元の変換を使用できないため標準の変換で表示しています。
        </Text>
      )}
      <MarkdownPreview markdown={last} docId={docId} />
    </>
  );
};

type Props = {
  source: string;
  /** 文書の取得の `path` */
  path: string;
  /** mdmark の `docId`（`{source}@{ref}:{path}`） */
  docId: string;
  /** 文書の取得の `markdown`（プレビューの最初の内容） */
  markdown: string | null;
  edit: DocumentEdit;
};

/** 元のファイルをエディタで書き換え、プレビューと並べる。書き換えはその場で編集中の変更に入れる */
export const WholeFileEditor = ({ source, path, docId, markdown, edit }: Props) => {
  const pending = usePendingBodyValue(source, edit, WHOLE_FILE);
  const draft = typeof pending === "string" ? pending : edit.source;
  const deferred = useDeferredValue(draft);
  const loadError = useMdmarkLoadError();
  const settled = useSettledValue(draft, PREVIEW_DELAY_MS);
  const [error, setError] = useState<ConversionError | null>(null);
  const invalid = edit.language === "yaml" && error !== null;
  const set = (value: string) =>
    upsertBodyEdit(source, edit, { path: WHOLE_FILE, label: "ファイル全体", before: edit.source, value });
  const revert = () => usePendingEditsStore.getState().remove(source, bodyEditKey(edit, WHOLE_FILE));
  return (
    <Stack gap="sm" className={classes["container"]}>
      {invalid && (
        <Alert color="red" role="alert" icon={<CircleAlert aria-hidden="true" />} title="YAML として解析できません">
          {typeof error.line === "number" && (
            <>
              {error.line} 行 {error.column} 列:{" "}
            </>
          )}
          {error.detail}。このままでは差分確認とコミットでエラーが発生します。
        </Alert>
      )}
      <div className={classes["columns"]}>
        <Stack gap="xs" className={classes["editorColumn"]}>
          <Group gap="xs" wrap="nowrap">
            <Input.Label htmlFor="whole-file" className={classes["fileLabel"]}>
              {edit.filePath}
            </Input.Label>
            {pending !== undefined && (
              <>
                <Badge variant="outline" className={classes["noShrink"]}>
                  変更あり
                </Badge>
                <Button variant="subtle" className={classes["revert"]} onClick={revert}>
                  元に戻す
                </Button>
              </>
            )}
          </Group>
          <Textarea
            id="whole-file"
            value={draft}
            error={invalid}
            autosize
            minRows={20}
            classNames={{ input: classes["editor"] }}
            onChange={(event) => set(event.target.value)}
          />
        </Stack>
        <Paper component="section" aria-label="プレビュー" withBorder className={classes["preview"]}>
          {loadError !== null && (
            <MdmarkLoadFailedAlert title="プレビューを表示できませんでした" error={loadError} />
          )}
          {edit.language === "markdown" ? (
            <MarkdownPreview markdown={deferred} docId={docId} />
          ) : (
            <YamlPreview
              source={source}
              path={path}
              docId={docId}
              initial={markdown ?? ""}
              content={settled}
              enabled={settled !== edit.source}
              onError={setError}
            />
          )}
        </Paper>
      </div>
    </Stack>
  );
};
