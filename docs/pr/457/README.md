# project-index.yaml でルール索引を配信し、索引のエントリの検査を validators に追加する

## 概要

開発者とエージェントが project-index からルール索引（`rules.yaml`）のエントリを書き込むときに、検査に合格したエントリのみが書き込まれるようになる。

## 背景

[Issue #320](https://github.com/shuhei1101/dev-docs/issues/320) の要望。
[shuhei1101/rule-inject#212](https://github.com/shuhei1101/rule-inject/issues/212) で、エントリ 1 件を検査するコマンド `rule-inject-validate-entry` と索引のスキーマが追加された。
dev-docs の配信元の設定はルール索引を配信していないため、project-index の書き込みで索引を検査できない。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
