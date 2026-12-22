# 管理用の YAML に行が無いファイル 8 件の行を追加し、nav の '@folder' で管理用の YAML の行の文書もフォルダごとに分ける

## 概要

開発者とエージェントが、管理用の YAML に行が無かった 8 件のファイルも検索と関連のたどりで見つけられるようになる。
利用者が、ソースコードやテストなど管理用の YAML に行を持つ文書を、文書の画面のサイドバーでフォルダごとに参照できるようになる。

## 背景

[Issue #465](https://github.com/shuhei1101/dev-docs/issues/465) の要望。
次の 2 件をまとめて対応する。

- [#463](https://github.com/shuhei1101/dev-docs/issues/463): コードとテストを管理用の YAML の対象に入れた [PR #270](https://github.com/shuhei1101/dev-docs/pull/270) の後に追加されたファイルのうち、8 件に行が無い
- [#464](https://github.com/shuhei1101/dev-docs/issues/464): `nav` の `auto` に `group_by: '@folder'` を指定しても、管理用の YAML の行の文書は 1 列に並ぶ。依頼元の [ai-monitor#3701](https://github.com/shuhei1101/ai-monitor/pull/3701) は、フォルダごとに `group` と `filter` を記載して回避している

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
