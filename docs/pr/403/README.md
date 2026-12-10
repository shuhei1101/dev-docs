# 既存の明示の Any を規約の型に修正し、ベースラインと per-file-ignores から除外する

## 概要

dev-docs の Python のコードに残る既存の明示の `Any` を knowledge の規約『型ヒント』に沿った型に修正し、修正した違反を basedpyright のベースラインと ruff の `per-file-ignores` から除外する。

## 背景

[Issue #397](https://github.com/shuhei1101/dev-docs/issues/397) の要望。
[#394](https://github.com/shuhei1101/dev-docs/pull/394) で新規の `Any` を lint で止める設定を入れ、既存の違反は `.basedpyright/baseline.json` と `pyproject.toml` の `per-file-ignores` の `ANN` に記録し、lint の層のコマンドが既存の違反では失敗しないようにしている。
`per-file-ignores` の 54 ファイルのうち 7 ファイルは、既定値をモデルへ集める修正と合わせて [#398](https://github.com/shuhei1101/dev-docs/issues/398) で修正する。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | 開発ドキュメントサーバーのコード・テスト・検査の設定の計画書 |
| [管理用プラグイン](./管理用プラグイン.mark.md) | 管理用プラグインのフックとそのテストの計画書 |
