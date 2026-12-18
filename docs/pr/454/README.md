# 文書画面の本文の相対リンクを、配信中の文書は画面へ、それ以外は GitHub の URL へ移し、README の画像を表示する

## 概要

利用者が dev-docs の画面でリポジトリ直下の `README.md` を開いた際、本文の相対リンクで配信中の文書の画面か GitHub のファイルへ移れ、相対パスの画像を参照できるようにする。

## 背景

[#453](https://github.com/shuhei1101/dev-docs/issues/453) の要望。[shuhei1101/knowledge#701](https://github.com/shuhei1101/knowledge/issues/701) で、「はじめに」のタブの先頭にリポジトリ直下の `README.md` を表示し、README を原本にすると決めた。README の中のリンクと画像は、GitHub で開けるようにリポジトリ直下からの相対パスで記載する。

- nav の「はじめに」の先頭 `{page: root/README.md, title: 概要}` で README を表示する点は済んでいる
- 本文のリンクは `doc-body.tsx` の `onClick` が全ての相対リンクを画面のパスへ移すため、配信していない先（README の `[開発コマンド](docs/dev-command/)` のようなフォルダ）は「文書が見つかりません」になる
- 相対パスの画像は [#433](https://github.com/shuhei1101/dev-docs/issues/433) で、本文のファイルのパスを基準に書き換える処理（`rewrite_images`）を入れた。リポジトリ直下のファイルからの解決を含むかは確認していない

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [画面](./画面.mark.md) | 画面の計画書 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
