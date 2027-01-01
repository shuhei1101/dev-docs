#!/bin/sh
# develop に、変更後の test.yml が保存する uv と Python のキャッシュがあるかを観測する
set -eu

REPO=shuhei1101/dev-docs
status=0
for p in setup-uv-2- uv-python-; do
  if ! key=$(gh cache list --repo "$REPO" --ref refs/heads/develop --key "$p" --limit 1 --json key --jq '.[0].key // empty' 2>&1); then
    echo "キャッシュ $p: failed（$key）"
    status=1
  elif [ -n "$key" ]; then
    echo "キャッシュ $p: ok（$key）"
  else
    echo "キャッシュ $p: failed（0 件）"
    status=1
  fi
done
exit "$status"
