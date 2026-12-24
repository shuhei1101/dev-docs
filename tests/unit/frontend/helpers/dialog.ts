import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect } from "vitest";

/** ダイアログの外側（そのダイアログの `Modal` が背後に敷く要素） */
const overlayOf = (dialog: HTMLElement): Element => {
  const overlay = dialog.closest(".mantine-Modal-root")?.querySelector(".mantine-Modal-overlay");
  if (!overlay) throw new Error("ダイアログの外側の要素がありません");
  return overlay;
};

/** ダイアログの外側をクリックする */
export const clickOutside = (dialog: HTMLElement): Promise<void> => userEvent.click(overlayOf(dialog));

/** 次のタスクで開くダイアログが出ないことを確認するため、タイマーを 1 巡させる */
export const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

/** 名前のダイアログが閉じるまで待つ */
export const waitForClosed = async (name: string): Promise<void> => {
  await waitFor(() => {
    expect(screen.queryByRole("dialog", { name })).not.toBeInTheDocument();
  });
};
