# nav の auto の folder_depth を project-index の応答から受け取り、階層の数の上限を画面で有効にする

## 概要

利用者が、配信元の `project-index.yaml` にある `nav` の `auto` に `folder_depth` を記載して、文書の画面のサイドバーに並ぶフォルダの階層の数を制限できるようになる。

## 背景

[Issue #467](https://github.com/shuhei1101/dev-docs/issues/467) の要望。
[PR #466](https://github.com/shuhei1101/dev-docs/pull/466) で `folder_depth` を処理する関数を作成したが、project-index の応答と dev-docs の応答モデルに `folder_depth` が無く、設定に記載しても画面では有効にならない。
前提の [project-index#408](https://github.com/shuhei1101/project-index/issues/408) は、[project-index#425](https://github.com/shuhei1101/project-index/pull/425) で対応済み。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
