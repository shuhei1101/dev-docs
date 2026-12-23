#!/bin/sh
# GitHub の API に、読み取りだけでつながるかと、設定を変更できる権限を持つかを確認する
set -eu

if ! permission=$(timeout -k 10 60 gh api repos/shuhei1101/dev-docs --jq .permissions.admin 2>&1); then
  echo "GitHub の API: failed"
  echo "$permission" >&2
  exit 1
fi
echo "GitHub の API: ok"
if [ "$permission" != "true" ]; then
  echo "リポジトリの管理者の権限: failed"
  exit 1
fi
echo "リポジトリの管理者の権限: ok"
