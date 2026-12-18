#!/bin/sh
# project-index（127.0.0.1:8786）が dev-docs の README.md の中身をファイルの中身の取得で返却するかを確認する
set -u

PROBE="http://127.0.0.1:8786/sources/dev-docs/files/README.md"
# 1 回の打ち切り（秒）・再取得の間隔（秒）・再取得の上限（回）。配信元の読み込みを待つ
TIMEOUT_SEC=10
INTERVAL_SEC=5
ATTEMPTS=36

i=0
status=""
while [ "$i" -lt "$ATTEMPTS" ]; do
  status=$(curl -s -o /tmp/reflection-pi-probe.out -w '%{http_code}' --max-time "$TIMEOUT_SEC" "$PROBE" 2>/tmp/reflection-pi-probe.err || true)
  if [ "$status" = "200" ] && [ -s /tmp/reflection-pi-probe.out ]; then
    echo "README.md の取得: ok（HTTP $status・$(wc -c < /tmp/reflection-pi-probe.out) バイト）"
    exit 0
  fi
  i=$((i + 1))
  sleep "$INTERVAL_SEC"
done
echo "README.md の取得: failed"
echo "curl $PROBE → HTTP $status"
head -c 300 /tmp/reflection-pi-probe.out 2>/dev/null
cat /tmp/reflection-pi-probe.err 2>/dev/null
exit 1
