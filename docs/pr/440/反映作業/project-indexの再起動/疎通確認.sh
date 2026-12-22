#!/bin/sh
# 端末の project-index（127.0.0.1:8786）の再起動の前に、読み取りだけでつながるかを確認する
set -u

CLONE=/home/shuhei2441/repo/project-index/.claude/worktrees/develop
PORT=8786
REQUIRED_COMMIT=831fb947fa3c
rc=0

# develop の worktree がファイルの中身の取得（project-index#385）を含むか
if git -C "$CLONE" merge-base --is-ancestor "$REQUIRED_COMMIT" HEAD 2>/tmp/reflection-pi-git.err; then
  echo "develop の worktree: ok"
else
  echo "develop の worktree: failed"
  echo "git -C $CLONE merge-base --is-ancestor $REQUIRED_COMMIT HEAD"
  cat /tmp/reflection-pi-git.err
  rc=1
fi

# 起動に使用する Python があるか
if [ -x "$CLONE/.venv/bin/python" ]; then
  echo "起動の Python: ok"
else
  echo "起動の Python: failed"
  echo "$CLONE/.venv/bin/python がありません"
  rc=1
fi

# 待ち受けている project-index が読み取りの要求に応えるか
status=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:$PORT/sources" 2>/tmp/reflection-pi-curl.err || true)
if [ "$status" = "200" ]; then
  echo "project-index の配信元の一覧: ok"
else
  echo "project-index の配信元の一覧: failed"
  echo "curl http://127.0.0.1:$PORT/sources → $status"
  cat /tmp/reflection-pi-curl.err
  rc=1
fi
exit $rc
