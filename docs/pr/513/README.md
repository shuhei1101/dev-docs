# 文書の画面と本文のプレビューで mdmark の box-sizing を優先し、シーケンス図の参加者の重なりを解消する

## 概要

利用者が、文書の画面と本文のプレビューで、シーケンス図の参加者が隣と重ならない図を参照できるようになる。

## 背景

[Issue #512](https://github.com/shuhei1101/dev-docs/issues/512) の要望。
[PR #504](https://github.com/shuhei1101/dev-docs/pull/504) の画面の確認中に見つかった既存の不具合で、図のノードの幅が 150px から 192px に広がり、180px 間隔で並ぶ参加者が重なる。
原因の指定は、画面の部品を Mantine へ置き換えた [PR #428](https://github.com/shuhei1101/dev-docs/pull/428) で追加された。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [画面](./画面.mark.md) | 画面の計画書 |
