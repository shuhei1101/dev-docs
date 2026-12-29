# 送信の失敗の見出しとエラーの通知を利用者が確認できる表示にし、project-index の書き込みを待つ上限を延長する

## 概要

利用者が、送信の失敗の内容を見出しで把握し、エラーの通知を自分で閉じるまで確認できるようになる。
あわせて、project-index の応答の上限の延長後も、直コミットの結果を時間切れにせず受け取れるようにする。

## 背景

[Issue #562](https://github.com/shuhei1101/dev-docs/issues/562)（[#560](https://github.com/shuhei1101/dev-docs/issues/560)・[#561](https://github.com/shuhei1101/dev-docs/issues/561)・[#558](https://github.com/shuhei1101/dev-docs/issues/558)・[#559](https://github.com/shuhei1101/dev-docs/issues/559) の束）の要望。
見出しと通知の 3 件は、[PR #557](https://github.com/shuhei1101/dev-docs/pull/557) の作業で見つけた、規約への逸脱と不具合である。
待ちの上限は、[project-index#468](https://github.com/shuhei1101/project-index/pull/468) で応答の上限が 48 秒から 70 秒へ延長されたことに追従する。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 待ちの上限と、直コミットの失敗の応答の計画書 |
| [画面](./画面.mark.md) | 送信の失敗の見出し・通知と、画面の待ちの既定値の計画書 |
