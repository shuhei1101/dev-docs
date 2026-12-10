# basedpyright のベースラインに残る明示の Any 以外の違反を修正し、ベースラインから除外する

## 概要

`.basedpyright/baseline.json` に残る明示の `Any`（`reportExplicitAny`）以外の違反を修正し、ベースラインから除外する。

## 背景

[#405](https://github.com/shuhei1101/dev-docs/issues/405) の要望。作業 PR [#403](https://github.com/shuhei1101/dev-docs/pull/403)（起点 Issue [#397](https://github.com/shuhei1101/dev-docs/issues/397)）は明示の `Any` だけを修正し、暗黙の Any（`reportUnknown*`）と `reportPrivateUsage`・`reportDeprecated` などの違反をスコープ外にした。
既定値の直書きと 7 ファイルの明示の `Any` を修正した作業 PR [#406](https://github.com/shuhei1101/dev-docs/pull/406)（起点 Issue [#398](https://github.com/shuhei1101/dev-docs/issues/398)）も develop へマージ済み。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
| [管理用プラグイン](./管理用プラグイン.mark.md) | 管理用プラグインの計画書 |
