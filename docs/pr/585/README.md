# 結合テスト（フロント）の全件実行で断続的に失敗するテストを修正する

## 概要

結合テスト（フロント）の全件実行で断続的に失敗するテストを、原因を特定して修正し、同じ commit での実行結果が変わらないようにする。

## 背景

[Issue #584](https://github.com/shuhei1101/dev-docs/issues/584)（[#583](https://github.com/shuhei1101/dev-docs/issues/583)・[#582](https://github.com/shuhei1101/dev-docs/issues/582) の束）の要望。
[PR #581](https://github.com/shuhei1101/dev-docs/pull/581) の確認で、変更していないテストがランナーの全件実行で断続的に失敗した。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [画面](./画面.mark.md) | 画面のテストと Storybook 設定の計画書 |
