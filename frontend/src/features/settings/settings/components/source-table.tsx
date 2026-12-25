import { ActionIcon, Group, Stack, Text, Tooltip } from "@mantine/core";
import { Pencil, Trash2 } from "lucide-react";
import { useMemo, useRef } from "react";
import { createPortal } from "react-dom";

import classes from "@/features/settings/settings/components/source-table.module.css";
import { StatusBadge } from "@/features/settings/settings/components/status-badge";
import type {
  MdmarkTableColumn,
  MdmarkTableElement,
  MdmarkTableFeatures,
  MdmarkTableRow,
  MdmarkTableState,
} from "@/shared/adapters/mdmark";
import type { SettingsSourceRow } from "@/shared/api/generated/model";
import { MdmarkLoadFailedAlert } from "@/shared/components/mdmark-load-failed";
import { useCellContainers, useMdmarkElement } from "@/shared/hooks/use-mdmark-element";
import { createTableStateStore } from "@/shared/stores/table-state-store";
import { AnchorLink } from "@/shared/components/router-link/router-link";

type Props = {
  sources: SettingsSourceRow[];
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
};

const TABLE_ID = "sources";

/** 表の機能（行を押す操作を持たないため、行を押せない表にする） */
const FEATURES: MdmarkTableFeatures = {
  count: {},
  columns: {},
  reorder: {},
  rowpress: { enabled: false },
};

const useTableStateStore = createTableStateStore("dev-docs:v2:settings:source-table-state");

type CellContainerOf = (rowKey: string, column: string) => HTMLElement;

/** 配信元の一覧の表 */
export const SourceTable = ({ sources, onEdit, onRemove }: Props) => {
  const tableRef = useRef<MdmarkTableElement>(null);
  const containerOf = useCellContainers();

  const columns = useMemo<MdmarkTableColumn[]>(() => {
    const portal = (key: string) => ({ row }: { row: MdmarkTableRow }) => containerOf(row.key, key);
    return [
      { key: "id", title: "配信元", pinned: true, render: portal("id") },
      { key: "config", title: "設定ファイル", render: portal("config") },
      { key: "status", title: "状態", render: portal("status") },
      { key: "actions", title: "操作", sortable: false, render: portal("actions") },
    ];
  }, [containerOf]);

  const rows = useMemo<MdmarkTableRow[]>(
    () =>
      sources.map((source, index) => ({
        key: String(index),
        values: {
          id: source.id ?? "",
          config: source.config,
          status: source.status,
          actions: null,
        },
      })),
    [sources],
  );

  // 表の状態は初めて描くときに 1 回だけ代入する
  const state = useMemo<MdmarkTableState | undefined>(
    () => useTableStateStore.getState().states[TABLE_ID],
    [],
  );

  const { error } = useMdmarkElement(
    tableRef,
    { columns, rows, features: FEATURES, state },
    {
      "mdmark-table-state": (event) => {
        useTableStateStore.getState().save(TABLE_ID, event.detail as MdmarkTableState);
      },
    },
  );

  if (error !== null) return <MdmarkLoadFailedAlert title="表を表示できませんでした" error={error} />;

  return (
    <div className={classes["root"]}>
      <mdmark-table ref={tableRef} aria-label="配信元の表" />
      {sources.map((source, index) => (
        <SourceCells
          // 行の順番が行のキー（onEdit・onRemove に指定する値）
          key={index}
          source={source}
          index={index}
          containerOf={containerOf}
          onEdit={onEdit}
          onRemove={onRemove}
        />
      ))}
    </div>
  );
};

type SourceCellsProps = {
  source: SettingsSourceRow;
  index: number;
  containerOf: CellContainerOf;
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
};

/** 1 行の、React で描くセルの中身 */
const SourceCells = ({ source, index, containerOf, onEdit, onRemove }: SourceCellsProps) => {
  const key = String(index);
  const name = source.id ?? `${index + 1} 行目`;
  return (
    <>
      {createPortal(
        <Stack gap="xs">
          {source.status === "serving" && source.id ? (
            <AnchorLink to="/$source" params={{ source: source.id }} className={classes["mono"]}>
              {source.id}
            </AnchorLink>
          ) : (
            <span className={classes["mono"]}>{source.id}</span>
          )}
          {source.outsideRead === false && (
            <Text size="xs" c="dimmed">
              範囲の外から参照できません
            </Text>
          )}
        </Stack>,
        containerOf(key, "id"),
      )}
      {createPortal(
        <Stack gap="xs">
          {source.config.map((file) => (
            <Text key={file} size="xs" className={classes["file"]}>
              {file}
            </Text>
          ))}
        </Stack>,
        containerOf(key, "config"),
      )}
      {createPortal(<StatusBadge source={source} />, containerOf(key, "status"))}
      {createPortal(
        <Group gap="xs" wrap="nowrap">
          <Tooltip label={`${name} を編集`}>
            <ActionIcon aria-label={`${name} を編集`} onClick={() => onEdit(index)}>
              <Pencil size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={`${name} を削除`}>
            <ActionIcon aria-label={`${name} を削除`} onClick={() => onRemove(index)}>
              <Trash2 size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>,
        containerOf(key, "actions"),
      )}
    </>
  );
};
