import {
  ActionIcon,
  Button,
  Paper,
  Select,
  Text,
  Tooltip,
} from "@mantine/core";
import { clsx } from "clsx";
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
    classNames={{
      root: classes["picker"],
      input: classes["mono"],
      option: classes["mono"],
    }}
    comboboxProps={{ withinPortal: true }}
    onChange={(next) => next !== null && onValueChange(next)}
  />
);

const CLEAR_LABEL = "差分の強調を解除";

/**
 * 差分を強調していることと、比べている 2 つのリビジョンの案内。
 * 並べ方は画面幅ではなく案内の幅（CSS の `@container`）で決め、最初の描画から幅に合った並べ方で出す
 */
export const DiffBanner = ({ base, head, refs, onChange, onClear }: Props) => (
  <Paper
    component="section"
    aria-label="差分"
    withBorder
    px="sm"
    py="xs"
    className={classes["banner"]}
  >
    <Text size="sm" className={classes["label"]}>
      比較元
    </Text>
    <Picker
      label="比較元"
      value={base}
      options={choices(refs, base)}
      onValueChange={(next) => onChange({ base: next, rev: head })}
    />
    <span aria-hidden="true">→</span>
    <Text size="sm" className={classes["label"]}>
      比較先
    </Text>
    <Picker
      label="比較先"
      value={head}
      options={choices(refs, head)}
      onValueChange={(next) => onChange({ base, rev: next })}
    />
    <Button
      className={clsx(classes["clear"], classes["wideOnly"])}
      leftSection={<X size={16} />}
      onClick={onClear}
    >
      {CLEAR_LABEL}
    </Button>
    <Tooltip label={CLEAR_LABEL}>
      <ActionIcon
        aria-label={CLEAR_LABEL}
        size="input-xs"
        className={clsx(classes["clear"], classes["narrowOnly"])}
        onClick={onClear}
      >
        <X size={16} />
      </ActionIcon>
    </Tooltip>
  </Paper>
);
