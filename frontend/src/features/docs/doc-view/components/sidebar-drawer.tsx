import { Drawer } from "@mantine/core";
import type { ReactNode } from "react";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
};

/** 狭い幅で文書の一覧を重ねて出すドロワー */
export const SidebarDrawer = ({ open, onOpenChange, children }: Props) => (
  <Drawer opened={open} onClose={() => onOpenChange(false)} position="left" size="xs" title="文書の一覧">
    {children}
  </Drawer>
);
