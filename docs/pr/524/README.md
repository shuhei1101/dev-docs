# mdmark の CSS の適用後に表の列幅を計測し、mdmark v0.17.1 へ追従する

## 概要

利用者が、mdmark の CSS が遅れて届いた場合も、メタデータの画面・設定画面・文書の画面の表を正しい列幅で参照できるようになる。
あわせて、使用する mdmark を v0.17.1 に更新し、変更へ追従する。

## 背景

[Issue #523](https://github.com/shuhei1101/dev-docs/issues/523) の要望。
次の 2 件の Issue を 1 つの作業 PR で対応する。

| Issue | 背景 |
| --- | --- |
| [#521](https://github.com/shuhei1101/dev-docs/issues/521) | [PR #520](https://github.com/shuhei1101/dev-docs/pull/520) の撮影で、表の列幅が狭いまま残る表示が見つかった。画面が mdmark の CSS の読み込みを待たずに表を描くことが原因 |
| [#519](https://github.com/shuhei1101/dev-docs/issues/519) | mdmark v0.17.1 が公開された。列幅の不具合は v0.17.1 でも再現するため、追従では解消しない |

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [画面](./画面.mark.md) | 画面の計画書 |
