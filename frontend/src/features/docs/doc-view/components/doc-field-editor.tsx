import { ActionIcon, Badge, Group, Select, Stack, TextInput, Tooltip } from "@mantine/core";
import { Check, Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";

import classes from "@/features/docs/doc-view/components/doc-field-editor.module.css";
import { MarkdownPreview } from "@/features/docs/doc-view/components/markdown-preview";
import { upsertBodyEdit, usePendingBodyValue } from "@/features/docs/doc-view/edit";
import type {
  MdmarkTableColumn,
  MdmarkTableElement,
  MdmarkTableFeatures,
  MdmarkTableRow,
} from "@/shared/adapters/mdmark";
import type { DocumentEdit, EditBlock } from "@/shared/api/generated/model";
import { MdmarkLoadFailedAlert } from "@/shared/components/mdmark-load-failed";
import { useCellContainers, useMdmarkElement } from "@/shared/hooks/use-mdmark-element";
import { useMdmarkLoad } from "@/shared/stores/mdmark-load-store";
import type { EditValue } from "@/shared/stores/pending-edits-store";

type Rows = Array<Record<string, string>>;

type BlockProps = {
  source: string;
  edit: DocumentEdit;
  block: EditBlock;
};

const isRows = (value: EditValue): value is Rows => Array.isArray(value) && value.every((item) => typeof item === "object");

const textOf = (value: EditValue): string => (typeof value === "string" ? value : "");

/** 書き換えをその場で編集中の変更に入れる（元の値に戻すと変更から除く） */
const useBlockValue = ({ source, edit, block }: BlockProps) => {
  const pending = usePendingBodyValue(source, edit, block.path);
  const set = (value: EditValue) =>
    upsertBodyEdit(source, edit, { path: block.path, label: block.label, before: block.value, value });
  return { current: pending ?? block.value, changed: pending !== undefined, set };
};

/** 表の行を Markdown の表にする（編集中の行をブロックの描画に反映する） */
const rowsMarkdown = (columns: string[], rows: Rows): string =>
  [
    `| ${columns.join(" | ")} |`,
    `| ${columns.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${columns.map((column) => row[column] ?? "").join(" | ")} |`),
  ].join("\n");

/** 元の値が描いた Markdown に現れる回数 */
const occurrences = (markdown: string, value: string): number =>
  value === "" ? 0 : markdown.split(value).length - 1;

/** 編集中の値を描いたブロックの Markdown */
const blockMarkdown = (block: EditBlock, current: EditValue, changed: boolean): string => {
  if (!changed) return block.markdown;
  if (block.type === "table") return rowsMarkdown(block.columns ?? [], isRows(current) ? current : []);
  const before = textOf(block.value);
  // 元の値がちょうど 1 回現れる: その箇所だけを編集中の値に置き換える
  if (occurrences(block.markdown, before) === 1) return block.markdown.replace(before, () => textOf(current));
  // 現れない（リンクの書き換え・表のセルの変換）か 2 回以上現れる: 編集中の値をそのまま描く
  return textOf(current);
};

/** 短い文字列・enum の入力欄。フォーカスが離れると確定する */
const ValueInput = ({ block, value, onChange, onDone }: { block: EditBlock; value: string; onChange: (value: string) => void; onDone: () => void }) =>
  block.type === "enum" ? (
    <Select
      aria-label={block.label}
      data={block.options ?? []}
      value={value}
      allowDeselect={false}
      classNames={{ root: classes["enumInput"] }}
      onChange={(next) => next !== null && onChange(next)}
    />
  ) : (
    <TextInput
      aria-label={block.label}
      value={value}
      classNames={{ root: classes["textInput"] }}
      // 編集を始めたブロックの入力欄へフォーカスを移す
      // eslint-disable-next-line jsx-a11y/no-autofocus
      autoFocus
      onChange={(event) => onChange(event.target.value)}
      onBlur={onDone}
      onKeyDown={(event) => {
        if ((event.key === "Enter" || event.key === "Escape") && !event.nativeEvent.isComposing) onDone();
      }}
    />
  );

/** 表の項目の表の機能（並べ替えは行の順番を変えるため付けない。行を押す操作を持たないため、行を押せない表にする） */
const ROWS_TABLE_FEATURES: MdmarkTableFeatures = {
  sort: { enabled: false },
  rowpress: { enabled: false },
};

/**
 * 平らなオブジェクトの配列の項目の、セルを直接修正できる表。
 * 列・行・機能は描き始めたときの値で固定し、入力の間は表へもう一度代入しない（セルを作り直すと入力欄のフォーカスが外れる）
 */
const RowsTable = ({ block, rows, onChange }: { block: EditBlock; rows: Rows; onChange: (rows: Rows) => void }) => {
  const tableRef = useRef<MdmarkTableElement>(null);
  const containerOf = useCellContainers();
  const latest = useRef(rows);
  const [initial] = useState(() => {
    const keys = block.columns ?? Object.keys(rows[0] ?? {});
    return {
      keys,
      columns: keys.map<MdmarkTableColumn>((key) => ({
        key,
        title: key,
        render: ({ row }) => containerOf(row.key, key),
      })),
      rows: rows.map<MdmarkTableRow>((row, index) => ({ key: String(index), values: { ...row } })),
    };
  });
  useMdmarkElement(tableRef, { columns: initial.columns, rows: initial.rows, features: ROWS_TABLE_FEATURES });
  const change = (index: number, column: string, text: string) => {
    latest.current = latest.current.map((item, position) => (position === index ? { ...item, [column]: text } : item));
    onChange(latest.current);
  };
  return (
    <div className={classes["table"]}>
      <mdmark-table ref={tableRef} aria-label={block.label} />
      {initial.rows.map((row, index) =>
        initial.keys.map((column) =>
          createPortal(
            <TextInput
              size="xs"
              aria-label={`${block.label} の ${index + 1} 行目の ${column}`}
              defaultValue={rows[index]?.[column] ?? ""}
              onChange={(event) => change(index, column, event.target.value)}
            />,
            containerOf(row.key, column),
            `${row.key}:${column}`,
          ),
        ),
      )}
    </div>
  );
};

type BlockActionsProps = {
  label: string;
  changed: boolean;
  editing: boolean;
  onEdit: () => void;
  onDone: () => void;
};

/** ブロックの横の「変更あり」と、編集・編集を終了のボタン */
const BlockActions = ({ label, changed, editing, onEdit, onDone }: BlockActionsProps) => (
  <Group gap="xs" wrap="nowrap" className={classes["actions"]}>
    {changed && (
      <Badge variant="outline">
        変更あり
      </Badge>
    )}
    {editing ? (
      <Tooltip label="編集を終了">
        <ActionIcon aria-label={`${label} の編集を終了`} onClick={onDone}>
          <Check size={16} />
        </ActionIcon>
      </Tooltip>
    ) : (
      <Tooltip label="編集">
        <ActionIcon aria-label={`${label} を編集`} onClick={onEdit}>
          <Pencil size={16} />
        </ActionIcon>
      </Tooltip>
    )}
  </Group>
);

type BlockViewProps = BlockProps & {
  docId: string;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onMarkdownOpen: (block: EditBlock) => void;
};

/** 描いた本文の 1 ブロックと、その横の編集のボタン。押すとブロックを編集の部品に置き換える */
const EditableBlock = ({ source, docId, edit, block, editing, onEditingChange, onMarkdownOpen }: BlockViewProps) => {
  const value = useBlockValue({ source, edit, block });
  const setEditing = onEditingChange;
  const inline = editing && block.type !== "markdown";
  return (
    <div data-edit-path={block.path} className={`doc-edit-block ${classes["block"]}`}>
      <Group align="flex-start" gap="xs" wrap="nowrap">
        <div className={classes["blockBody"]}>
          {inline && block.type === "table" && (
            <RowsTable block={block} rows={isRows(value.current) ? value.current : []} onChange={value.set} />
          )}
          {inline && block.type !== "table" && (
            <ValueInput block={block} value={textOf(value.current)} onChange={value.set} onDone={() => setEditing(false)} />
          )}
          {!inline && (
            <MarkdownPreview markdown={blockMarkdown(block, value.current, value.changed)} docId={`${docId}#${block.path}`} />
          )}
        </div>
        <BlockActions
          label={block.label}
          changed={value.changed}
          editing={inline}
          onEdit={() => (block.type === "markdown" ? onMarkdownOpen(block) : setEditing(true))}
          onDone={() => setEditing(false)}
        />
      </Group>
    </div>
  );
};

type Props = {
  source: string;
  /** mdmark の `docId`（`{source}@{ref}:{path}`） */
  docId: string;
  edit: DocumentEdit;
  onMarkdownOpen: (block: EditBlock) => void;
};

/** 項目のブロックの並び。読み込みの失敗で描かなくなると、部品を出している項目を破棄する */
const FieldBlocks = ({ source, docId, edit, onMarkdownOpen }: Props) => {
  // 部品を出している項目のパス（`string`・`enum`・`table` の項目）
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <Stack gap="md">
      {edit.blocks.map((block) => (
        <EditableBlock
          key={block.path}
          source={source}
          docId={docId}
          edit={edit}
          block={block}
          editing={editing === block.path}
          onEditingChange={(next) => setEditing(next ? block.path : null)}
          onMarkdownOpen={onMarkdownOpen}
        />
      ))}
    </Stack>
  );
};

/** YAML の文書の描いた本文を、表示した場所で修正できる項目のブロックごとに編集のボタンを付けて並べる */
export const DocFieldEditor = (props: Props) => {
  const error = useMdmarkLoad(props.docId);
  return error === null ? (
    <FieldBlocks {...props} />
  ) : (
    <MdmarkLoadFailedAlert title="本文を表示できませんでした" error={error} />
  );
};

type TitleProps = { source: string; edit: DocumentEdit; block: EditBlock };

/** 表示した場所で修正するときの文書のタイトル。横の編集のボタンで、タイトルをその場の入力欄にする */
export const EditableTitle = ({ source, edit, block }: TitleProps) => {
  const value = useBlockValue({ source, edit, block });
  const [editing, setEditing] = useState(false);
  return (
    <Group data-edit-path={block.path} gap="xs" wrap="nowrap" className={classes["titleRow"]}>
      {editing ? (
        <ValueInput block={block} value={textOf(value.current)} onChange={value.set} onDone={() => setEditing(false)} />
      ) : (
        <h1 className={classes["title"]}>{textOf(value.current)}</h1>
      )}
      <BlockActions
        label={block.label}
        changed={value.changed}
        editing={editing}
        onEdit={() => setEditing(true)}
        onDone={() => setEditing(false)}
      />
    </Group>
  );
};
