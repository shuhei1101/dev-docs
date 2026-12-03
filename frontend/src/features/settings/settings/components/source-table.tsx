import { Link } from "@tanstack/react-router";
import { Pencil, Trash2 } from "lucide-react";
import { useMemo, useRef } from "react";
import { createPortal } from "react-dom";

import { StatusBadge } from "@/features/settings/settings/components/status-badge";
import type {
  MdmarkTableColumn,
  MdmarkTableElement,
  MdmarkTableFeatures,
  MdmarkTableRow,
  MdmarkTableState,
} from "@/shared/adapters/mdmark";
import type { SettingsSourceRow } from "@/shared/api/generated/model";
import { Button } from "@/shared/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip";
import { useCellContainers, useMdmarkElement } from "@/shared/hooks/use-mdmark-element";
import { createTableStateStore } from "@/shared/stores/table-state-store";

type Props = {
  sources: SettingsSourceRow[];
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
};

const TABLE_ID = "sources";

const FEATURES: MdmarkTableFeatures = { count: {}, columns: {}, reorder: {} };

const useTableStateStore = createTableStateStore("dev-docs:v2:settings:source-table-state");

type CellContainerOf = (rowKey: string, column: string) => HTMLElement;

/** 配信元の一覧の表 */
export const SourceTable = ({ sources, onEdit, onRemove }: Props) => {
  const tableRef = useRef<MdmarkTableElement>(null);
  const containerOf = useCellContainers();

  const columns = useMemo<MdmarkTableColumn[]>(() => {
    const portal = (key: string) => (_value: unknown, row: MdmarkTableRow) => containerOf(row.key, key);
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

  useMdmarkElement(
    tableRef,
    { columns, rows, features: FEATURES, state },
    {
      "mdmark-table-state": (event) => {
        useTableStateStore.getState().save(TABLE_ID, event.detail as MdmarkTableState);
      },
    },
  );

  return (
    <div className="min-w-0">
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
        <div className="space-y-0.5">
          {source.status === "serving" && source.id ? (
            <Link to="/$source" params={{ source: source.id }} className="font-mono text-primary hover:underline">
              {source.id}
            </Link>
          ) : (
            <span className="font-mono">{source.id}</span>
          )}
          {source.outsideRead === false && (
            <p className="text-xs text-muted-foreground">範囲の外から参照できません</p>
          )}
        </div>,
        containerOf(key, "id"),
      )}
      {createPortal(
        <div className="space-y-0.5">
          {source.config.map((file) => (
            <p key={file} className="font-mono text-xs break-all">
              {file}
            </p>
          ))}
        </div>,
        containerOf(key, "config"),
      )}
      {createPortal(<StatusBadge source={source} />, containerOf(key, "status"))}
      {createPortal(
        <div className="flex gap-1">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button variant="ghost" size="icon-sm" aria-label={`${name} を編集`} onClick={() => onEdit(index)} />
              }
            >
              <Pencil />
            </TooltipTrigger>
            <TooltipContent>{`${name} を編集`}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button variant="ghost" size="icon-sm" aria-label={`${name} を削除`} onClick={() => onRemove(index)} />
              }
            >
              <Trash2 />
            </TooltipTrigger>
            <TooltipContent>{`${name} を削除`}</TooltipContent>
          </Tooltip>
        </div>,
        containerOf(key, "actions"),
      )}
    </>
  );
};
