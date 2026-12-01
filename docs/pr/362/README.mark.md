# 文書の画面のストーリー EditWholeFileInvalid の play を合格させ、レビュー中のパネルの狭い幅の高さの上限を決める

## 概要

文書の画面のストーリー `EditWholeFileInvalid` がファイル全体の編集欄を開き、play が合格するようにする。
レビュー中のパネルを狭い幅で下から出すときの高さの上限を部品設計で決め、実装・ストーリー・結合テストを合わせる。

## 背景

[Issue #361](https://github.com/shuhei1101/dev-docs/issues/361) は [Issue #357](https://github.com/shuhei1101/dev-docs/issues/357) と [Issue #358](https://github.com/shuhei1101/dev-docs/issues/358) の束。
どちらも作業 PR [#356](https://github.com/shuhei1101/dev-docs/pull/356) の作業中に見つけ、スコープ外へ回した事象。

- #357: ストーリー `EditWholeFileInvalid` は `?edit=file` を開いてもファイル全体の編集欄が出ず、play の `findByRole("alert")` が失敗する。develop でも同じく失敗する
- #358: レビュー中のパネルは非モーダルで開いたままページと並べて使うが、狭い幅で下から出すときの高さの上限が部品設計に無く、実装は画面の高さの 2/3 まで占める。`detect_screen_issues`（390x844）でストーリー `Narrow`・`MetadataEdits` に `fixed-area-height` が出る

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [画面](./画面.mark.md) | 画面の計画書 |
