# Markdown の表を持つ値を、一覧の表の行の詳細に表として表示する

## 概要

文書の画面の利用者が、一覧の表に入る値の中の Markdown の表を、行の詳細で表として参照できるようになる。

## 背景

[Issue #576](https://github.com/shuhei1101/dev-docs/issues/576) の要望。
値の中の表が、縦線を含む文字のまま表の 1 つのセルに表示され、読み取れない。
[#570](https://github.com/shuhei1101/dev-docs/issues/570)（[PR #573](https://github.com/shuhei1101/dev-docs/pull/573)）で、コードブロックを持つ値は行の詳細に表示するようにしたが、表を持つ値は対象外だった。
[gui-support#388](https://github.com/shuhei1101/gui-support/issues/388) が完了を待っている。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 設計書の変換の計画書 |
| [反映作業](./反映作業/index.yaml) | 稼働中の画面での表示の確認 |
