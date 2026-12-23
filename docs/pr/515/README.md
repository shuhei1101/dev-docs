# リビジョンの差分で、URL のリビジョンのみが異なるブロックを強調せず、mdmark v0.17.0 への追従を完了する

## 概要

利用者が、文書の画面のリビジョンの差分で、内容が変わった箇所のみを強調した本文を参照できるようになる。
あわせて、mdmark v0.17.0 への追従の残りを完了する。

## 背景

[Issue #514](https://github.com/shuhei1101/dev-docs/issues/514) の要望。
次の 2 件の Issue を 1 つの作業 PR で対応する。

| Issue | 背景 |
| --- | --- |
| [#507](https://github.com/shuhei1101/dev-docs/issues/507) | [PR #504](https://github.com/shuhei1101/dev-docs/pull/504) のレビューで、内容が変わっていない画像と GitHub へのリンクを持つブロックが、変更ありとして強調される既存の不具合が見つかった |
| [#511](https://github.com/shuhei1101/dev-docs/issues/511) | mdmark v0.17.0 が公開された。バージョンの更新は [PR #504](https://github.com/shuhei1101/dev-docs/pull/504) で完了しており、確認と反映作業が残っている |

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
| [画面](./画面.mark.md) | 画面の計画書 |
