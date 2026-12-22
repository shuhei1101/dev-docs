import { Group, Kbd, Modal, Stack, Text } from "@mantine/core";

import classes from "@/shared/components/shortcut-dialog/shortcut-dialog.module.css";
import { type ScreenId, shortcutsFor } from "@/shared/core/shortcuts";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  screen: ScreenId;
  singleKey: boolean;
};

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform);

/** TanStack Hotkeys の記法を画面に出すキーにする（`Shift+/` は `?`） */
const display = (hotkey: string): string[] =>
  hotkey === "Shift+/"
    ? ["?"]
    : hotkey
        .split("+")
        .map((key) => (key === "Mod" ? (IS_MAC ? "⌘" : "Ctrl") : key));

/** 画面で使用できるキーを並べるダイアログ */
export const ShortcutDialog = ({
  open,
  onOpenChange,
  screen,
  singleKey,
}: Props) => (
  <Modal
    opened={open}
    onClose={() => onOpenChange(false)}
    title="キーボードのショートカット"
  >
    <Text size="sm" c="dimmed" mb="md">
      この画面で使用できるキーです。
    </Text>
    <Stack component="ul" gap="xs" className={classes["list"]}>
      {shortcutsFor(screen, singleKey).map(({ def, hotkeys }) => (
        <Group key={def.id} component="li" justify="space-between" wrap="nowrap" gap="md">
          <Text size="sm">{def.label}</Text>
          <Group gap="xs" wrap="nowrap">
            {hotkeys.map((hotkey) => (
              <Group key={hotkey} gap="xs" wrap="nowrap">
                {display(hotkey).map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </Group>
            ))}
          </Group>
        </Group>
      ))}
    </Stack>
  </Modal>
);
