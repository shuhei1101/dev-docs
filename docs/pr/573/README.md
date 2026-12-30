# project-index への接続を残さずに終了し、コードブロックを持つ値をコードブロックのまま表示する

## 概要

閉じられずに残った接続によって、無関係の結合テストが失敗しないようにする。
文書の画面の利用者が、コードブロックを持つ値を、項目名の下のコードブロックで参照できるようになる。

## 背景

[Issue #572](https://github.com/shuhei1101/dev-docs/issues/572) の要望で、[#571](https://github.com/shuhei1101/dev-docs/issues/571) と [#570](https://github.com/shuhei1101/dev-docs/issues/570) をまとめて対応する。

- [#571](https://github.com/shuhei1101/dev-docs/issues/571): 結合テストの途中で残った接続が回収され、`ResourceWarning` が無関係のテストの失敗になった
- [#570](https://github.com/shuhei1101/dev-docs/issues/570): テスト実行方法の「ランナーでの実行」などのコマンドが、表のセルに文字のまま表示され、読み取れない。[media-transcript#103](https://github.com/shuhei1101/media-transcript/issues/103) が完了を待っている

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 接続の終了と、設計書の変換の計画書 |
