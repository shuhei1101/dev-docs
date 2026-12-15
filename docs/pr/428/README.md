# 画面の UI 部品とスタイルを Mantine に置き換え、明暗を規約に合わせる

## 概要

dev-docs の画面の UI 部品とスタイル（Tailwind・shadcn/ui・Base UI・sonner・cmdk など）を、knowledge の書き換えた規約のとおり Mantine に置き換え、mdmark の部品の見た目と明暗を Mantine にそろえる。

## 背景

[#427](https://github.com/shuhei1101/dev-docs/issues/427) の要望。
[shuhei1101/knowledge#675](https://github.com/shuhei1101/knowledge/issues/675)（[PR #676](https://github.com/shuhei1101/knowledge/pull/676)）で、画面の UI 部品の優先順を「mdmark の部品 → Mantine → Mantine に無い部品だけ別の手段」にし、スタイルを Mantine の仕組み 1 つにそろえる規約へ書き換えた。
dev-docs の画面は [#17](https://github.com/shuhei1101/dev-docs/issues/17) で shadcn/ui と Tailwind で作り、[#293](https://github.com/shuhei1101/dev-docs/issues/293)・[#365](https://github.com/shuhei1101/dev-docs/issues/365) で Tailwind のトークンと任意値を整え、[#227](https://github.com/shuhei1101/dev-docs/issues/227)・[PR #354](https://github.com/shuhei1101/dev-docs/pull/354) で本文・表・コメントを mdmark の部品にした。
明暗の切り替えは一度切り替えると OS に従う状態へ戻せず、書き換えた規約と食い違っている（[確認事項の回答](https://github.com/shuhei1101/dev-docs/issues/427#issuecomment-7734909729) で範囲に含めると決定）。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [画面](./画面.mark.md) | 画面の計画書 |
