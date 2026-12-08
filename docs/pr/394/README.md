# Python の Any を lint で止め、型検査を basedpyright に、依存の向きの検査に import-linter を入れる

## 概要

dev-docs の Python のコードで、`Any` を新規に記載すると lint で止まるようにし、型検査を basedpyright に、依存の向きの検査を import-linter にして knowledge の規約『スタイル』のツール構成に合わせる。
既存の違反はベースラインと `per-file-ignores` に記録し、修正したファイルから外していく。

## 背景

[Issue #386](https://github.com/shuhei1101/dev-docs/issues/386) の要望。
`src/` の `Any` は 241 か所で理由のコメントを持たず、`pyproject.toml` の ruff は `ANN` を選ばず、mypy の `strict` は `disallow_any_explicit` を含まないため、新規の `Any` も検査で止まらない。
knowledge の規約『スタイル』（`python-core-style`）は [shuhei1101/knowledge#634](https://github.com/shuhei1101/knowledge/issues/634) で `Any` を検知する設定と段階的に有効にする方法を定めており、型検査は basedpyright、依存の向きは import-linter としているが、dev-docs は mypy を使用し import-linter を持たない。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの検査の設定の計画書 |
