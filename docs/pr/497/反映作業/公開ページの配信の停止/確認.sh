#!/bin/sh
# GitHub Pages のサイトが無いことを観測する
set -eu

. "$(dirname "$0")/common.sh"

read_with_retry "Pages の設定" observe
if [ "$STATE" != "無し" ]; then
  echo "Pages の設定（$STATE）: failed"
  exit 1
fi
echo "Pages の設定（$STATE）: ok"
