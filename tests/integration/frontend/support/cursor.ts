import type { Locator } from "@playwright/test";

/** 要素の中の位置。`x` は左端、`y` は上端からの距離（px）。負の値は右端・下端からの距離。省くと中央 */
type Offset = { x?: number; y?: number };

const along = (start: number, size: number, offset: number | undefined): number => {
  if (offset === undefined) return start + size / 2;
  return offset < 0 ? start + size + offset : start + offset;
};

/**
 * 要素の位置にポインターを乗せ、その位置で一番手前にある要素の cursor を返却する。
 * 透明な要素が重なる部品では、要素自体の計算値と表示されるカーソルが異なる
 */
export const cursorAt = async (locator: Locator, offset: Offset = {}): Promise<string> => {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (box === null) throw new Error("要素が画面に出ていません");
  const point = { x: along(box.x, box.width, offset.x), y: along(box.y, box.height, offset.y) };
  const page = locator.page();
  await page.mouse.move(point.x, point.y);
  return page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);
    if (element === null) throw new Error("その位置に要素がありません");
    return getComputedStyle(element).cursor;
  }, point);
};

/** 要素の面の色を返却する */
export const backgroundOf = (locator: Locator): Promise<string> =>
  locator.evaluate((element) => getComputedStyle(element).backgroundColor);
