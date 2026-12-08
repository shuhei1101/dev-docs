# 設計書の x-shape・x-diagram の語彙と変換を 1 か所にまとめ、メタスキーマとの一致をテストで確認する

## 概要

設計書の表し方（`x-shape`）と図の種類（`x-diagram`）を 1 つ追加するときに、語彙の定義 1 か所と変換の実装 1 か所を変えれば済むようにし、2 つのずれをテストで検知する。

## 背景

[Issue #383](https://github.com/shuhei1101/dev-docs/issues/383) の要望。
`x-shape`・`x-diagram` の語彙と YAML を Markdown にする変換を、knowledge のメタスキーマ・dev-docs の変換・ai-monitor の Markdown の生成が別々に持ち、表し方を追加するたびに 3 つのリポジトリを手で合わせている。
dev-docs は `x-diagram` の `flowchart` を描き既定にもしているが、メタスキーマの `enum` に `flowchart` が無く、語彙とメタスキーマの一致を確認するテストも無い。
[#381](https://github.com/shuhei1101/dev-docs/issues/381) の点検（作業 PR [#382](https://github.com/shuhei1101/dev-docs/pull/382)）の「A」から起票された。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 変換（`features/convert/`）の計画書 |
