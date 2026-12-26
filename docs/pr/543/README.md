# 文書の画面の狭い幅で「コメントの場所」の移動先をパネルに隠さず表示し、画面設計に `markdown` を記載して表示と一致させる

## 概要

狭い幅の文書の画面で、利用者が、コメントのパネルから移動した先のマーカーを確認できるようになる。
画面設計には、Markdown を含み得る値の出し方を記載し、実装の表示と一致させる。

## 背景

[Issue #542](https://github.com/shuhei1101/dev-docs/issues/542) の要望（[#541](https://github.com/shuhei1101/dev-docs/issues/541) と [#539](https://github.com/shuhei1101/dev-docs/issues/539) の束）。

- [#541](https://github.com/shuhei1101/dev-docs/issues/541): 幅 48rem 未満では、コメントのパネルが画面の下に重なり、移動先のマーカーを隠す場合がある。メタデータの画面の同じ型の事象は [PR #540](https://github.com/shuhei1101/dev-docs/pull/540) で対応済み
- [#539](https://github.com/shuhei1101/dev-docs/issues/539): 画面設計 4 件に `markdown` のキーが無く、規約『Markdown を含み得る値の出し方』から逸脱している。[PR #536](https://github.com/shuhei1101/dev-docs/pull/536) のレビューで見つかった

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [画面](./画面.mark.md) | 画面の計画書 |
