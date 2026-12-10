#!/bin/sh
# develop のキャッシュの作成の疎通確認。GitHub の Actions の実行とキャッシュの一覧を読み取れるかを確認する
set -eu

REPO=shuhei1101/dev-docs

if ! out=$(gh run list --repo "$REPO" --workflow test.yml --branch develop --limit 1 --json databaseId 2>&1); then
  echo "Actions の実行の一覧: failed"
  echo "gh run list --repo $REPO --workflow test.yml --branch develop --limit 1"
  echo "$out"
  exit 1
fi
echo "Actions の実行の一覧: ok"

if ! out=$(gh cache list --repo "$REPO" --ref refs/heads/develop --limit 1 2>&1); then
  echo "キャッシュの一覧: failed"
  echo "gh cache list --repo $REPO --ref refs/heads/develop --limit 1"
  echo "$out"
  exit 1
fi
echo "キャッシュの一覧: ok"
