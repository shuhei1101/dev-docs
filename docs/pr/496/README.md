# 直コミットの衝突で PR のみを作るスクリプト scripts/project-index-on-conflict.sh を削除する

## 概要

直コミットの衝突で PR のみを作る `scripts/project-index-on-conflict.sh` を、専用のテスト・設計書・参照する記述と合わせて削除する。

## 背景

[Issue #495](https://github.com/shuhei1101/dev-docs/issues/495) の要望。
[PR #317](https://github.com/shuhei1101/dev-docs/pull/317) で追加したスクリプトは、起点の Issue を作らない。
起点の Issue も作る AI Monitor の `python -m ai_monitor.direct_commit_conflict`（[ai-monitor#3943](https://github.com/shuhei1101/ai-monitor/issues/3943)）に置き換わり、どこからも実行されなくなった。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
