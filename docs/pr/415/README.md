# フォルダ構成の設計書 LAY-275-1 に scripts/project-index-on-conflict.sh のエントリと .gitignore の .jsdelivr-cache の行を追加する

## 概要

フォルダ構成の設計書 LAY-275-1 をリポジトリの実態（`scripts/` のファイルと `.gitignore`）に合わせ、AI Monitor の設計書の検証（`python -m ai_monitor.design_docs validate`）の LAY-275-1 の違反を 0 にする。

## 背景

[#413](https://github.com/shuhei1101/dev-docs/issues/413) の要望。[#408](https://github.com/shuhei1101/dev-docs/pull/408) のマージ前の設計書の検証で、develop でも次の 2 件の違反が出ることに気づいた。

- `entries[scripts]`: [#317](https://github.com/shuhei1101/dev-docs/pull/317)（[#314](https://github.com/shuhei1101/dev-docs/issues/314)）で追加した `scripts/project-index-on-conflict.sh` が、どのエントリにも該当しない
- `gitignore`: [#394](https://github.com/shuhei1101/dev-docs/pull/394) で `.gitignore` に追加した `tests/integration/frontend/.jsdelivr-cache/` が、LAY-275-1 の `gitignore` に無い

同じ設計書の過去の同じ種類の修正は [#290](https://github.com/shuhei1101/dev-docs/issues/290)（[#291](https://github.com/shuhei1101/dev-docs/pull/291)）。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
