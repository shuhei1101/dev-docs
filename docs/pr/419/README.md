# 書き込みの API の要求の本文を project-index の OpenAPI から生成したモデルで組み立てる

## 概要

直コミットが project-index の書き込みの API（`POST /sources/{source}/commits`）へ送信する要求の本文を、辞書ではなく、project-index の OpenAPI の複製から生成したモデル（`CommitDocumentsBody`）で組み立てる。

## 背景

[#418](https://github.com/shuhei1101/dev-docs/issues/418) の要望で、[#412](https://github.com/shuhei1101/dev-docs/issues/412) の後続。

- 作業 PR [#416](https://github.com/shuhei1101/dev-docs/pull/416) が、書き込みの API の応答を生成したモデルで受けるようにした。要求の本文は #416 のスコープ外に残した
- 今は `commits.py` の `to_operations`・`_body_operation`・`commit_edits` が辞書で本文を組み立て、`client.py` の `commit_documents` が受け取った辞書をそのまま送信している
- 外部 API 設計書 API-155-1 は、project-index との入出力を生成したモデルで検証する方針を持つ

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
