# 文書の画面の結合テストが実行ごとに異なるテストでタイムアウトしないようにする

## 概要

文書の画面の結合テストを GitHub Actions のランナーで同じ commit に対して回したときに、毎回同じ結果になるようにする。

## 背景

[Issue #371](https://github.com/shuhei1101/dev-docs/issues/371) の不具合。
作業 PR [#370](https://github.com/shuhei1101/dev-docs/pull/370) の同じ commit で `layer=frontend-integration` を 3 回回したところ、1 回目は mdmark の本文の描画を待つ 7 件、2 回目は目次の `toc_click` 1 件がタイムアウトで失敗し、3 回目は全て pass した。
失敗したテストはどれも、画面が jsDelivr から読み込む mdmark が描いた本文か目次を待つ。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [画面](./画面.mark.md) | 画面の結合テストの計画書 |
