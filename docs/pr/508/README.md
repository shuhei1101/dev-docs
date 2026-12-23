# 更新の結合テストの期待値を、dev-docs のバージョンを上げても pass する値に変更する

## 概要

`pyproject.toml` の `version` をどの値に変更しても、更新の結合テストが pass するようにする。

## 背景

[Issue #505](https://github.com/shuhei1101/dev-docs/issues/505) の要望。
[Issue #503](https://github.com/shuhei1101/dev-docs/issues/503) の区切りで `version` を `0.1.0` へ変更したため、更新前のバージョンを `0.0.0` と直書きした結合テスト 2 件が fail している。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 結合テストの計画書 |
