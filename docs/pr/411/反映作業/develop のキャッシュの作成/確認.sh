#!/bin/sh
# develop に test.yml のキャッシュ（キーの接頭辞ごと）があるかを観測する
set -eu

REPO=shuhei1101/dev-docs
rc=0
for p in python-deps- mdmark-npx- npm-deps- chromium-; do
  key=$(gh cache list --repo "$REPO" --ref refs/heads/develop --key "$p" --limit 1 --json key --jq '.[0].key // empty')
  if [ -n "$key" ]; then
    echo "キャッシュ $p: ok（$key）"
  else
    echo "キャッシュ $p: failed"
    echo "gh cache list --repo $REPO --ref refs/heads/develop --key $p"
    rc=1
  fi
done
exit $rc
