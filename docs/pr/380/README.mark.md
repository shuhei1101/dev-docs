# nav の auto.group_by: tags.{接頭辞} で、`接頭辞:値` の文字列の配列のタグを値ごとのグループにまとめる

## 概要

配信元の管理者が、`nav` の `auto.group_by` に `tags.{接頭辞}` を指定して、`{接頭辞}:{値}` の文字列の配列でタグを持つ文書を、値ごとのグループにまとめてサイドバーに並べられるようにする。

## 背景

[Issue #379](https://github.com/shuhei1101/dev-docs/issues/379) の要望。
管理用の YAML（`files.yml`）の行と knowledge のスキーマの文書は、タグを `{接頭辞}:{値}` の文字列の配列で持つ。
画面のナビゲーションの組み立ての `_group_value` は `tags.pr` を文書の YAML の項目のパスとしてたどるだけで、タグが辞書（`tags: {lang: python}`）のときしか値を取れず、文字列の配列のタグを持つ文書は全て「その他」に入る。
[shuhei1101/ai-monitor#3930](https://github.com/shuhei1101/ai-monitor/pull/3930) で `auto: {document: files_pr, group_by: tags.pr}` を記載したところ、PR ドキュメントのタブのサイドバーが「その他」1 つになった。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
