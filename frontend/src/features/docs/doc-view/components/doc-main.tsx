import { Stack } from "@mantine/core";

import classes from "@/features/docs/doc-view/components/doc-main.module.css";
import { ConversionErrorAlert } from "@/features/docs/doc-view/components/conversion-error-alert";
import { DiffBanner } from "@/features/docs/doc-view/components/diff-banner";
import { DocBody } from "@/features/docs/doc-view/components/doc-body";
import { DocBreadcrumb } from "@/features/docs/doc-view/components/doc-breadcrumb";
import { DocEditBar } from "@/features/docs/doc-view/components/doc-edit-bar";
import { DocFieldEditor, EditableTitle } from "@/features/docs/doc-view/components/doc-field-editor";
import { DocHeader } from "@/features/docs/doc-view/components/doc-header";
import { EmptyTab } from "@/features/docs/doc-view/components/empty-tab";
import { WholeFileEditor } from "@/features/docs/doc-view/components/whole-file-editor";
import { docEditOf } from "@/features/docs/doc-view/edit";
import type { ActivePage } from "@/features/docs/doc-view/nav";
import type { BaseDocument } from "@/features/docs/doc-view/queries";
import type { DocEditMode, DocViewSearch } from "@/features/docs/doc-view/search";
import { type DocComment, docIdOf } from "@/features/docs/shared/comments/comment-store";
import type {
  DocumentResponse,
  EditBlock,
  NavTab,
  RefsResponse,
} from "@/shared/api/generated/model";

type Props = {
  doc: DocumentResponse;
  active: ActivePage;
  search: DocViewSearch;
  refs: RefsResponse | undefined;
  emptyTab: NavTab | null;
  busy: boolean;
  onCommentSaved: () => void;
  locating: DocComment | null;
  onLocated: () => void;
  /** コメントのパネルが閉じるのを待っているか（`DocBody` へそのまま指定する） */
  closing: boolean;
  commentPanelOpen: boolean;
  onCovered: () => void;
  /** 比較元の本文・表のキー・URL に入れたリビジョン（`DocBody` へそのまま指定する） */
  baseMarkdown?: BaseDocument | null;
  onRetry: () => void;
  onCompare: (rev: string | undefined, base: string) => void;
  onClearDiff: () => void;
  onEditModeChange: (mode: DocEditMode | undefined) => void;
  onMarkdownFieldOpen: (block: EditBlock) => void;
};

type ContentProps = Omit<Props, "emptyTab" | "busy"> & { editMode: DocEditMode | undefined };

/** 本文か、編集の表示（表示した場所で修正・ファイル全体の編集） */
const DocBodyOrEditor = ({ doc, editMode, ...handlers }: ContentProps) => {
  const edit = docEditOf(doc);
  // 編集できない文書は URL の `edit` を無視して本文を出す
  if (edit !== null && editMode === "file") {
    return (
      <WholeFileEditor
        key={doc.path}
        source={doc.source}
        path={doc.path}
        docId={docIdOf(doc)}
        markdown={doc.markdown ?? null}
        edit={edit}
      />
    );
  }
  if (edit !== null && editMode === "fields" && edit.language === "yaml") {
    return (
      <DocFieldEditor
        source={doc.source}
        docId={docIdOf(doc)}
        edit={edit}
        onMarkdownOpen={handlers.onMarkdownFieldOpen}
      />
    );
  }
  return (
    <DocBody
      document={doc}
      onCommentSaved={handlers.onCommentSaved}
      locating={handlers.locating}
      onLocated={handlers.onLocated}
      closing={handlers.closing}
      commentPanelOpen={handlers.commentPanelOpen}
      onCovered={handlers.onCovered}
      baseMarkdown={handlers.baseMarkdown}
    />
  );
};

/** 表示した場所で修正するときだけ、タイトルを編集のボタンを持つタイトルにする */
const titleNodeOf = (doc: ContentProps["doc"], editMode: DocEditMode | undefined) => {
  const edit = docEditOf(doc);
  if (edit === null || editMode !== "fields" || !edit.titleBlock) return undefined;
  return <EditableTitle source={doc.source} edit={edit} block={edit.titleBlock} />;
};

const DocContent = ({ doc, active, refs, ...handlers }: ContentProps) => (
  <>
    <DocHeader
      titleNode={titleNodeOf(doc, handlers.editMode)}
      editing={handlers.editMode !== undefined}
      title={active.page?.title ?? doc.name}
      kind={active.listed ? active.tab.title : (doc.kindTitle ?? undefined)}
      path={doc.path}
      updatedAt={doc.updatedAt}
      actions={
        doc.diff || docEditOf(doc) === null ? null : (
          <DocEditBar
            source={doc.source}
            edit={docEditOf(doc) as NonNullable<ReturnType<typeof docEditOf>>}
            mode={handlers.editMode}
            onModeChange={handlers.onEditModeChange}
          />
        )
      }
    />
    {doc.diff && refs && (
      <DiffBanner
        base={doc.diff.base}
        head={doc.ref ?? refs.defaultRef}
        refs={refs}
        onChange={({ base, rev }) => handlers.onCompare(rev, base)}
        onClear={handlers.onClearDiff}
      />
    )}
    {doc.conversionError ? (
      <ConversionErrorAlert
        error={doc.conversionError}
        onRetry={handlers.onRetry}
      />
    ) : (
      <DocBodyOrEditor doc={doc} active={active} refs={refs} {...handlers} />
    )}
  </>
);

/** 文書の画面の本文の領域（パンくず・文書のヘッダー・差分の案内・本文か変換の失敗か文書の無いタブ） */
export const DocMain = ({ emptyTab, busy, ...content }: Props) => (
  <Stack
    component="main"
    id="main"
    tabIndex={-1}
    gap="md"
    className={classes["main"]}
    aria-busy={busy}
  >
    <DocBreadcrumb
      source={content.doc.source}
      active={content.active}
      emptyTab={emptyTab}
      kindTitle={content.doc.kindTitle}
      docName={content.doc.name}
      search={content.search}
    />
    {emptyTab ? (
      <>
        <DocHeader title={emptyTab.title} />
        <EmptyTab
          tab={emptyTab}
          index={content.doc.tabs.indexOf(emptyTab)}
          ref={content.doc.ref ?? null}
        />
      </>
    ) : (
      <DocContent {...content} editMode={content.search.edit} />
    )}
  </Stack>
);
