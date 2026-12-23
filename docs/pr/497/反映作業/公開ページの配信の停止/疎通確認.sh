#!/bin/sh
# GitHub の API に、読み取りだけでつながるかと、設定を変更できる権限を持つかを確認する
set -eu

. "$(dirname "$0")/common.sh"

read_with_retry "Pages の設定" observe
echo "Pages の設定（$STATE）: ok"
check_admin
