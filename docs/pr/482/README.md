# トップバーのボタンのツールチップが出ている間も、1 回の Esc で横のパネルを閉じる

## 概要

利用者が、トップバーのボタンのツールチップが出ている間も、1 回の `Esc` で横のパネル（コメント・レビュー中・Markdown の項目）を閉じられるようになる。

## 背景

[Issue #481](https://github.com/shuhei1101/dev-docs/issues/481) の要望。
[PR #479](https://github.com/shuhei1101/dev-docs/pull/479) の結合テスト `panel_close_by_escape` の失敗を調べて見つかった。
ツールチップが表示中の `Esc` の伝播を止めるため、`window` で `Esc` を受けるパネルに届かず、[文書の画面の設計](https://docs.shuhdev.com/dev-docs/docs/screen/SCR-155-1.yaml?rev=bug%2Fside-panel%2Fclose-by-single-escape) が定める「クリックか Esc でパネルを閉じる」と一致しない。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [画面](./画面.mark.md) | 画面の計画書 |
