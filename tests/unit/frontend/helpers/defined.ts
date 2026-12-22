/** 添字・索引で取り出した値をテストの前提にする。undefined ならテストを失敗させ、undefined を除いた型で返却する */
export const defined = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("テストの前提の値がありません");
  return value;
};
