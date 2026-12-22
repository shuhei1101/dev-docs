# ランナーの結合テストで、wheel の無い uv のキャッシュを復元しても test_update.py の fixture の uv sync が失敗しないようにする

## 概要

ランナーで回す結合テスト（バック）で、`tests/integration/server/test_update.py` の 5 件が fixture `dev_docs_clone` の `uv sync` の失敗で setup の error にならないようにする。

## 背景

[#423](https://github.com/shuhei1101/dev-docs/issues/423) の不具合。[#417](https://github.com/shuhei1101/dev-docs/issues/417)（作業 PR [#422](https://github.com/shuhei1101/dev-docs/pull/422)）の結合テスト作成で見つかった。

- [#404](https://github.com/shuhei1101/dev-docs/issues/404)（作業 PR [#411](https://github.com/shuhei1101/dev-docs/pull/411)）が、`.github/workflows/test.yml` に `.venv` の `actions/cache`（キー `python-deps-...`）と、astral-sh/setup-uv の `enable-cache: true` を追加した
- `.venv` を復元できたジョブは `uv sync --frozen` を飛ばすため、uv は何もダウンロードせず、setup-uv が wheel の無い uv のキャッシュ（約 427KB）を保存する
- 同じ `uv.lock` のハッシュのキーでそのキャッシュを復元した `backend-integration` では、`dev_docs_clone` が `UV_OFFLINE=1` で `uv sync` し、キャッシュに wheel が無いため失敗する（[実行 48744457350](https://github.com/shuhei1101/dev-docs/actions/runs/48744457350)。128 passed・5 errors）

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーの計画書 |
