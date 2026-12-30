# モジュール構成の設計書を廃止し、設計書のスキーマを design-schemas/v17.0.0 へ変更する

## 概要

モジュール構成の設計書を、ファイル単位・機能単位とも廃止し、残る設計書を `design-schemas/v17.0.0` のスキーマに合わせる。

## 背景

[Issue #565](https://github.com/shuhei1101/dev-docs/issues/565) の要望。
利用者は、ファイル単位の設計書の作成・レビュー・参照による無駄が大きいと指摘し、早期の廃止を求めている。
[rule-inject#300](https://github.com/shuhei1101/rule-inject/pull/300) の試行の結果を受けて、全リポジトリへの展開が[承認された](https://github.com/shuhei1101/rule-inject/pull/300#discussion_r5093966264)。
利用者は、[機能単位の全体構成も不要と判断した](https://github.com/shuhei1101/dev-docs/pull/569#issuecomment-8213744430)（[knowledge#819](https://github.com/shuhei1101/knowledge/issues/819)）。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理・影響調査の結果・変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | サーバーの計画書（配信元の設定・設計書全体の移行・反映作業を含む） |
| [画面](./画面.mark.md) | 画面の計画書 |
| [管理用プラグイン](./管理用プラグイン.mark.md) | 管理用プラグインの計画書 |
