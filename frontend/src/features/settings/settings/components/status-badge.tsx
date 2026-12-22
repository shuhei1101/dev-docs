import { Badge, Stack, Text } from "@mantine/core";
import {
  CircleAlert,
  CircleCheck,
  CircleMinus,
  CircleDashed,
} from "lucide-react";

import classes from "@/features/settings/settings/components/status-badge.module.css";
import type { SettingsSourceRow } from "@/shared/api/generated/model";

type Props = { source: SettingsSourceRow };

const LABELS = {
  serving: { text: "配信中", Icon: CircleCheck, color: "green" },
  not_served: {
    text: "配信停止",
    Icon: CircleAlert,
    color: "red",
  },
  disabled: { text: "無効", Icon: CircleMinus, color: "gray" },
  pending_reload: {
    text: "再読み込み待ち",
    Icon: CircleDashed,
    color: "gray",
  },
} as const;

/** 配信元の状態をアイコンと文言のバッジにし、下に状態の補足を出す */
export const StatusBadge = ({ source }: Props) => {
  const { text, Icon, color } = LABELS[source.status];
  const notes: string[] = [];
  if (source.status === "not_served") {
    notes.push("project-index が起動時の検証で除外しました。");
    for (const error of source.errors ?? [])
      notes.push(`${error.path} ${error.reason}`);
  }
  if (source.status === "disabled") notes.push("enabled が false です");
  if (source.status === "pending_reload") {
    notes.push("ファイルにありますが、まだ再読み込みしていません。");
  }
  if (source.configVersion) {
    notes.push(
      `設定のバージョン ${source.configVersion.config}（project-index が読み込めるのは ${source.configVersion.server}）`,
    );
  }
  return (
    <Stack gap="xs" align="flex-start">
      <Badge
        variant="light"
        color={color}
        leftSection={<Icon aria-hidden="true" size={12} />}
        classNames={{
          root: source.status === "serving" ? `${classes["root"]} ${classes["serving"]}` : classes["root"],
          label: classes["label"],
        }}
      >
        {text}
      </Badge>
      {notes.map((note) => (
        <Text key={note} size="xs" c="dimmed">
          {note}
        </Text>
      ))}
    </Stack>
  );
};
