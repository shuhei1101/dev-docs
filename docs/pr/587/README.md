# package-lock.json と異なる依存で画面をビルドする commit を、Git フックで停止する

## 概要

`node_modules/` の依存が `package-lock.json` と一致しない worktree で、画面のビルドの対象を含む commit を停止し、対処方法を表示する。

## 背景

[#586](https://github.com/shuhei1101/dev-docs/issues/586) の要望。
[#569](https://github.com/shuhei1101/dev-docs/pull/569) で、`package-lock.json` と異なる依存で作成した成果物が develop に取り込まれた。
成果物は [#585](https://github.com/shuhei1101/dev-docs/pull/585) で元に戻ったが、依存を確認する処理は無い。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理・変更箇所の由来 |
| [画面](./画面.mark.md) | 画面をビルドする Git フックの設定と文書を修正する計画書 |
