# src の `.get(…) or <リテラル>` の既定値の直書きをモデル・定数に集め、7 ファイルの明示の Any を修正する

## 概要

`src/dev_docs/` の `.get(…) or <リテラル>` で直書きしている既定値をモデル・定数・設定に集め、`per-file-ignores` に並ぶ 7 ファイルの明示の `Any` を修正する。

## 背景

[#398](https://github.com/shuhei1101/dev-docs/issues/398) の要望。[#386](https://github.com/shuhei1101/dev-docs/issues/386) の「困っていること・現状」に挙がった既定値の直書きが、作業 PR [#394](https://github.com/shuhei1101/dev-docs/pull/394) のスコープ外になった。
7 ファイルの明示の `Any` の修正は、計画で [#397](https://github.com/shuhei1101/dev-docs/issues/397) から移した範囲。#397 の作業 PR [#403](https://github.com/shuhei1101/dev-docs/pull/403) は残りのファイルを修正して develop へマージ済み。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
