# project-index の応答のモデルを project-index が配置した OpenAPI の本物から生成し、ty の試験的な実行を取り下げる

## 概要

project-index の応答の pydantic のモデルを、手で記載したモックではなく project-index が配置した OpenAPI（commit で固定）から生成する。
あわせて、lint の層の ty の試験的な実行・dev 依存の ty・外部ライブラリの設計書 ty を削除する。

## 背景

[#407](https://github.com/shuhei1101/dev-docs/issues/407) は [#402](https://github.com/shuhei1101/dev-docs/issues/402) と [#392](https://github.com/shuhei1101/dev-docs/issues/392) の束。

- #402: knowledge の規約『スタイル』（`python-core-style`）のツール構成から ty が削除され（[shuhei1101/knowledge#654](https://github.com/shuhei1101/knowledge/pull/654)）、basedpyright が唯一の型検査になった。作業 PR [#400](https://github.com/shuhei1101/dev-docs/pull/400) が develop へ入れた ty の設定が規約から逸脱している
- #392: 作業 PR [#391](https://github.com/shuhei1101/dev-docs/pull/391) は、project-index が OpenAPI を公開していなかったため、[shuhei1101/project-index#339](https://github.com/shuhei1101/project-index/issues/339) の入出力に沿って手で記載したモックからモデルを生成した。shuhei1101/project-index#339 は作業 PR [shuhei1101/project-index#343](https://github.com/shuhei1101/project-index/pull/343)（merge commit [ec1f672](https://github.com/shuhei1101/project-index/commit/ec1f6726de89c547c2c2aa952d51adfe3d06d936)）で `schemas/openapi.json` を配置して閉じた

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
