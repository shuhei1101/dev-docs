# 型検査の設定を knowledge の規約（Any の禁止・ベースラインの lock・Literal の網羅）にそろえる

## 概要

Python と画面（TypeScript）の型検査・lint の設定を knowledge の規約にそろえ、Any の流入・理由の無い抑止・値の閉じた分岐の漏れを lint の層で検出する。

## 背景

[Issue #431](https://github.com/shuhei1101/dev-docs/issues/431) の要望。knowledge の規約が 2026-12-16 に更新され（[a777d2a](https://github.com/shuhei1101/knowledge/commit/a777d2ac850c9031a552cefba6325c6bc4e1116b)）、型検査で止めるもの・既存の違反の記録方法・tsconfig と typescript-eslint の設定を決定した。
develop の `pyproject.toml`・`frontend/tsconfig.json`・`eslint.config.js` とテスト実行方法の lint の層（TL-7）は、規約より緩い設定のままになっている。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | Python の型検査・lint の設定の計画書 |
| [画面](./画面.mark.md) | 画面の型検査・lint の設定の計画書 |
