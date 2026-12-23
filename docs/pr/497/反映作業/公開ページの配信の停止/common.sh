# shellcheck shell=sh disable=SC2034
# 公開ページの配信の停止で共有する値と処理（各スクリプトが読み込む）
PAGES=repos/shuhei1101/dev-docs/pages
WORKFLOW="repos/shuhei1101/dev-docs/contents/.github/workflows/pages.yml?ref=develop"

# API のパスの状態を present / absent で出力する。404 以外の失敗は 3 回まで試し、終了コード 1 で返却する
state_of() {
  attempt=1
  while :; do
    if response=$(timeout -k 10 60 gh api "$1" 2>&1); then
      echo present
      return 0
    fi
    case "$response" in
      *"HTTP 404"*)
        echo absent
        return 0
        ;;
    esac
    if [ "$attempt" -ge 3 ]; then
      echo "gh api $1: $response" >&2
      return 1
    fi
    sleep "$attempt"
    attempt=$((attempt + 1))
  done
}
