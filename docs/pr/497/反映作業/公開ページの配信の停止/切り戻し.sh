#!/bin/sh
# GitHub Pages のサイトを、workflow で配信する設定で再作成する（先に pages.yml を develop へ戻しておく）
set -eu

. "$(dirname "$0")/common.sh"

read_with_retry "Pages のサイトの再作成" observe
if [ "$STATE" = "workflow" ]; then
  echo "Pages のサイトの再作成: skipped"
  exit 0
fi
if [ "$STATE" != "無し" ]; then
  echo "Pages のサイトの再作成: failed"
  echo "実行の後に別の配信の方法（$STATE）が設定されているため、再作成しません"
  exit 1
fi
read_with_retry "配信の workflow" read_workflow
if [ "$WORKFLOW" = "無し" ]; then
  echo "配信の workflow: failed"
  echo "develop に .github/workflows/pages.yml がありません。削除した変更を、先に develop で取り消してください"
  exit 1
fi
echo "配信の workflow: ok"
write_with_retry "Pages のサイトの再作成" "workflow" -X POST "repos/$REPO/pages" -f build_type=workflow
echo "Pages のサイトの再作成: changed"
