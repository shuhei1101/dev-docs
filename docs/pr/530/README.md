# コメントのパネルの未保存の内容を保護し、アラートのコントラストと React の規約 3 件に対応して、mdmark の読み込みを待つ上限を実測から決める

## 概要

利用者が、コメントのパネルで修正中の内容を、確認なしに失わないようになる。
あわせて、アラートの中の文字を読みやすくし、ダイアログと入力欄を React の規約に合わせ、mdmark の読み込みを待つ上限を実測から決める。

## 背景

[Issue #529](https://github.com/shuhei1101/dev-docs/issues/529) の要望。
次の 4 件の Issue を 1 つの作業 PR で対応する。

| Issue | 背景 |
| --- | --- |
| [#527](https://github.com/shuhei1101/dev-docs/issues/527) | [PR #524](https://github.com/shuhei1101/dev-docs/pull/524) の画面の確認で、パネルの修正欄の内容が確認なしで失われることが判明した |
| [#528](https://github.com/shuhei1101/dev-docs/issues/528) | [PR #510](https://github.com/shuhei1101/dev-docs/pull/510) の実装のレビューで、アラートの中のリンクのコントラスト不足が見つかった |
| [#526](https://github.com/shuhei1101/dev-docs/issues/526) | PR #510 のモジュール構成設計のレビューで、knowledge の React の規約 3 件からの逸脱が見つかった |
| [#525](https://github.com/shuhei1101/dev-docs/issues/525) | PR #524 で追加した上限 15 秒は、実測が無いため公開仕様の値から導いた。計測の作業が残っている |

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [画面](./画面.mark.md) | 画面の計画書 |
