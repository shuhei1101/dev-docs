import { Badge, Button, Code, Group, Input, Paper, Stack, Textarea } from "@mantine/core";
import { type RefObject, useDeferredValue, useRef } from "react";

import classes from "@/features/docs/doc-view/components/markdown-field-panel.module.css";

import { MarkdownPreview } from "@/features/docs/doc-view/components/markdown-preview";
import { bodyEditKey, upsertBodyEdit, usePendingBodyValue } from "@/features/docs/doc-view/edit";
import type { DocumentEdit, EditBlock } from "@/shared/api/generated/model";
import { MdmarkLoadFailedNotice } from "@/shared/components/mdmark-load-failed";
import { SidePanel } from "@/shared/components/side-panel/side-panel";
import { useMdmarkLoadError } from "@/shared/stores/mdmark-load-store";
import { usePendingEditsStore } from "@/shared/stores/pending-edits-store";

type FormProps = {
  source: string;
  docId: string;
  edit: DocumentEdit;
  block: EditBlock;
  editorRef: RefObject<HTMLTextAreaElement | null>;
};

/** Markdown の文字列の項目の、エディタとプレビュー。書き換えはその場で編集中の変更に入れる */
const MarkdownFieldForm = ({ source, docId, edit, block, editorRef }: FormProps) => {
  const before = typeof block.value === "string" ? block.value : "";
  const pending = usePendingBodyValue(source, edit, block.path);
  const draft = typeof pending === "string" ? pending : before;
  const deferred = useDeferredValue(draft);
  const loadError = useMdmarkLoadError();
  const set = (value: string) =>
    upsertBodyEdit(source, edit, { path: block.path, label: block.label, before, value });
  const revert = () => usePendingEditsStore.getState().remove(source, bodyEditKey(edit, block.path));
  return (
    <Stack gap="sm">
      <Stack gap="xs">
        <Group gap="xs">
          <Input.Label htmlFor="markdown-field">本文</Input.Label>
          {pending !== undefined && (
            <>
              <Badge variant="outline">
                変更あり
              </Badge>
              <Button variant="subtle" className={classes["revert"]} onClick={revert}>
                元に戻す
              </Button>
            </>
          )}
        </Group>
        <Textarea
          ref={editorRef}
          id="markdown-field"
          value={draft}
          autosize
          minRows={12}
          classNames={{ input: classes["editor"] }}
          onChange={(event) => set(event.target.value)}
        />
      </Stack>
      <Paper component="section" aria-label="プレビュー" withBorder p="sm">
        {/* 本文の側に警告が出ているため、読み上げない */}
        {loadError !== null && (
          <MdmarkLoadFailedNotice title="プレビューを表示できませんでした" announce={false} />
        )}
        <MarkdownPreview markdown={deferred} docId={`${docId}#${block.path}`} />
      </Paper>
    </Stack>
  );
};

type Props = {
  source: string;
  /** mdmark の `docId`（`{source}@{ref}:{path}`） */
  docId: string;
  edit: DocumentEdit;
  /** 編集する項目（null は閉じている） */
  block: EditBlock | null;
  onClose: () => void;
};

/** 表示した場所で Markdown の文字列の項目を編集する、画面の横のパネル */
export const MarkdownFieldPanel = ({ source, docId, edit, block, onClose }: Props) => {
  // パネルを開いたらエディタへフォーカスを移す
  const editorRef = useRef<HTMLTextAreaElement>(null);
  return (
    <SidePanel
      opened={block !== null}
      onClose={onClose}
      title={`${block?.label ?? ""} の編集`}
      description={<Code>{block?.path ?? ""}</Code>}
      size="md"
      narrowHeight="tall"
      bodyClassName={classes["body"]}
      initialFocus={editorRef}
    >
      {block !== null && (
        <MarkdownFieldForm
          key={block.path}
          source={source}
          docId={docId}
          edit={edit}
          block={block}
          editorRef={editorRef}
        />
      )}
    </SidePanel>
  );
};
