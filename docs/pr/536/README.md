# 押せる要素のカーソルを pointer に統一して検査を追加し、mdmark の回避策の削除と保留した基準画像の更新をする

## 概要

利用者が、カーソルの形で、押せる要素と押せない要素を見分けられるようになる。
あわせて、不要になった mdmark の回避策を削除し、保留していた基準の画像を更新する。

## 背景

[Issue #535](https://github.com/shuhei1101/dev-docs/issues/535)（[#534](https://github.com/shuhei1101/dev-docs/issues/534)・[#531](https://github.com/shuhei1101/dev-docs/issues/531)・[#522](https://github.com/shuhei1101/dev-docs/issues/522) の束）の要望。
[PR #533](https://github.com/shuhei1101/dev-docs/pull/533) で mdmark v0.17.2 を取り込み、3 件の前提がそろった。
v0.17.2 は、行を押せない表にする指定・閉じたテーブル設定のパネルを隠す CSS・狭い幅の横スクロールの修正を含む。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [画面](./画面.mark.md) | 画面の計画書 |
