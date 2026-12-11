# 書き込みの API の応答を project-index の OpenAPI から生成したモデルで受け取る

## 概要

project-index の書き込みの API（`POST /sources/{source}/commits`）の応答を、手で記載したモデルではなく、project-index が配置した OpenAPI（`schemas/openapi.json`）から生成したモデルで受け取る。

## 背景

[#412](https://github.com/shuhei1101/dev-docs/issues/412) の要望で、[#392](https://github.com/shuhei1101/dev-docs/issues/392) の後続。

- 作業 PR [#408](https://github.com/shuhei1101/dev-docs/pull/408)（起点 Issue [#407](https://github.com/shuhei1101/dev-docs/issues/407)）は、読み取り API と端末の設定の API の応答のモデルを project-index の commit [06415a1](https://github.com/shuhei1101/project-index/commit/06415a1e7e6fa9b1c90f55d09a25581e362fea07) の OpenAPI の複製から生成するように付け替えた。書き込みの API は OpenAPI に無かったため、スコープ外にした
- [shuhei1101/project-index#344](https://github.com/shuhei1101/project-index/issues/344) が、作業 PR [shuhei1101/project-index#354](https://github.com/shuhei1101/project-index/pull/354)（commit [5b38203](https://github.com/shuhei1101/project-index/commit/5b3820320e53f1a3f680b3550e414b10f3a62504)）で書き込みの API を `schemas/openapi.json` へ追加して閉じた

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
