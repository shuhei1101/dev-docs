import { ActionIcon, Alert, Code, Group, Paper, Stack, Text, Tooltip } from "@mantine/core";
import { Info, Trash2, Undo2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";

import classes from "@/features/metadata/metadata/metadata-table.module.css";
import type {
  MdmarkCellEditDetail,
  MdmarkRowAddDetail,
  MdmarkTableColumn,
  MdmarkTableElement,
  MdmarkTableFeatures,
  MdmarkTableRow,
  MdmarkTableState,
} from "@/shared/adapters/mdmark";
import type { MetadataColumn, MetadataKind, MetadataRow } from "@/shared/api/generated/model";
import { MdmarkLoadFailedAlert } from "@/shared/components/mdmark-load-failed";
import { useCellContainers, useMdmarkElement } from "@/shared/hooks/use-mdmark-element";
import {
  type PendingEdit,
  usePendingEdits,
  usePendingEditsStore,
} from "@/shared/stores/pending-edits-store";
import { createTableStateStore } from "@/shared/stores/table-state-store";
import { AnchorLink } from "@/shared/components/router-link/router-link";

type CellValue = string | string[];
type EditKind = PendingEdit["kind"];

const LIST_SEPARATOR = ", ";
const NEW_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const ACTIONS_COLUMN = "actions";

const ID_TITLE = "ID";
const EMPTY_ID_MESSAGE = "ID を入力してください";
const INVALID_ID_MESSAGE = "ID は英小文字・数字・ハイフンで入力してください";
const DUPLICATE_ID_MESSAGE = "この ID は使用されています。別の ID を入力してください";

/** 行の追加で ID を入力しない種類（索引のエントリは ID のキーを持たない） */
const RULES_KIND = "rules";
/** 索引の行の追加で、行のキーの入力欄を使用して入力する列 */
const RULE_COLUMN = "rule";
const RULE_TITLE = "規約";
const EMPTY_RULE_MESSAGE = "規約を入力してください";
/** 索引の追加の変更の `docId`（`new-{番号}`） */
const NEW_RULE_ID = /^new-(\d+)$/;

const DIRTY_CLASS = "is-dirty";
const DELETED_CLASS = "is-deleted";
const LOCATED_CLASS = "is-located";

/** 全ての種類の表で共用する、表の状態のストア */
const useTableStateStore = createTableStateStore("dev-docs:v2:metadata:table-state");

const toText = (value: CellValue | undefined): string =>
  Array.isArray(value) ? value.join(LIST_SEPARATOR) : (value ?? "");

/** 入力を列の値にする（`list` の列は `, ` で区切った配列） */
const fromText = (column: MetadataColumn, text: string): CellValue =>
  column.type === "list"
    ? text
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item !== "")
    : text;

/** 編集中の追加の変更と重ならない、索引の追加の変更の `docId` */
const nextRuleId = (adds: PendingEdit[]): string => {
  const used = adds.map((edit) => Number(NEW_RULE_ID.exec(edit.docId)?.[1] ?? 0));
  return `new-${String(Math.max(0, ...used) + 1)}`;
};

/** 行の追加の入力行に、列の入力欄を配置するか（索引の規約は、行のキーの入力欄で入力する） */
const hasAddInput = (kindId: string, column: MetadataColumn): boolean =>
  column.editable && !(kindId === RULES_KIND && column.key === RULE_COLUMN);

/** 索引の行の追加で入力した規約の検査（空白だけの規約を空と同じ誤りにする） */
const validateRule = ({ key }: { key: string }): string | null =>
  key.trim() === "" ? EMPTY_RULE_MESSAGE : null;

/** 追加の変更の `docId` と列の値（索引は、行のキーの入力欄の値を規約にする） */
const addedValues = (
  kind: MetadataKind,
  adds: PendingEdit[],
  { key, values: texts }: { key: string; values: Record<string, string> },
): { docId: string; values: Record<string, CellValue> } => {
  const isRule = kind.id === RULES_KIND;
  const values: Record<string, CellValue> = isRule ? { [RULE_COLUMN]: key.trim() } : {};
  for (const column of kind.columns) {
    const text = texts[column.key] ?? "";
    if (column.editable && text.trim() !== "") values[column.key] = fromText(column, text);
  }
  return { docId: isRule ? nextRuleId(adds) : key, values };
};

const normalize = (text: string): string => text.normalize("NFKC").toLowerCase();

/** 行の名前に使用する列（種類が持つ最初の列） */
const NAME_COLUMNS = ["name", "rule", "path"] as const;

/** 行の名前（`NAME_COLUMNS` のうち種類が持つ最初の列の値。空なら ID） */
export const rowLabel = (kind: MetadataKind, row: MetadataRow): string => {
  const key = NAME_COLUMNS.find((name) => kind.columns.some((column) => column.key === name));
  const text = toText(key === undefined ? undefined : row.values[key]);
  return text === "" ? row.id : text;
};

/** 配信していない種類の案内 */
const KindNotServed = ({ kind }: { kind: MetadataKind }) => (
  <Alert role="note" icon={<Info aria-hidden="true" />} title={`${kind.title}を配信していません`}>
    <Stack gap="xs">
      <Text size="sm">
        配信元の設定（<Code>project-index.yaml</Code>）に次の行を追加すると、一覧に表示されます。
      </Text>
      <Code block>{kind.hint}</Code>
    </Stack>
  </Alert>
);

/**
 * 絞り込みに一致する行に編集中の変更を重ね、追加の変更の行を続けた `<mdmark-table>` の行。
 * `locatedId` の行には、移動先の行のクラスを付ける。
 * mdmark の表は文字列の配列の列の編集を始めないため、`list` の列は `, ` でつないだ文字列にする
 */
const toTableRows = (
  kind: MetadataKind,
  edits: PendingEdit[],
  { words, locatedId }: { words: string; locatedId: string | undefined },
): MdmarkTableRow[] => {
  const mine = edits.filter((edit) => edit.kind === kind.id);
  const updates = new Map(mine.filter((e) => e.op === "update").map((e) => [e.docId, e]));
  const deletes = new Set(mine.filter((e) => e.op === "delete").map((e) => e.docId));
  const classNameOf = (id: string, deleted: boolean): { className?: string } => {
    const names = [...(deleted ? [DELETED_CLASS] : []), ...(id === locatedId ? [LOCATED_CLASS] : [])];
    return names.length > 0 ? { className: names.join(" ") } : {};
  };
  const rowOf = (row: MetadataRow): MdmarkTableRow => {
    const pending = updates.get(row.id)?.values ?? {};
    const deleted = deletes.has(row.id);
    const values: Record<string, CellValue> = {};
    const dirty: Record<string, string> = {};
    for (const column of kind.columns) {
      const changed = pending[column.key] as CellValue | undefined;
      values[column.key] = toText(changed ?? row.values[column.key]);
      if (changed !== undefined) dirty[column.key] = DIRTY_CLASS;
    }
    return {
      key: row.id,
      values,
      editable: row.editable && !deleted,
      ...classNameOf(row.id, deleted),
      ...(Object.keys(dirty).length > 0 ? { cellClassNames: dirty } : {}),
    };
  };
  const addedRowOf = (edit: PendingEdit): MdmarkTableRow => {
    const values: Record<string, CellValue> = {};
    const dirty: Record<string, string> = {};
    for (const column of kind.columns) {
      values[column.key] = toText(edit.values[column.key] as CellValue | undefined);
      dirty[column.key] = DIRTY_CLASS;
    }
    return {
      key: edit.docId,
      values,
      editable: false,
      ...classNameOf(edit.docId, false),
      cellClassNames: dirty,
    };
  };
  return [
    ...matchRows(kind, words).map(rowOf),
    ...mine.filter((e) => e.op === "add").map(addedRowOf),
  ];
};

/** どれかの列の値に絞り込みの単語を含む行（NFKC と小文字化して比べる） */
const matchRows = (kind: MetadataKind, words: string): MetadataRow[] =>
  kind.rows.filter(
    (row) =>
      words === "" ||
      Object.values(row.values).some((value) => normalize(toText(value)).includes(words)),
  );

type Props = {
  source: string;
  kind: MetadataKind;
  query: string;
  /** メタデータの取得の `baseCommit`（変更の追加に指定する） */
  baseCommit: string;
  /** 移動した先の行の ID。値がある間は行を輪郭で囲む。`count` は同じ行へもう一度移動する場合に変更する回数 */
  locate: { docId: string; count: number } | null;
};

/** 1 つの種類の表。種類の行に絞り込みと編集中の変更を重ねて `<mdmark-table>` で描く */
export const MetadataTable = (props: Props) =>
  props.kind.served ? <ServedTable {...props} /> : <KindNotServed kind={props.kind} />;

const ServedTable = ({ source, kind, query, baseCommit, locate }: Props) => {
  const edits = usePendingEdits(source);
  const upsert = usePendingEditsStore((state) => state.upsert);
  const remove = usePendingEditsStore((state) => state.remove);
  const tableRef = useRef<MdmarkTableElement>(null);
  const containerOf = useCellContainers();

  const kindId = kind.id as EditKind;
  const mine = edits.filter((edit) => edit.kind === kind.id);
  const updates = new Map(mine.filter((e) => e.op === "update").map((e) => [e.docId, e]));
  const deletes = new Map(mine.filter((e) => e.op === "delete").map((e) => [e.docId, e]));
  const adds = mine.filter((e) => e.op === "add");
  const words = normalize(query.trim());
  const matched = matchRows(kind, words);
  const anyEditable = kind.id !== "config" && kind.rows.some((row) => row.editable);
  const total = kind.rows.length + adds.length;
  const rowById = new Map(kind.rows.map((row) => [row.id, row]));

  // validateKey は 1 回だけ作り、最新の行と編集中の追加の行を参照する
  const takenIds = useRef(new Set<string>());
  useEffect(() => {
    takenIds.current = new Set([...kind.rows.map((row) => row.id), ...adds.map((e) => e.docId)]);
  });
  const validateKey = useCallback(({ key }: { key: string }): string | null => {
    if (!NEW_ID_PATTERN.test(key)) return INVALID_ID_MESSAGE;
    if (takenIds.current.has(key)) return DUPLICATE_ID_MESSAGE;
    return null;
  }, []);

  const columns = useMemo<MdmarkTableColumn[]>(
    () => [
      ...kind.columns.map((column, index) => ({
        key: column.key,
        title: column.label,
        pinned: index === 0,
        editable: column.editable,
        ...(hasAddInput(kind.id, column) ? {} : { addInput: false }),
        ...(column.key === "path"
          ? { render: ({ row }: { row: MdmarkTableRow }) => containerOf(row.key, column.key) }
          : {}),
      })),
      ...(kind.canDelete
        ? [
            {
              key: ACTIONS_COLUMN,
              title: "操作",
              sortable: false,
              addInput: false,
              render: ({ row }: { row: MdmarkTableRow }) => containerOf(row.key, ACTIONS_COLUMN),
            },
          ]
        : []),
    ],
    [kind.id, kind.columns, kind.canDelete, containerOf],
  );

  const features = useMemo<MdmarkTableFeatures>(
    () => ({
      columns: {},
      reorder: {},
      rowpress: { enabled: false },
      ...(kind.canAdd
        ? {
            add:
              kind.id === RULES_KIND
                ? { keyTitle: RULE_TITLE, emptyKeyMessage: EMPTY_RULE_MESSAGE, validateKey: validateRule }
                : {
                    keyTitle: ID_TITLE,
                    emptyKeyMessage: EMPTY_ID_MESSAGE,
                    duplicateKeyMessage: DUPLICATE_ID_MESSAGE,
                    validateKey,
                  },
          }
        : {}),
    }),
    [kind.id, kind.canAdd, validateKey],
  );

  // 表の状態は種類を描き始めるときに 1 回だけ代入する
  const state = useMemo<MdmarkTableState | undefined>(
    () => useTableStateStore.getState().states[kind.id],
    [kind.id],
  );

  const locatedId = locate?.docId;
  const rows = useMemo(
    () => toTableRows(kind, edits, { words: normalize(query.trim()), locatedId }),
    [kind, edits, query, locatedId],
  );

  const commitCell = ({ key, column: columnKey, value }: MdmarkCellEditDetail) => {
    const row = rowById.get(key);
    const column = kind.columns.find((item) => item.key === columnKey);
    if (row === undefined || column === undefined) return;
    const current = updates.get(row.id);
    upsert(source, {
      key: `${kind.id}:${row.id}:update`,
      kind: kindId,
      op: "update",
      docId: row.id,
      docKind: row.docKind ?? "",
      expectedVersion: row.version ?? null,
      docPath: row.docPath ?? null,
      values: { ...current?.values, [column.key]: fromText(column, value) },
      before: { ...current?.before, [column.key]: current?.before[column.key] ?? row.values[column.key] ?? "" },
      label: `${kind.title}: ${rowLabel(kind, row)}`,
    }, baseCommit);
  };

  const add = (detail: MdmarkRowAddDetail) => {
    const { docId, values } = addedValues(kind, adds, detail);
    upsert(source, {
      key: `${kind.id}:${docId}:add`,
      kind: kindId,
      op: "add",
      docId,
      docKind: kind.createKind ?? "",
      expectedVersion: null,
      docPath: null,
      values,
      before: {},
      label: `${kind.title}: ${toText(Object.values(values)[0]) || docId}`,
    }, baseCommit);
  };

  const toggleDelete = (row: MetadataRow, label: string) => {
    const deleted = deletes.get(row.id);
    if (deleted !== undefined) return remove(source, deleted.key);
    upsert(source, {
      key: `${kind.id}:${row.id}:delete`,
      kind: kindId,
      op: "delete",
      docId: row.id,
      docKind: row.docKind ?? "",
      expectedVersion: row.version ?? null,
      docPath: row.docPath ?? null,
      values: {},
      before: {},
      label: `${kind.title}: ${label}`,
    }, baseCommit);
  };

  const { error } = useMdmarkElement(
    tableRef,
    { columns, rows, features, editCaret: "pointer", state },
    {
      "mdmark-cell-edit": (event) => commitCell(event.detail as MdmarkCellEditDetail),
      "mdmark-row-add": (event) => add(event.detail as MdmarkRowAddDetail),
      "mdmark-table-state": (event) => {
        useTableStateStore.getState().save(kind.id, event.detail as MdmarkTableState);
      },
    },
  );

  // 移動先の行へは、絞り込みを空にした行を代入した後に、locate の値ごとに 1 回だけスクロールする
  const scrolled = useRef<Props["locate"]>(null);
  useEffect(() => {
    if (locate === null || query !== "" || scrolled.current === locate) return;
    let canceled = false;
    // mdmark の読み込みが終わるまで focusRow は無く、表は whenDefined の後のマイクロタスクで描かれる
    void customElements.whenDefined("mdmark-table").then(() => {
      queueMicrotask(() => {
        if (canceled) return;
        scrolled.current = locate;
        tableRef.current?.focusRow(locate.docId);
      });
    });
    return () => {
      canceled = true;
    };
  }, [locate, query]);

  const showsTable = total > 0 || kind.canAdd;

  return (
    <Stack gap="xs" className={classes["root"]}>
      {kind.id === "config" && (
        <Text size="xs" c="dimmed">
          配信元の設定はこの画面では参照のみです。修正するときは project-index.yaml を編集してください。
        </Text>
      )}
      {kind.id !== "config" && kind.rows.length > 0 && !anyEditable && (
        <Text size="xs" c="dimmed">
          この種類は直コミットを許可していないため、参照のみです。
        </Text>
      )}
      {total === 0 && (
        <Paper withBorder p="md">
          <Text size="sm" c="dimmed">
            {kind.title}はありません。{kind.canAdd && "「行追加」で追加できます。"}
          </Text>
        </Paper>
      )}
      {showsTable &&
        (error !== null ? (
          <MdmarkLoadFailedAlert title="表を表示できませんでした" error={error} />
        ) : (
          <>
            <TableStatus
              query={query}
              noMatch={words !== "" && matched.length === 0 && kind.rows.length > 0}
              count={words === "" ? `${total} 件` : `${rows.length} / ${total} 件`}
            />
            <div className={classes["root"]}>
              <mdmark-table ref={tableRef} aria-label={`${kind.title}の表`} />
            </div>
          </>
        ))}
      {matched.map((row) => {
        const label = rowLabel(kind, row);
        const deleted = deletes.has(row.id);
        return (
          <RowPortals
            key={row.id}
            source={source}
            row={row}
            label={label}
            deleted={deleted}
            canDelete={kind.canDelete && row.editable}
            hasPath={kind.columns.some((column) => column.key === "path")}
            pathText={toText(updates.get(row.id)?.values["path"] as CellValue | undefined ?? row.values["path"])}
            containerOf={containerOf}
            showActions={kind.canDelete}
            onToggleDelete={() => toggleDelete(row, label)}
          />
        );
      })}
    </Stack>
  );
};

/** 表の上の、絞り込みで行が無いことの表示と件数の表示 */
const TableStatus = ({ query, noMatch, count }: { query: string; noMatch: boolean; count: string }) => (
  <Group justify="space-between" gap="xs">
    <Text size="xs" c="dimmed">
      {noMatch && `「${query}」に一致する行はありません。`}
    </Text>
    <Text role="status" size="xs" c="dimmed">
      {count}
    </Text>
  </Group>
);

type RowPortalsProps = {
  source: string;
  row: MetadataRow;
  label: string;
  deleted: boolean;
  canDelete: boolean;
  hasPath: boolean;
  pathText: string;
  showActions: boolean;
  containerOf: (rowKey: string, column: string) => HTMLElement;
  onToggleDelete: () => void;
};

/** 1 行の、React で描くセルの中身（文書の列のリンクと、削除・元に戻すのボタン） */
const RowPortals = ({
  source,
  row,
  label,
  deleted,
  canDelete,
  hasPath,
  pathText,
  showActions,
  containerOf,
  onToggleDelete,
}: RowPortalsProps) => {
  const name = deleted ? `${label} を元に戻す` : `${label} を削除`;
  return (
    <>
      {hasPath &&
        createPortal(
          row.docPath ? (
            <AnchorLink to="/$source/$" params={{ source, _splat: row.docPath }} className={classes["path"]}>
              {pathText}
            </AnchorLink>
          ) : (
            <span className={classes["path"]}>{pathText}</span>
          ),
          containerOf(row.id, "path"),
        )}
      {showActions &&
        canDelete &&
        createPortal(
          <Tooltip label={name}>
            <ActionIcon aria-label={name} onClick={onToggleDelete}>
              {deleted ? <Undo2 size={16} /> : <Trash2 size={16} />}
            </ActionIcon>
          </Tooltip>,
          containerOf(row.id, ACTIONS_COLUMN),
        )}
    </>
  );
};
