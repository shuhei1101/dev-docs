# デザイン方針

dev-docs の画面全体に通すデザインの方向性。

## 採用スタイル

<!-- table: {"kind": "data"} -->

| 項目 | 内容 | 補足 |
| --- | --- | --- |
| スタイル | 開発者ツール | - |
| 分類 | 業務系 | - |
| 明暗 | 両方 | 既定はシステムの設定に従い、利用者が固定できる |
| 見本（画面全体） | [docs/mock/styles/developer-tool/](./mock/styles/developer-tool/) | - |
| 見本（部品） | - | Storybook は部品設計で作る |
| 値の配置先 | `frontend/src/shared/styles/theme.ts` | Mantine のテーマ。Mantine の既定から変える値だけを持つ。モックは `docs/mock/assets/style.css` |
| 選んだ理由 | 技術 / プログラミングのサイトで、自分の端末で設計書を配信して読み書きする開発者が主。GitHub など手元の開発ツールと並べて違和感なく参照できる | - |

<!-- /table -->

## 雰囲気のことば

実用・簡潔・落ち着き

## モチーフ・装飾

| モチーフ・装飾 | 使用する場所 | 補足 |
| --- | --- | --- |
| なし | - | 本文（mdmark が描く範囲）の見出しの装飾は mdmark の値のまま |

## 色の役割

<!-- table: {"kind": "data"} -->

| 役割 | 使用する場所 | トークン | 補足 |
| --- | --- | --- | --- |
| 主 | 地・本文の外の文字 | `--mantine-color-body` / `--mantine-color-text` | 無彩色。本文（mdmark が描く範囲）の文字の色は mdmark の値 |
| 面 | ホバー・選択中の行・本文の外のコード・補足の文字 | `--mantine-color-default` / `--mantine-color-default-hover` / `--mantine-color-dimmed` | `--mantine-color-dimmed` は、背景と 4.5:1 の差を持つよう、ライトは `--mantine-color-gray-7`、ダークは `--mantine-color-dark-1` にする |
| 線 | 区切り・入力欄の枠 | `--mantine-color-default-border` | - |
| 差し色 | 主ボタン・リンク・フォーカス・選択中 | `--mantine-primary-color-filled` / `--mantine-color-anchor` / `--mantine-primary-color-light` | 青 1 色。テーマの `primaryColor` は `blue`、`primaryShade` は 8。アラートの中のリンクは `--mantine-color-alert-anchor` にし、ライトは淡い背景と 4.5:1 の差を持つ `--mantine-color-blue-9` にする |
| 状態色 | 削除・エラー | `--mantine-color-error` / `--mantine-color-red-*` | `--mantine-color-error` は、文字に使用しても背景と 4.5:1 の差を持つよう、ライトは `--mantine-color-red-9`、ダークは `--mantine-color-red-4` にする |
| 差分 | 差分の追加・変更・削除 | `--mantine-color-green-*` / `--mantine-color-yellow-*` / `--mantine-color-red-*` | - |
| 強調 | 検索の一致 | `--mantine-color-yellow-*` | - |

<!-- /table -->

## 文字の役割

| 役割 | 書体の方向 | 補足 |
| --- | --- | --- |
| 見出し（本文の外） | 端末のサンセリフ | 太さ 600（テーマの `headings.fontWeight`） |
| 文書のタイトル | mdmark の見出し 1 と同じ | 大きさ・太さは mdmark の値（`--mdmark-font-size` の 1.9 倍・`--mdmark-heading-weight`）。下に区切り線 |
| 本文（mdmark が描く範囲） | mdmark の書体 | 書体・配色は `--mdmark-*` の変数に Mantine の値を指定し、それ以外は単独の mdmark と同じ見た目にする |
| 操作・本文の外の文章と表 | 端末のサンセリフ | `--mantine-font-family` / `--mantine-font-size-xs` / `--mantine-font-size-sm` |
| 入力欄 | 端末のサンセリフ | `--mantine-font-size-md`。スマホで入力時に拡大されない 16px |
| 補足（パンくず・文書の情報） | 端末のサンセリフ | `--mantine-font-size-xs` |
| 本文の外のコード・パス・ID | 等幅 | `--mantine-font-family-monospace` / `--mantine-font-size-xs` |

## 形状と奥行き

| 要素 | 区切り方 | 補足 |
| --- | --- | --- |
| ボタン・入力欄 | 小さめの角丸と線 | テーマの `defaultRadius` は `sm`（`--mantine-radius-sm`）。影なし |
| 本文の外の表・カード | 線で区切る | 影なし |
| 本文（mdmark が描く範囲）の見出し・表 | mdmark の値 | 単独の mdmark と同じ |
| メニュー・ダイアログ | 影で浮かせる | `--mantine-shadow-md` |
| バッジ | ピル形の角丸と線 | - |

## 動き

| 場所 | 動き | 補足 |
| --- | --- | --- |
| ボタン・メニューの項目のホバー | 背景色だけを変える | - |
| メニュー・ダイアログの開閉 | 動きを付けずに出す | テーマの部品の既定で `transitionProps` の `duration` を 0 にする |

## 使用しないもの

| 使用しないもの | 理由 | 補足 |
| --- | --- | --- |
| グラデーション・光る影 | 開発ツールと並べて参照する落ち着きとぶつかる | - |
| 2 色目の差し色 | 色は差し色の青と状態色・差分の色だけに使用する | - |
| Web フォント | 端末の書体で、読み込みを待たずに出す | - |
