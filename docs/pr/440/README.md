# 配信元をまたぐリンクと本文の画像を画面に表示し、設定画面の状態バッジのコントラストと折り返しを修正する

## 概要

利用者が、手順書などの本文から別の配信元の文書へのリンクと、本文の横に配置した画像を画面で参照できるようにする。
あわせて、設定画面の配信元の表の状態バッジを、全ての状態でコントラストの基準を満たし、狭い幅でも文言を省略せずに表示する。

## 背景

[#439](https://github.com/shuhei1101/dev-docs/issues/439) の要望（[#436](https://github.com/shuhei1101/dev-docs/issues/436)・[#437](https://github.com/shuhei1101/dev-docs/issues/437)・[#433](https://github.com/shuhei1101/dev-docs/issues/433) の束）。

- #433: 利用者向けの手順書を、機能ごとのフォルダに 1 ページ 1 手順で配置する構成へ移す（[shuhei1101/knowledge#681](https://github.com/shuhei1101/knowledge/issues/681)）。今は別の配信元の文書を GitHub か公開ドメインの URL で毎回記載するしかなく、本文の画像を返却する経路も無い。画像の取得に使用する project-index の読み取り API は [shuhei1101/project-index#384](https://github.com/shuhei1101/project-index/issues/384)（[#385](https://github.com/shuhei1101/project-index/pull/385)）で develop へ入った
- #436: 作業 PR [#435](https://github.com/shuhei1101/dev-docs/pull/435) のモック作成で、状態バッジ（配信中）の文字色が axe の `color-contrast` で検出された。結合テストは配信停止のバッジのみを検査している
- #437: #435 のレビューで対象外の逸脱として報告された（[報告](https://github.com/shuhei1101/dev-docs/pull/435#discussion_r4966138100)）。768px の幅で状態バッジの文言が省略され、全文を表示する導線が無い。画面設計 `SCR-155-3` の要素『状態』は折り返すと定めている

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
| [画面](./画面.mark.md) | 画面の計画書 |
