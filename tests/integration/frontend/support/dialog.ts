import type { Locator, Page } from "@playwright/test";

/** 入力を持つダイアログを閉じる操作（外側のクリック・Esc・右上の閉じるボタン・キャンセル） */
export const CLOSE_OPERATIONS = ["outside", "escape", "close_button", "cancel_button"] as const;
type CloseOperation = (typeof CLOSE_OPERATIONS)[number];

/** 確認のダイアログを取り消す操作（右上の閉じるボタンは持たない） */
export const DISMISS_OPERATIONS = ["outside", "escape", "cancel_button"] as const;

const BUTTON_NAMES = { close_button: "閉じる", cancel_button: "キャンセル" } as const;

const buttonOf = (dialog: Locator, operation: keyof typeof BUTTON_NAMES): Locator =>
  dialog.getByRole("button", { name: BUTTON_NAMES[operation], exact: true });

/** 操作でダイアログを閉じようとする。外側は、中央のダイアログに重ならない画面の左上を押す */
export const closeBy = async (dialog: Locator, operation: CloseOperation): Promise<void> => {
  if (operation === "outside") await dialog.page().mouse.click(5, 5);
  else if (operation === "escape") await dialog.page().keyboard.press("Escape");
  else await buttonOf(dialog, operation).click();
};

/** 操作の前にフォーカスがある要素。ボタンの操作は押したボタン、それ以外は入力欄 */
export const focusedBefore = (dialog: Locator, operation: CloseOperation, input: Locator): Locator =>
  operation === "outside" || operation === "escape" ? input : buttonOf(dialog, operation);

/** ダイアログが開閉しないことを確認する前に、遅れて開閉する処理が終わるまで待つ */
export const settle = (page: Page): Promise<void> => page.waitForTimeout(300);

/** 入力を破棄して閉じる前の確認のダイアログ */
export const discardConfirm = (page: Page): Locator =>
  page.getByRole("dialog", { name: "入力した内容を破棄して閉じますか?", exact: true });
