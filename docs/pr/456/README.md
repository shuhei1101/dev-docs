# スキーマ駆動の変換で、x-shape: sections の要素の中の見出しを持たない Markdown の本文を、ラベルを付けずにブロックで描く

## 概要

利用者が、`x-shape: sections` で項目を並べた文書（規約など）を、項目ごとの見出しと Markdown を描いた本文で画面で読めるようになる。

## 背景

[Issue #455](https://github.com/shuhei1101/dev-docs/issues/455) の要望。
スキーマ駆動の変換（`src/dev_docs/features/convert/markdown.py`）は、`x-shape: sections` の要素の中で `x-heading` を持たないスカラーを `**{title}**: {値}` のラベル付きで出す。
値が `- ` で始まる 1 行の Markdown の本文だと `**本文**: - ...` となって箇条書きとして描かれず、複数行の本文も要素の見出しの直下に `**本文**` の行が毎回入る。
[shuhei1101/knowledge#713](https://github.com/shuhei1101/knowledge/issues/713) で規約スキーマの `items` を `x-shape: sections` にしたため、規約ページの全ての項目で起きる。
[shuhei1101/knowledge#706](https://github.com/shuhei1101/knowledge/issues/706) の終了の条件がこの変更を前提にする。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 変換の計画書 |
