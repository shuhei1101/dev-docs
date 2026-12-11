# schema_to_markdown に、表のキーのマーカーを出さない指定を追加する

## 概要

`schema_to_markdown` を呼ぶ利用者が、表のキーのマーカー（`<!-- dev-docs-table: {キー} -->` の行）を持たない Markdown を受け取れるようにする。

## 背景

[Issue #425](https://github.com/shuhei1101/dev-docs/issues/425) の要望。
ai-monitor は設計書の Markdown の組み立てを `schema_to_markdown` に置き換え、出力を加工せずに書き出す（[shuhei1101/ai-monitor#3977](https://github.com/shuhei1101/ai-monitor/pull/3977)）。
表のキーのマーカーは dev-docs の画面だけが使用し、mdmark の点検は知らないマーカーとして `unknown_mark` を返却するため、利用する側（ai-monitor・knowledge の `scripts/build_markdown_templates.py`）が行を自分で削除している。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
