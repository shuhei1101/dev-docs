# テストの準備の Markdown の表のマーカーを mdmark の JSON の記載へ移し、画面の前の記載方法の扱いを削除する

## 概要

テストの準備の Markdown の表のマーカーを mdmark の JSON の引数の記載へ移し、文書の画面の `tables.ts` から前の記載方法（`+columns`・`hide=`）の扱いを削除する。

## 背景

[Issue #244](https://github.com/shuhei1101/dev-docs/issues/244) の要望（[#238](https://github.com/shuhei1101/dev-docs/pull/238) のスコープ外から切り出した Issue）。
#238 で、変換が出す表のマーカーを JSON の引数の記載へ移し、画面は JSON の記載と前の記載方法の両方を扱うようにした。
mdmark が前の記載方法を参照しなくなる [shuhei1101/mdmark#479](https://github.com/shuhei1101/mdmark/issues/479) と、mdmark の参照を develop の最新にする [#236](https://github.com/shuhei1101/dev-docs/issues/236) が閉じ、画面の前の記載方法の扱いと、それを確認するテストの準備が要らなくなった。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [画面](./画面.mark.md) | 画面の計画書 |
