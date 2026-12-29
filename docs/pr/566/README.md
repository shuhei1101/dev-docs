# 画面の右下の通知のうち、成功と案内を role="status" で読み上げる

## 概要

スクリーンリーダーの利用者が、保存の完了などの通知で、読み上げ中の内容に割り込まれないようになる。

## 背景

[Issue #564](https://github.com/shuhei1101/dev-docs/issues/564) の要望。
画面の右下の通知は、成功と案内もエラーと同じ `role="alert"` になり、画面設計の定めと一致していない。
[PR #563](https://github.com/shuhei1101/dev-docs/pull/563) の[レビュー](https://github.com/shuhei1101/dev-docs/pull/563#discussion_r5087066660)で見つかった、変更の前からある不具合である。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [画面](./画面.mark.md) | 通知と案内の読み上げの計画書 |
