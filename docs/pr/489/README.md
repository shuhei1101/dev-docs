# `gh run watch` が途中で停止しても `run_runner` が実行の終了まで待機し、project-index の旧ガイドへのリンクを移動先へ修正する

## 概要

ランナーで実行したテストの結果を、`gh run watch` の途中停止に影響されずに取得できるようにする。
あわせて、使い方の文書から project-index の手順書と設計書を開けるようにする。

## 背景

[Issue #488](https://github.com/shuhei1101/dev-docs/issues/488) は、次の 2 件をまとめた要望である。

- [Issue #487](https://github.com/shuhei1101/dev-docs/issues/487): `gh run watch` は GitHub API の一時的なエラーで、実行の終了前に停止することがある。`run_runner` は終了を確認せずにログを取得するため、workflow が正常でも終了コード 1 で終わる
- [Issue #486](https://github.com/shuhei1101/dev-docs/issues/486): [project-index PR #432](https://github.com/shuhei1101/project-index/pull/432) が `docs/guide/` の Markdown を手順書と設計書へ移して削除したため、dev-docs のガイドにあるリンクを開けない

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | テスト実行方法とガイドの計画書 |
