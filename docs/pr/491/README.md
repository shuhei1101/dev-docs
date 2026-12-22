# 画面の API スキーマの結合テストに view-get_file を追加し、エンドポイントの列挙を実装に合わせる

## 概要

develop で失敗している画面の API スキーマの結合テストを成功させ、設計書とメタデータにあるエンドポイントの列挙を実装に合わせる。

## 背景

[Issue #490](https://github.com/shuhei1101/dev-docs/issues/490) の要望。
[PR #440](https://github.com/shuhei1101/dev-docs/pull/440) が本文の画像の取得のエンドポイントを追加した際に、結合テストの期待値へ追加しなかったため、`test_normal` が失敗する（[実行](https://github.com/shuhei1101/dev-docs/actions/runs/51137032451)）。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 結合テストと設計書の計画書 |
