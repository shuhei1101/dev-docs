#!/bin/sh
# 端末の project-index（127.0.0.1:8786）を、develop の worktree のコードで再起動する
set -u

CLONE=/home/shuhei2441/repo/project-index/.claude/worktrees/develop
PORT=8786
PROBE="http://127.0.0.1:$PORT/sources/dev-docs/files/README.md"
# 停止を待つ上限（秒）と確認の間隔（秒）
STOP_WAIT_SEC=30
STOP_INTERVAL_SEC=1

# 前提確認
if [ $# -gt 1 ] || { [ $# -eq 1 ] && [ "$1" != "--dry-run" ]; }; then
  echo "前提確認: failed"
  echo "受け付ける引数は無しか --dry-run のみです: $*"
  exit 1
fi
pid=$(ss -ltnpH "sport = :$PORT" 2>/dev/null | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -n 1)
if [ -z "$pid" ]; then
  echo "前提確認: failed"
  echo "ss -ltnpH 'sport = :$PORT' に待ち受けるプロセスがありません"
  exit 1
fi
cmdline=$(tr '\0' ' ' < "/proc/$pid/cmdline")
cwd=$(readlink "/proc/$pid/cwd")
if [ "$cmdline" != "$CLONE/.venv/bin/python -m project_index serve " ] || [ "$cwd" != "$CLONE" ]; then
  echo "前提確認: failed"
  echo "ポート $PORT のプロセス $pid は develop の worktree の project-index serve ではありません: $cmdline（$cwd）"
  exit 1
fi
echo "前提確認: ok"

# 計画（--dry-run もここを通る）: 稼働中のプロセスがファイルの中身の取得を持つか
body=$(curl -s --max-time 10 "$PROBE" 2>&1 || true)
if ! printf '%s' "$body" | grep -q 'urn:project-index:error:HttpError'; then
  echo "project-index の再起動: skipped"
  exit 0
fi
echo "停止するプロセス: $pid（$cmdline）"
if [ "${1:-}" = "--dry-run" ]; then
  echo "project-index の再起動: changed"
  exit 0
fi

# 適用（停止 → 停止の確認 → 起動）
kill "$pid"
waited=0
while kill -0 "$pid" 2>/dev/null; do
  if [ "$waited" -ge "$STOP_WAIT_SEC" ]; then
    echo "停止: failed"
    echo "kill $pid の後 $STOP_WAIT_SEC 秒で終わりませんでした"
    exit 1
  fi
  sleep "$STOP_INTERVAL_SEC"
  waited=$((waited + STOP_INTERVAL_SEC))
done
echo "停止: ok"
cd "$CLONE" || { echo "起動: failed"; exit 1; }
setsid "$CLONE/.venv/bin/python" -m project_index serve < /dev/null > /dev/null 2>&1 &
echo "project-index の再起動: changed"
