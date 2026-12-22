# アラートの結合テストの関連を、無くなった alert.tsx から conversion-error-alert.tsx に差し替える

## 概要

開発者とエージェントが、アラートの結合テスト（`alert-contrast.spec.ts`）と、テスト対象の部品を関連から相互にたどれるようになる。

## 背景

[Issue #461](https://github.com/shuhei1101/dev-docs/issues/461) の要望。
依頼元は [ai-monitor#3699](https://github.com/shuhei1101/ai-monitor/issues/3699) で、配布先に残る、索引に無い ID を指す関連を配布先ごとに解消する。
[PR #428](https://github.com/shuhei1101/dev-docs/pull/428) の Mantine への置き換えで `alert.tsx` が削除され、テストの行の関連のみが残った。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [画面](./画面.mark.md) | 画面の計画書 |
