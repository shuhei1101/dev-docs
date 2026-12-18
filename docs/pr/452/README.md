# 画面のストーリーの layout-transition の発生元を特定し、文書の画面の狭い幅で目次を出すボタンを本文に重ねない

## 概要

Storybook のストーリーで Impeccable の `layout-transition`（`transition: padding`）が出る発生元を特定して解消または除外の理由を記載し、画面幅 390px の文書の画面で目次を出すボタンが本文の文字に重ならないようにする（[shuhei1101/mdmark#960](https://github.com/shuhei1101/mdmark/issues/960) で解消する）。

## 背景

[#451](https://github.com/shuhei1101/dev-docs/issues/451) は [#447](https://github.com/shuhei1101/dev-docs/issues/447)・[#450](https://github.com/shuhei1101/dev-docs/issues/450) の束。

- #447: [PR #444](https://github.com/shuhei1101/dev-docs/pull/444) のレビューで、`detect_screen_issues` が検査した全てのストーリーで `layout-transition` を要素を特定できずに出した。`frontend/src` には padding を動かす記述が無く、依存（Mantine の core の CSS か mdmark）が差し込むスタイルが発生元の候補。前例は [#272](https://github.com/shuhei1101/dev-docs/issues/272)（sonner の `transition: height`）
- #450: [PR #449](https://github.com/shuhei1101/dev-docs/pull/449) のモック作成で、390px の文書の画面で mdmark が表ごとに描く表のメニューのボタン（`button.mdmark-table-menu`）が本文の段落の文字を隠すことに気づいた。knowledge の規約『表示の安定』（`ui-display-stability`）の「文字が他の要素に隠れない」を満たさない

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [画面](./画面.mark.md) | 画面の計画書 |
