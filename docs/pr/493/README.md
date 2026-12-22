# docs/ の目次を index.yaml に一本化し、追従していない README.md を削除する

## 概要

開発者とエージェントが、`docs/` の目次を原本の `index.yaml` のみで参照できるようになり、行の欠けた `README.md` を参照することがなくなる。

## 背景

[Issue #492](https://github.com/shuhei1101/dev-docs/issues/492) の要望。
[PR #491](https://github.com/shuhei1101/dev-docs/pull/491) の設計中に、種類のフォルダの `README.md` が `index.yaml` に追従していないことが見つかった。
`README.md` は配信にも公開ページの生成にも使用されておらず、更新する仕組みも無い。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
