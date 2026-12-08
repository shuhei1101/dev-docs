# 図のノードと線の種類の一覧を 1 か所から作り、画面と公開ページの map の設定の食い違いを解消する

## 概要

設計書の図のノードと線の種類を 1 つ追加するときに、種類の定義 1 か所を変えれば済むようにし、画面と公開ページの図の外観をそろえる。

## 背景

[Issue #384](https://github.com/shuhei1101/dev-docs/issues/384) の要望。
ノードと線の種類の一覧を、knowledge のスキーマの `enum`・dev-docs の変換の定数・画面の `mdmark-map.json`・リポジトリの直下の `mdmark.config.yaml` が別々に持ち、7 つのクラス全てで表示・アイコン・形状・色のどれかが食い違い、線はキーそのものが違う。
[#381](https://github.com/shuhei1101/dev-docs/issues/381) の点検（作業 PR [#382](https://github.com/shuhei1101/dev-docs/pull/382)）の「B」から起票された。
同じ `diagrams.py` を対象にした [#383](https://github.com/shuhei1101/dev-docs/issues/383)（作業 PR [#387](https://github.com/shuhei1101/dev-docs/pull/387)）はマージ済みで、`x-shape`・`x-diagram` の語彙を knowledge のメタスキーマで定義し、knowledge のテストが dev-docs の値と照合する構造にした。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 変換（`features/convert/`）と公開ページのビルドの計画書 |
| [画面](./画面.mark.md) | 文書の画面の map の設定の計画書 |
