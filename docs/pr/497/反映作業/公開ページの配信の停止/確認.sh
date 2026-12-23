#!/bin/sh
# GitHub Pages のサイトが無いことを観測する
set -eu
# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

if ! site=$(state_of "$PAGES"); then
  echo "サイトの状態: failed"
  exit 1
fi
if [ "$site" = "present" ]; then
  echo "サイトの状態: failed"
  echo "$PAGES が 404 を返却しません" >&2
  exit 1
fi
echo "サイトの状態: ok（$PAGES が 404 を返却）"
