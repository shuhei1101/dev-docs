# ランナーのバックの結合テストで private の project-index を認証つきで取得する

## 概要

ランナーで回す結合テスト（バック）で、private の `shuhei1101/project-index` を取得でき、本物の project-index を相手にするテスト（fixture `real_index`・`write_index`）が setup のエラーにならないようにする。

## 背景

[#441](https://github.com/shuhei1101/dev-docs/issues/441) の不具合。[#439](https://github.com/shuhei1101/dev-docs/issues/439)（作業 PR [#440](https://github.com/shuhei1101/dev-docs/pull/440)）で `PROJECT_INDEX_COMMIT` を上げた実行で見つかった。

- `tests/integration/server/conftest.py` の `project_index_clone()` が、キャッシュの場所にクローンが無いと `https://github.com/shuhei1101/project-index` を認証なしで `git clone` する
- `shuhei1101/project-index` は private で、`.github/workflows/test.yml` はクローンに使用する認証を持たない（`permissions` は `contents: read` のみで、secret も無い）
- ランナーの `backend-integration` で `git clone` が終了コード 128 で失敗し、`real_index`・`write_index` を使用する結合テストが全て setup のエラーになった（[実行 50234291549](https://github.com/shuhei1101/dev-docs/actions/runs/50234291549)。33 passed・75 errors）
- 同じ型の事象として、ai-monitor の [shuhei1101/ai-monitor#3996](https://github.com/shuhei1101/ai-monitor/issues/3996)（ランナーが private の knowledge を clone できない）が open で、取得方式は未決定

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
