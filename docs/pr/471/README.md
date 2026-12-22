# 主題のタグで分けたサイドバーのグループの見出しを、タグの接頭辞を除いて表示する

## 概要

利用者が、主題のタグで分けたサイドバーのグループを、`文書` のようにタグの接頭辞を除いた見出しで参照できるようになる。

## 背景

[Issue #470](https://github.com/shuhei1101/dev-docs/issues/470) の要望。
配信設定 `nav` の `auto.group_by` に `tags[main].name` を指定すると、見出しが `topic:文書`・`action:公開` のように、タグを管理するための接頭辞を含めて表示される。
[knowledge の PR #728](https://github.com/shuhei1101/knowledge/pull/728) で 4 グループをこの指定で分けた際に見つかり、ユーザーが knowledge の設定で対処せず dev-docs の表示を変更する案を選択した（[確認事項](https://github.com/shuhei1101/knowledge/pull/728#discussion_r5012001095)）。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
