# mdmark の参照を develop の最新から v0.16.0 の固定に切り替え、mdmark-version.ini を作成する

## 概要

mdmark の develop の変更で文書の画面が予告なく壊れないように、dev-docs が読み込む mdmark を v0.16.0 に固定し、追従しているバージョンを `mdmark-version.ini` に記載する。

## 背景

[Issue #476](https://github.com/shuhei1101/dev-docs/issues/476) の要望。
dev-docs は [Issue #236](https://github.com/shuhei1101/dev-docs/issues/236) で mdmark の参照の既定を develop の最新にした。
その後、mdmark の公開関数の引数が変わり、全ての文書の本文が表示されなくなった（[Issue #429](https://github.com/shuhei1101/dev-docs/issues/429)）。
配布元の [mdmark#942](https://github.com/shuhei1101/mdmark/issues/942) で、使用するリポジトリは mdmark をタグで読み込み、バージョンアップのたびに届く追従 Issue で上げる方針に変わった。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [画面](./画面.mark.md) | 画面の計画書 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーと、開発用のスクリプト・workflow の計画書 |
