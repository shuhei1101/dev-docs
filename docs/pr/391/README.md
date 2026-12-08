# project-index の応答を project-index の定義から作る型の pydantic で受け、結合テストの表のメニューの読み上げ名を mdmark に合わせる

## 概要

project-index の応答に項目を追加するときや既定値を変えるときに、dev-docs のサーバーと画面で手で合わせる場所を無くす。
あわせて、文書の画面の結合テスト `columns_menu_hidden_columns` を mdmark の今の表のメニューの読み上げ名で pass させる。

## 背景

[Issue #390](https://github.com/shuhei1101/dev-docs/issues/390) は [#385](https://github.com/shuhei1101/dev-docs/issues/385) と [#389](https://github.com/shuhei1101/dev-docs/issues/389) の束。

- #385: `src/dev_docs/integrations/project_index/client.py` が project-index の応答を `Mapping[str, Any]` で受けて `.get("…") or <既定>` で取り出し、応答の型を設計書 MOD-155-214・API-155-1 にも別に記載している。`diff.ignore_keys`・端末の設定の行の `outside_read` の既定値を、project-index と dev-docs のサーバー・画面が別々に持つ。[#381](https://github.com/shuhei1101/dev-docs/issues/381) の点検から起票された。前提の [shuhei1101/project-index#324](https://github.com/shuhei1101/project-index/issues/324) は close 済み
- #389: mdmark の develop の [f757c55a](https://github.com/shuhei1101/mdmark/commit/f757c55a)（mdmark#902）で表のメニューのボタンの読み上げ名が `表のメニュー（{件数} 列を非表示）` から `表のメニュー・{件数} 列を非表示` に変わり、テストの照合と設計書 SCR-155-1・LIB-155-9 が更新前の名前のまま残っている。[PR #388](https://github.com/shuhei1101/dev-docs/pull/388) の結合テスト（TL-3）で気づいた

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [開発ドキュメントサーバー](./開発ドキュメントサーバー.mark.md) | project-index の呼び出し・端末の設定・設定の移し替えの計画書 |
| [画面](./画面.mark.md) | 設定画面の既定値の参照と、文書の画面の表のメニューの読み上げ名の計画書 |
