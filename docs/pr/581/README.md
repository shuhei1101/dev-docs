# test.yml の uv の依存のキャッシュを、setup-uv による uv のキャッシュのみに変更する

## 概要

`.github/workflows/test.yml` の Python の依存のキャッシュを、`.venv` を含まない uv のキャッシュのみに変更する。

## 背景

[#580](https://github.com/shuhei1101/dev-docs/issues/580) の要望。
knowledge の規約『Git フックと CI で動かすもの』（`dev-hook-ci-scope`）の `cache-01` が、`.venv` をキャッシュしない決まりに変わった（[knowledge#836](https://github.com/shuhei1101/knowledge/pull/836)）。
現在の構成は、[#423](https://github.com/shuhei1101/dev-docs/issues/423) の不具合の対策として [#424](https://github.com/shuhei1101/dev-docs/pull/424) で導入された。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
