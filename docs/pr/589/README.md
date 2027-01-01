# TypeScript のテストの直前に、概要と正常系・異常系のコメントを追加する

## 概要

TypeScript の全てのテストの直前に、条件と期待する結果を含む概要と、末尾の（正常系）か（異常系）を持つコメントを記載し、新規の違反を lint で検出する。

## 背景

[Issue #588](https://github.com/shuhei1101/dev-docs/issues/588) の要望。
knowledge の規約『テスト戦略』（`testing-core-strategy`）の `test-function-format-02` が定めるコメントを、必須のまま維持すると決定した（[knowledge#837](https://github.com/shuhei1101/knowledge/issues/837)・[knowledge#838](https://github.com/shuhei1101/knowledge/pull/838)）。
既存のテストには、コメントの無いものが残っている。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [画面](./画面.mark.md) | 画面のテストのコメントと lint の計画書 |
