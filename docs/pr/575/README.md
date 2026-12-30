# project-index.yaml から、該当する文書が無い種類 module の記載を削除する

## 概要

配信元の設定 `project-index.yaml` から、該当する文書が 0 件の種類 `module` の記載を削除する。

## 背景

[Issue #574](https://github.com/shuhei1101/dev-docs/issues/574) の要望。
[PR #569](https://github.com/shuhei1101/dev-docs/pull/569) でモジュール構成の設計書を全て削除したが、`id: module` の行は、AI Monitor が設計書のスキーマのバージョンを判別するために残していた。
[ai-monitor#4287](https://github.com/shuhei1101/ai-monitor/issues/4287) で判別に使用する行が `id: scenario` に変わり、この行は不要になった。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 配信元の設定の計画書 |
| [反映作業](./反映作業/index.yaml) | 端末の設定からの `module` の削除 |
