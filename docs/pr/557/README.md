# 直コミットの送信後の切断で結果が分からないことを案内し、project-index の読み込み中を接続の失敗と区別して表示する

## 概要

利用者が、直コミットの送信後に接続が切れた場合にコミットの結果を確認でき、project-index が配信元を読み込み中の場合に、時間を空けて再実行すればよいことを画面で確認できるようになる。

## 背景

[Issue #556](https://github.com/shuhei1101/dev-docs/issues/556)（[#555](https://github.com/shuhei1101/dev-docs/issues/555) と [#549](https://github.com/shuhei1101/dev-docs/issues/549) の束）の要望。
#555 は [PR #554](https://github.com/shuhei1101/dev-docs/pull/554) のスコープ外の項目、#549 は [project-index の PR #461](https://github.com/shuhei1101/project-index/pull/461) で追加された応答への追従である。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | エラーの変換と応答の計画書 |
| [画面](./画面.mark.md) | 失敗の表示と通知の計画書 |
