#!/bin/sh
# GitHub の Actions の実行・キャッシュ・develop の test.yml の履歴を参照できるかを確認する
set -eu

REPO=shuhei1101/dev-docs
status=0

if out=$(gh run list --repo "$REPO" --workflow test.yml --branch develop --limit 1 --json databaseId --jq '.[0].databaseId' 2>&1); then
  echo "Actions の実行の一覧: ok（$out）"
else
  echo "Actions の実行の一覧: failed（$out）"
  status=1
fi

if out=$(gh cache list --repo "$REPO" --ref refs/heads/develop --limit 1 --json key --jq 'length' 2>&1); then
  echo "キャッシュの一覧: ok（$out 件を参照）"
else
  echo "キャッシュの一覧: failed（$out）"
  status=1
fi

if out=$(gh api "repos/$REPO/commits?sha=develop&path=.github/workflows/test.yml&per_page=1" --jq '.[0].sha' 2>&1); then
  echo "test.yml の履歴: ok（$out）"
else
  echo "test.yml の履歴: failed（$out）"
  status=1
fi

exit "$status"
