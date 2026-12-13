# 直コミットで引用符の無い日付など JSON の値にできない値を持つ YAML の @file を書き込めるようにする

## 概要

画面の利用者が、引用符の無い日付など YAML としては正しいが JSON の値にできない値を持つ YAML の文書のファイル全体（`@file`）を、直コミットで書き込めるようになる。

## 背景

[#420](https://github.com/shuhei1101/dev-docs/issues/420) の要望で、[#418](https://github.com/shuhei1101/dev-docs/issues/418)（作業 PR [#419](https://github.com/shuhei1101/dev-docs/pull/419)）の後続。

- 直コミット（`POST /_api/sources/{source}/commits`）は、YAML の文書の `@file` を `load_yaml` で読み込んだ値を、project-index の書き込みの API の `replace` 操作の `data` にして送信する
- `load_yaml` は引用符の無い日付（`last_reviewed: 2026-11-03`）を `datetime.date` にするため、JSON の値にできない
- #419 で、送信する前に 400（`errors[].path` が `@file`）で断るようにした

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
