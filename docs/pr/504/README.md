# design-schemas の ref を最新のタグに統一し、文書の画面の表セルのリンク・画像、図の描画時間、点線・太線の矢印を修正する

## 概要

利用者が、文書の画面で、表の中のリンクと画像を開き、点線・太線の矢印を見分け、図の多い文書を待たずに参照できるようになる。
あわせて、`design-schemas` の `ref` を最新のタグに統一し、既存の設計書を検証に合格させる。

## 背景

[Issue #502](https://github.com/shuhei1101/dev-docs/issues/502) の要望。
次の 4 件の Issue を 1 つの作業 PR で対応する。

| Issue | 背景 |
| --- | --- |
| [#499](https://github.com/shuhei1101/dev-docs/issues/499) | [PR #497](https://github.com/shuhei1101/dev-docs/pull/497) で新しいスキーマを参照する行を追加し、`ref` のバージョンが混在した |
| [#498](https://github.com/shuhei1101/dev-docs/issues/498) | [PR #497](https://github.com/shuhei1101/dev-docs/pull/497) のレビューで、表のセルのリンクと画像が書き換わらない既存の不具合が見つかった |
| [#500](https://github.com/shuhei1101/dev-docs/issues/500) | [project-index PR #442](https://github.com/shuhei1101/project-index/pull/442) のレビュー中に、シーケンス図 58 件の文書の描画に約 40 秒かかることが見つかった |
| [#501](https://github.com/shuhei1101/dev-docs/issues/501) | 同じ PR の画面の確認中に、点線の矢印が実線で表示されることが見つかった |

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
| [画面](./画面.mark.md) | 画面の計画書 |
