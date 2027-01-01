#!/bin/sh
# develop の test.yml を最後に変更した commit の push で起動した実行を待ち、develop のキャッシュが作成された状態にする。
# ジョブ cache は workflow_dispatch で起動できないため、push で起動した実行の完了を待つ
set -eu

REPO=shuhei1101/dev-docs
WORKFLOW=.github/workflows/test.yml
PREFIXES="setup-uv-2- uv-python-"
# 実行が API で参照できるまで待つ上限（10 秒ごとに 6 回 = 60 秒）
FIND_TRIES=6
FIND_INTERVAL=10
# 実行の完了を待つ上限の秒数。キャッシュが無い場合の実測（約 120 秒）の 4 倍。検索の上限との合計を、コマンドの待ちの上限（600 秒）に収める
WATCH_LIMIT=480

# 前提確認
if [ $# -gt 1 ] || { [ $# -eq 1 ] && [ "$1" != "--dry-run" ]; }; then
  echo "前提確認: failed（受け付ける引数は --dry-run のみ: $*）"
  exit 1
fi
if ! sha=$(gh api "repos/$REPO/commits?sha=develop&path=$WORKFLOW&per_page=1" --jq '.[0].sha' 2>&1); then
  echo "前提確認: failed（$sha）"
  exit 1
fi
if ! text=$(gh api -H 'Accept: application/vnd.github.raw' "repos/$REPO/contents/$WORKFLOW?ref=develop" 2>&1); then
  echo "前提確認: failed（$text）"
  exit 1
fi
if printf '%s\n' "$text" | grep -q 'key: uv-python-'; then
  echo "前提確認: ok（test.yml の最後の変更: $sha）"
elif [ "${1:-}" = "--dry-run" ]; then
  echo "前提確認: missing（develop の test.yml が変更前。最後の変更: $sha）"
else
  echo "前提確認: failed（develop の test.yml が変更前。最後の変更: $sha）"
  exit 1
fi

# 計画（--dry-run もここを通る）
lacking=""
for p in $PREFIXES; do
  if ! n=$(gh cache list --repo "$REPO" --ref refs/heads/develop --key "$p" --limit 1 --json key --jq 'length' 2>&1); then
    echo "キャッシュの一覧: failed（$n）"
    exit 1
  fi
  if [ "$n" = 0 ]; then
    lacking="$lacking $p"
  fi
done
if [ -z "$lacking" ]; then
  echo "develop のキャッシュの作成: skipped（$PREFIXES のキャッシュがある）"
  exit 0
fi
echo "develop に無いキャッシュのキーの接頭辞:$lacking"
if [ "${1:-}" = "--dry-run" ]; then
  echo "develop のキャッシュの作成: changed（push で起動した実行の成功を待つ）"
  exit 0
fi

# 適用
i=0
run_id=""
while [ "$i" -lt "$FIND_TRIES" ]; do
  if ! run_id=$(gh run list --repo "$REPO" --workflow test.yml --branch develop --commit "$sha" --event push --limit 1 \
    --json databaseId --jq '.[0].databaseId // empty' 2>&1); then
    echo "実行の検索: failed（$run_id）"
    exit 1
  fi
  if [ -n "$run_id" ]; then
    break
  fi
  i=$((i + 1))
  sleep "$FIND_INTERVAL"
done
if [ -z "$run_id" ]; then
  echo "実行の検索: failed（$sha の push の実行が $((FIND_TRIES * FIND_INTERVAL)) 秒で見つからない）"
  exit 1
fi
echo "実行の検索: ok（$run_id）"

timeout "$WATCH_LIMIT" gh run watch "$run_id" --repo "$REPO" --interval 30 --exit-status > /dev/null 2>&1 || true
if ! result=$(gh run view "$run_id" --repo "$REPO" --json status,conclusion --jq '.status + "/" + .conclusion' 2>&1); then
  echo "ジョブ cache の実行: failed（$result）"
  exit 1
fi
if [ "$result" != completed/success ]; then
  echo "ジョブ cache の実行: failed（実行 $run_id の状態: $result。待ちの上限: $WATCH_LIMIT 秒）"
  gh run view "$run_id" --repo "$REPO" --log-failed 2>&1 | tail -50
  exit 1
fi
echo "develop のキャッシュの作成: changed（実行 $run_id）"
