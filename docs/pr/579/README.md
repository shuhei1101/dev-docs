# node_modules の無い worktree の commit で、Git フックが pnpm の依存のインストールを起動しないようにする

## 概要

`node_modules/` の無い worktree で commit しても、Git の `pre-commit` フックが pnpm による依存インストールを起動せず、`node_modules/` と `pnpm-lock.yaml` が生成されないようにする。

## 背景

[#578](https://github.com/shuhei1101/dev-docs/issues/578) の要望。
ai-monitor で発生した事象と原因が同じで、[ai-monitor#4343](https://github.com/shuhei1101/ai-monitor/pull/4343) と同じ方法で修正する。
このリポジトリでは、この作業 PR の worktree で事象を再現した。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理・変更箇所の由来 |
| [画面](./画面.mark.md) | 画面をビルドする Git フックの設定と文書を修正する計画書 |
