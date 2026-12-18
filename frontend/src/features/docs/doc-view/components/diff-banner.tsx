import { ActionIcon, Button, Paper, Select, Text, Tooltip } from "@mantine/core";
import { useElementSize } from "@mantine/hooks";
import { X } from "lucide-react";

import classes from "@/features/docs/doc-view/components/diff-banner.module.css";
import type { RefsResponse } from "@/shared/api/generated/model";

type Props = {
  base: string;
  head: string;
  refs: RefsResponse;
  onChange: (next: { base: string; rev: string }) => void;
  onClear: () => void;
};

/** リビジョンのメニューと同じ並び（`defaultRef`・ブランチ・タグ・最近の commit）。一覧に無い値は先頭に追加する */
const choices = (refs: RefsResponse, current: string): string[] => {
  const all = [
    refs.defaultRef,
    ...(refs.branches ?? []).map((item) => item.name),
    ...(refs.tags ?? []).map((item) => item.name),
    ...(refs.commits ?? []).map((item) => item.commit),
  ];
  const unique = [...new Set(all)];
  return unique.includes(current) ? unique : [current, ...unique];
};

type PickerProps = {
  label: string;
  value: string;
  options: string[];
  onValueChange: (value: string) => void;
};

const Picker = ({ label, value, options, onValueChange }: PickerProps) => (
  <Select
    aria-label={label}
    value={value}
    data={options}
    allowDeselect={false}
    searchable
    size="xs"
    classNames={{ root: classes["picker"], input: classes["mono"], option: classes["mono"] }}
    comboboxProps={{ withinPortal: true }}
    onChange={(next) => next !== null && onValueChange(next)}
  />
);

/** 2 つの選択欄とラベル・解除のボタンが 1 行に並ぶ差分の案内の幅（px）。これ未満はラベルを省き、解除をアイコンのみにする */
const COMPACT_WIDTH = 672;

const CLEAR_LABEL = "差分の強調を解除";

/** 差分を強調していることと、比べている 2 つのリビジョンの案内 */
export const DiffBanner = ({ base, head, refs, onChange, onClear }: Props) => {
  // 並べ方は画面幅ではなく案内の幅で決める（サイドバーを開いた広い画面でも狭くなる）
  const { ref, width } = useElementSize<HTMLElement>();
  const compact = width > 0 && width < COMPACT_WIDTH;
  const clear = compact ? (
    <Tooltip label={CLEAR_LABEL}>
      <ActionIcon aria-label={CLEAR_LABEL} size="input-xs" className={classes["clear"]} onClick={onClear}>
        <X size={16} />
      </ActionIcon>
    </Tooltip>
  ) : (
    <Button className={classes["clear"]} leftSection={<X size={16} />} onClick={onClear}>
      {CLEAR_LABEL}
    </Button>
  );
  return (
    <Paper
      ref={ref}
      component="section"
      aria-label="差分"
      withBorder
      px="sm"
      py="xs"
      className={classes["banner"]}
      data-compact={compact || undefined}
    >
      {!compact && (
        <Text size="sm" className={classes["label"]}>
          比較元
        </Text>
      )}
      <Picker
        label="比較元"
        value={base}
        options={choices(refs, base)}
        onValueChange={(next) => onChange({ base: next, rev: head })}
      />
      <span aria-hidden="true">→</span>
      {!compact && (
        <Text size="sm" className={classes["label"]}>
          比較先
        </Text>
      )}
      <Picker
        label="比較先"
        value={head}
        options={choices(refs, head)}
        onValueChange={(next) => onChange({ base, rev: next })}
      />
      {clear}
    </Paper>
  );
};
