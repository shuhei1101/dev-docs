import { Button, Group, SegmentedControl, Stack, Text } from "@mantine/core";
import { Check, Pencil } from "lucide-react";

import { usePendingBodyMode } from "@/features/docs/doc-view/edit";
import type { DocEditMode } from "@/features/docs/doc-view/search";
import type { DocumentEdit } from "@/shared/api/generated/model";

const MODE_LABEL = { fields: "表示した場所で修正", file: "ファイル全体" } as const satisfies Record<DocEditMode, string>;

const ICON_SIZE = 16;

type Props = {
  source: string;
  edit: DocumentEdit;
  mode: DocEditMode | undefined;
  onModeChange: (mode: DocEditMode | undefined) => void;
};

/** 文書のタイトルの右の編集のボタンと、編集の方式の切り替え・編集を終了 */
export const DocEditBar = ({ source, edit, mode, onModeChange }: Props) => {
  const pending = usePendingBodyMode(source, edit);
  if (mode === undefined) {
    return (
      <Button
        leftSection={<Pencil size={ICON_SIZE} />}
        onClick={() => onModeChange(edit.language === "yaml" ? "fields" : "file")}
      >
        編集
      </Button>
    );
  }
  // 今の方式の変更がある間は、同じ文書の `@file` と項目のパスの変更を並べられないため、もう一方の方式へ切り替えさせない
  const blocked: DocEditMode | null =
    mode === "fields" && pending.fields ? "file" : mode === "file" && pending.file ? "fields" : null;
  return (
    <Stack gap="xs" align="flex-end">
      <Group gap="xs" wrap="nowrap">
        {edit.language === "yaml" && (
          <SegmentedControl
            aria-label="編集の方式"
            size="xs"
            value={mode}
            data={(["fields", "file"] as const).map((value) => ({
              value,
              label: MODE_LABEL[value],
              disabled: blocked === value,
            }))}
            onChange={(value) => onModeChange(value as DocEditMode)}
          />
        )}
        <Button leftSection={<Check size={ICON_SIZE} />} onClick={() => onModeChange(undefined)}>
          編集を終了
        </Button>
      </Group>
      {blocked !== null && edit.language === "yaml" && (
        <Text size="xs" c="dimmed">
          {MODE_LABEL[mode]}の変更をコミットするか元に戻すと切り替えられます。
        </Text>
      )}
    </Stack>
  );
};
