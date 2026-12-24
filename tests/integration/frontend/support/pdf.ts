import { inflateSync } from "node:zlib";

/**
 * Chromium が出力した PDF の、ページごとの描画の命令の並び。
 * ページと描画の命令のオブジェクトの辞書は圧縮されないため、文字列として検索する
 */
export const pdfPageContents = (pdf: Buffer): string[] => {
  const text = pdf.toString("latin1");
  return [...text.matchAll(/\/Type \/Page\n[\s\S]*?\/Contents (\d+) 0 R/g)].map((page) => {
    const id = page[1] ?? "";
    const start = text.indexOf(`\n${id} 0 obj\n`);
    const stream = text.indexOf("stream\n", start) + "stream\n".length;
    const length = /\/Length (\d+)/.exec(text.slice(start, stream))?.[1];
    if (start < 0 || length === undefined) throw new Error(`PDF の描画の命令がありません: ${id}`);
    // 空白のページは、描画の命令が 0 バイトで圧縮もされない
    if (length === "0") return "";
    return inflateSync(pdf.subarray(stream, stream + Number(length))).toString("latin1");
  });
};

/** 文字を描画しないページ（空白のページ）の番号（1 始まり） */
export const blankPdfPages = (pdf: Buffer): number[] =>
  pdfPageContents(pdf).flatMap((content, index) => (/\bBT\b/.test(content) ? [] : [index + 1]));

/** PDF に出力された外部へのリンクの URL */
export const pdfLinks = (pdf: Buffer): string[] =>
  [...pdf.toString("latin1").matchAll(/\/URI \(([^)]*)\)/g)].map((link) => link[1] ?? "");
