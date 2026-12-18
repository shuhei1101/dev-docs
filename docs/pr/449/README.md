# コメントパネルのダイアログに開いた直後から名前を付け、文書画面の本文の上の行を狭い幅で 1 行に収める

## 概要

利用者が、コメントのパネルを開いた直後から読み上げでパネルの名前を把握でき、スマホの幅でも文書の画面の本文の上の行（文書の見出しの行・差分のバー・編集のバー）が 1 行に収まって本文を押し下げないようにする。

## 背景

[#448](https://github.com/shuhei1101/dev-docs/issues/448) の要望（[#445](https://github.com/shuhei1101/dev-docs/issues/445)・[#438](https://github.com/shuhei1101/dev-docs/issues/438) の束）。

- #445: 作業 PR [#444](https://github.com/shuhei1101/dev-docs/pull/444) のレビューで対象外の逸脱として報告された（[報告](https://github.com/shuhei1101/dev-docs/pull/444#discussion_r4974248387)）。Storybook のストーリー `docs-docviewscreen--many`（1280x800、500 件）で開くコメントのパネルのダイアログが axe の `aria-dialog-name` に違反する。`SidePanel` の `Drawer.Content` は名前の付与を Mantine の `Drawer.Title` に任せている
- #438: 作業 PR [#435](https://github.com/shuhei1101/dev-docs/pull/435) の Issue受付で、knowledge の規約『レイアウト』（`ui-layout`）の「本文の上の操作の行」に照らして、文書の画面の 3 行も狭い幅で折り返すことが判明し、スコープ外として切り出された

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [画面](./画面.mark.md) | 画面の計画書 |
