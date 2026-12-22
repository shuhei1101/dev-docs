import { ActionIcon, Tooltip } from "@mantine/core";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

type ToggleProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const ICON_SIZE = 16;

/** 骨格を切り替える幅（sm）以上で、文書の一覧のサイドバーを閉じる・開くボタン。ホバーとフォーカスでラベルのツールチップを出す */
export const SidebarToggle = ({ open, onOpenChange }: ToggleProps) => {
  const label = open ? "サイドバーを閉じる" : "サイドバーを開く";
  const Icon = open ? PanelLeftClose : PanelLeftOpen;
  return (
    <Tooltip label={label} position="bottom">
      <ActionIcon
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? "doc-sidebar" : undefined}
        onClick={() => onOpenChange(!open)}
      >
        <Icon size={ICON_SIZE} />
      </ActionIcon>
    </Tooltip>
  );
};
