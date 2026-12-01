# レビュー中のパネルの狭い幅のクラスから Tailwind の任意値をなくす

## 概要

レビュー中のパネルの狭い幅のクラスから Tailwind の任意値・任意のバリアントをなくし、`index.css` に登録したクラス・バリアントで記載する。

## 背景

[Issue #365](https://github.com/shuhei1101/dev-docs/issues/365) の要望。
作業 PR [#364](https://github.com/shuhei1101/dev-docs/pull/364) の設計レビューで、reviewer が対象外の逸脱として報告した項目（[報告](https://github.com/shuhei1101/dev-docs/pull/364#discussion_r4729786077)）。

- `pending-panel.tsx` の定数 `NARROW_CONTENT`（`max-h-[25dvh]`）と `NARROW_BODY`（`[@media(max-height:24rem)]:*`）が、knowledge の規約『Tailwind』（`react-core-tailwind`）の `arbitrary-01` から外れている
- 定数の文字列は `className` の属性の外にあるため、`eslint.config.js` の `better-tailwindcss/no-restricted-classes` で検出されていない
- #364 では、コメントのパネルと Markdown の項目のパネルの狭い幅の高さを、`index.css`（モジュール構成 [MOD-155-50](https://docs.shuhdev.com/dev-docs/docs/module/MOD-155-50.css.yaml?rev=develop) のスタイル `bottom-sheet-height`）に `@utility`・`@custom-variant` で登録したクラス・バリアントで記載した

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [画面](./画面.mark.md) | 画面の計画書 |
