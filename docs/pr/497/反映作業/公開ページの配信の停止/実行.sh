#!/bin/sh
# GitHub Pages のサイトを削除し、公開ページの配信を停止する
set -eu
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

# 前提確認: 引数は無しか --dry-run だけ。develop に配信の workflow が残っていない
if [ $# -gt 1 ] || { [ $# -eq 1 ] && [ "$1" != "--dry-run" ]; }; then
  echo "前提確認: failed"
  exit 1
fi
if ! workflow=$(state_of "$WORKFLOW") || ! site=$(state_of "$PAGES"); then
  echo "前提確認: failed"
  exit 1
fi
if [ "$workflow" = "present" ]; then
  echo "前提確認: failed"
  echo "develop に .github/workflows/pages.yml が残っています" >&2
  exit 1
fi
echo "前提確認: ok"

# 計画（--dry-run もここを通る）
if [ "$site" = "absent" ]; then
  echo "サイトの削除: skipped"
  exit 0
fi
echo "削除するサイト: https://shuhei1101.github.io/dev-docs/"
if [ "${1:-}" = "--dry-run" ]; then
  echo "サイトの削除: changed"
  exit 0
fi

# 適用: 削除の応答が失敗でも、サイトが無くなっていれば適用済みとして扱う
if ! response=$(timeout -k 10 60 gh api --method DELETE "$PAGES" 2>&1); then
  if ! site=$(state_of "$PAGES") || [ "$site" = "present" ]; then
    echo "サイトの削除: failed"
    echo "gh api --method DELETE $PAGES: $response" >&2
    exit 1
  fi
fi
echo "サイトの削除: changed"
