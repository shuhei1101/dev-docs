# 画面の検索の API の matchCount を必須の整数にし、lint の層で ty を basedpyright と並行して試験的に実行する

## 概要

画面の検索の API の `items[].matchCount` を必須の整数にし、画面の検索のダイアログから `null` の扱いを除く。
あわせて、lint の層で型検査器 ty を basedpyright と並行して試験的に実行する。

## 背景

[Issue #399](https://github.com/shuhei1101/dev-docs/issues/399) の要望で、[Issue #393](https://github.com/shuhei1101/dev-docs/issues/393) と [Issue #396](https://github.com/shuhei1101/dev-docs/issues/396) の束。

- #393: [作業 PR #391](https://github.com/shuhei1101/dev-docs/pull/391) で project-index の応答を生成したモデルで受けるようにし、サーバーの内部の `match_count` は常に整数になった。画面の API の契約と画面には `null` の扱いが残り、到達しない分岐になっている
- #396: [作業 PR #394](https://github.com/shuhei1101/dev-docs/pull/394) で lint の層の型検査を basedpyright にした。knowledge の規約『スタイル』（`python-core-style`）のツール構成は ty を basedpyright と並行して試験的に実行するが、#394 のスコープ外にした

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 画面の検索の API の型と、lint の層の型検査の計画書 |
| [画面](./画面.mark.md) | 画面の検索のダイアログの計画書 |
