#!/bin/sh
# GitHub Pages のサイトを、workflow で配信する設定で作成し直す（先に pages.yml を develop へ戻しておく）
set -eu
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

if ! workflow=$(state_of "$WORKFLOW") || ! site=$(state_of "$PAGES"); then
  echo "前提確認: failed"
  exit 1
fi
if [ "$workflow" = "absent" ]; then
  echo "前提確認: failed"
  echo "develop に .github/workflows/pages.yml がありません" >&2
  exit 1
fi
echo "前提確認: ok"
if [ "$site" = "present" ]; then
  echo "サイトの作成: skipped"
  exit 0
fi
if ! response=$(timeout -k 10 60 gh api --method POST "$PAGES" -f build_type=workflow 2>&1); then
  echo "サイトの作成: failed"
  echo "gh api --method POST $PAGES -f build_type=workflow: $response" >&2
  exit 1
fi
echo "サイトの作成: changed"
