# 書き込みの API の失敗の kinds・reason を、生成した ProblemDetail の宣言したキーで受け取る

## 概要

書き込みの API の 403 の `kinds` と 409 の `reason` を、project-index の OpenAPI に宣言されたキーとして生成したモデルから受け取る。

## 背景

[#417](https://github.com/shuhei1101/dev-docs/issues/417) の要望で、[#412](https://github.com/shuhei1101/dev-docs/issues/412)（作業 PR [#416](https://github.com/shuhei1101/dev-docs/pull/416)）の後続。

- #416 は書き込みの API の応答を生成したモデルで受け取るようにしたが、project-index の `ProblemDetail` が `kinds`・`reason` を宣言していなかったため、追加のキー（`model_extra`）から型を検証して読み取っている
- [shuhei1101/project-index#357](https://github.com/shuhei1101/project-index/issues/357) が、作業 PR [shuhei1101/project-index#363](https://github.com/shuhei1101/project-index/pull/363)（commit [8f5c82a](https://github.com/shuhei1101/project-index/commit/8f5c82a45f46f5a36c1f9492bab59f4be328d5fe)）で閉じた。`ProblemDetail` は例外ごとのモデル（`{例外名}Problem`）を `type` で判別する `oneOf` に変わり、`kinds` は `DirectCommitNotPermittedErrorProblem`、409 の `reason` は `BaseCommitUnusableErrorProblem` などが宣言する
- commit 8f5c82a の `ReadOnlyKindErrorProblem` は、SQLite の表の行の種類への書き込みを断った 403 の本文が持つ `errors` を宣言していない。[shuhei1101/project-index#368](https://github.com/shuhei1101/project-index/issues/368) で修正し、その修正を含む commit の `schemas/openapi.json` を複製する

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
