#!/bin/sh
# develop の先頭の commit で test.yml のジョブ cache を動かした実行を待ち、develop のキャッシュが作られた状態にする。
# ジョブ cache は workflow_dispatch で起動できず、マージの squash commit が test.yml を変えるため、develop への push で起動した実行を待つ
set -eu

REPO=shuhei1101/dev-docs
PREFIXES="python-deps- mdmark-npx- npm-deps- chromium-"
# 実行が API に現れるまで待つ上限（10 秒ごとに 30 回 = 5 分。push から実行の作成までの遅れを吸収する）
WAIT_TRIES=30
WAIT_INTERVAL=10

# 前提確認
if [ $# -gt 1 ] || { [ $# -eq 1 ] && [ "$1" != "--dry-run" ]; }; then
  echo "前提確認: failed"
  echo "受け付ける引数は --dry-run だけです: $*"
  exit 1
fi
if ! sha=$(git ls-remote "https://github.com/$REPO" refs/heads/develop | cut -f1) || [ -z "$sha" ]; then
  echo "前提確認: failed"
  echo "git ls-remote https://github.com/$REPO refs/heads/develop"
  exit 1
fi
echo "前提確認: ok（develop の先頭: $sha）"

# 計画（--dry-run もここを通る）
missing=""
for p in $PREFIXES; do
  n=$(gh cache list --repo "$REPO" --ref refs/heads/develop --key "$p" --limit 1 --json key --jq 'length')
  if [ "$n" = "0" ]; then
    missing="$missing $p"
  fi
done
if [ -z "$missing" ]; then
  echo "develop のキャッシュの作成: skipped（キーの接頭辞 $PREFIXES のキャッシュが develop にある）"
  exit 0
fi
echo "develop に無いキャッシュのキーの接頭辞:$missing"
if [ "${1:-}" = "--dry-run" ]; then
  echo "develop のキャッシュの作成: changed（develop の先頭 $sha の push・schedule の実行のジョブ cache の成功を待つ）"
  exit 0
fi

# 適用（develop の先頭の commit の push・schedule の実行を探して終わるまで待つ）
i=0
run_id=""
while [ $i -lt $WAIT_TRIES ]; do
  run_id=$(gh run list --repo "$REPO" --workflow test.yml --branch develop --commit "$sha" --json databaseId,event \
    --jq '[.[] | select(.event == "push" or .event == "schedule")][0].databaseId // empty')
  if [ -n "$run_id" ]; then
    break
  fi
  i=$((i + 1))
  sleep "$WAIT_INTERVAL"
done
if [ -z "$run_id" ]; then
  echo "実行の検索: failed"
  echo "gh run list --repo $REPO --workflow test.yml --branch develop --commit $sha"
  echo "develop の先頭 $sha の push・schedule の実行が $((WAIT_TRIES * WAIT_INTERVAL)) 秒で見つかりません"
  exit 1
fi
echo "実行の検索: ok（$run_id）"
if ! gh run watch "$run_id" --repo "$REPO" --exit-status > /dev/null; then
  echo "ジョブ cache の実行: failed"
  echo "gh run watch $run_id --repo $REPO --exit-status"
  gh run view "$run_id" --repo "$REPO" --log-failed | tail -50
  exit 1
fi
echo "develop のキャッシュの作成: changed（実行 $run_id）"
