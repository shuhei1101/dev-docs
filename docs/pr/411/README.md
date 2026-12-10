# テストの全件実行の workflow で依存とブラウザを lockfile のハッシュをキーにキャッシュし、develop でキャッシュを作る

## 概要

テストの全件実行の workflow が、lockfile が変わっていない実行では依存とブラウザを入れ直さず、新規の作業ブランチの 1 回目の実行から develop のキャッシュを使用できるようになる。

## 背景

[Issue #404](https://github.com/shuhei1101/dev-docs/issues/404) の要望。
[.github/workflows/test.yml](https://github.com/shuhei1101/dev-docs/blob/da7ca6e/.github/workflows/test.yml) は、毎回の実行で `uv sync --frozen`・`npm ci`・`npx playwright install --with-deps chromium` を実行し、lockfile が変わっていなくても同じものを入れている。
`workflow_dispatch` だけで起動して作業ブランチで回すため、作業ブランチでキャッシュを作るだけでは新規の作業ブランチの 1 回目は毎回キャッシュが無い。

前提の [shuhei1101/knowledge#657](https://github.com/shuhei1101/knowledge/issues/657) で、規約『Git フックと CI で動かすもの』に、ランナーで回すテストの依存とブラウザのキャッシュと、develop でキャッシュを作るジョブの決まりが入った（close 済み）。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | テストの全件実行の workflow のキャッシュとキャッシュを作るジョブの計画書 |
