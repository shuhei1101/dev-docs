# 設計書の変換が行の詳細のマーカーを JSON の引数（`{"at": 行の位置}`）で出す

## 概要

設計書の YAML を Markdown にする変換が、行の詳細のマーカーを mdmark の JSON の引数の書き方で出し、画面の本文の先頭に記載の警告が出ないようにする。

## 背景

[Issue #373](https://github.com/shuhei1101/dev-docs/issues/373) の不具合（依頼元: [shuhei1101/aituber#377](https://github.com/shuhei1101/aituber/issues/377)）。
変換は行の詳細のマーカーを今の書き方（`<!-- row-detail: {行の位置} -->`）で出している。
mdmark は今の書き方の参照を削除済み（[shuhei1101/mdmark#831](https://github.com/shuhei1101/mdmark/issues/831)）のため、配信元 aituber-node-docs のエージェントフローなどを画面で開くと、本文の先頭に記載の警告が出て行の詳細が描かれない。
表のマーカーを JSON の引数へ移した [#238](https://github.com/shuhei1101/dev-docs/issues/238) の後も、行の詳細のマーカーは今の書き方のまま残っている。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 変換の計画書 |
