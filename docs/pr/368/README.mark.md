# 配信元の設定で PR ドキュメント（docs/pr/**）を配信する

## 概要

作業 PR の PR ドキュメントと進捗を、dev-docs の画面で開けるようにする。

## 背景

[Issue #367](https://github.com/shuhei1101/dev-docs/issues/367) の要望。
`project-index.yaml` の `root` の行の `exclude` が `"docs/pr/**"` を除外していて、作業 PR の本文の PR ドキュメントのリンクが GitHub のファイルになる。
[shuhei1101/ai-monitor#3880](https://github.com/shuhei1101/ai-monitor/pull/3880) のスコープ外から切り出した。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
