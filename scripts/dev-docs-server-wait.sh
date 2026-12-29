#!/bin/sh
# dev-docs のサーバーの再起動の反映作業が、再起動の後の新しいサーバーを待つ共通のスクリプト。
#
#   sh scripts/dev-docs-server-wait.sh listening {UNIX 時刻} [{上限の秒数}]
#     127.0.0.1:8781 で、{UNIX 時刻} 以後に起動したサーバーが待ち受けるまで待つ
#     上限は、環境変数 DEV_DOCS_LISTENING_TIMEOUT_SEC、2 つ目の引数、既定値の順に決める（10〜3600 秒）
#   sh scripts/dev-docs-server-wait.sh started
#     127.0.0.1:8781 で待ち受けるサーバーが最後に起動した時刻（UNIX 時刻）を出す
#
# 上限の既定値は、サーバーの停止の待ちの既定値 150 秒に、起動の時間 30 秒と余裕 60 秒を加えた値。
# 端末の設定で停止の待ちを変更した場合は、管理の MCP の status の timeouts.shutdown_wait_sec に 90 を加えて 2 つ目の引数に指定する。
set -u

PORT=8781
# 端末の設定の log_dir の既定（XDG_STATE_HOME は絶対パスでなければ未設定として扱う）
XDG_STATE_HOME=${XDG_STATE_HOME:-}
case "$XDG_STATE_HOME" in /*) ;; *) XDG_STATE_HOME= ;; esac
LOG_DIR="${DEV_DOCS_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/dev-docs}/logs"
LISTENING_LIMIT_DEFAULT=240
LISTENING_LIMIT_MIN=10
LISTENING_LIMIT_MAX=3600

# 127.0.0.1:8781 で待ち受けるサーバーが最後に起動した時刻（UNIX 時刻）。待ち受けていなければ空。
# 再起動は os.execv で同じプロセスを置き換え、PID も ps の起動時刻も変わらないため、
# ログの uvicorn が待ち受けを始めた行の最後の時刻を使用する。
# 同じログに記録する複数のプロセスが回転させ、ファイル名の順と時刻の順が一致しないため、行の先頭の時刻で並べ替える
server_started() {
  [ -n "$(ss -ltnH "sport = :$PORT" 2>/dev/null)" ] || return 0
  line=$(for file in "$LOG_DIR/dev-docs.log.3" "$LOG_DIR/dev-docs.log.2" "$LOG_DIR/dev-docs.log.1" "$LOG_DIR/dev-docs.log"; do
    [ -f "$file" ] && grep -a "Uvicorn running on http://127.0.0.1:$PORT " "$file"
  done | sort | tail -n 1)
  [ -n "$line" ] || return 0
  date -d "$(printf '%s' "$line" | cut -c 1-19)" +%s
}

print_started() {
  started=$(server_started)
  if [ -z "$started" ]; then
    echo "サーバーの起動時刻: failed（127.0.0.1:$PORT で待ち受けていないか、$LOG_DIR に待ち受けを始めた行が無い）" >&2
    return 1
  fi
  echo "$started"
}

# 上限の値（$1）が範囲の数値なら、小数を切り上げて出す。範囲の外なら、値の名前（$2）と範囲を出して失敗する
checked_limit() {
  awk -v v="$1" -v min="$LISTENING_LIMIT_MIN" -v max="$LISTENING_LIMIT_MAX" 'BEGIN {
    if (v !~ /^[0-9]+(\.[0-9]+)?$/ || v + 0 < min || v + 0 > max) exit 1
    n = int(v)
    print (n < v + 0 ? n + 1 : n)
  }' || {
    echo "待ち受けを待つ上限: failed（$2 は、${LISTENING_LIMIT_MIN}〜${LISTENING_LIMIT_MAX} の秒数で指定する: $1）" >&2
    return 1
  }
}

wait_listening() {
  since=$1
  # 環境変数（空の文字列は未設定）、2 つ目の引数、既定値の順に決める
  if [ -n "${DEV_DOCS_LISTENING_TIMEOUT_SEC:-}" ]; then
    limit=$(checked_limit "$DEV_DOCS_LISTENING_TIMEOUT_SEC" "環境変数 DEV_DOCS_LISTENING_TIMEOUT_SEC") || return 1
  elif [ $# -ge 2 ]; then
    limit=$(checked_limit "$2" "2 つ目の引数") || return 1
  else
    limit=$LISTENING_LIMIT_DEFAULT
  fi
  start=$(date +%s)
  while :; do
    started=$(server_started)
    if [ -n "$started" ] && [ "$started" -ge "$since" ]; then
      echo "新しいサーバーの待ち受け: ok（$(($(date +%s) - start)) 秒）"
      return 0
    fi
    if [ $(($(date +%s) - start)) -ge "$limit" ]; then
      echo "新しいサーバーの待ち受け: failed（待つ上限の $limit 秒を超えても、$since 以後に起動したサーバーが待ち受けない。上限は、環境変数 DEV_DOCS_LISTENING_TIMEOUT_SEC で変更できる）"
      return 1
    fi
    sleep 1
  done
}

case "${1:-}" in
  listening)
    if [ $# -lt 2 ] || [ $# -gt 3 ]; then
      echo "引数: failed（listening には UNIX 時刻と、省略可能な上限の秒数を指定する）"
      exit 1
    fi
    shift
    wait_listening "$@"
    ;;
  started)
    if [ $# -ne 1 ]; then
      echo "引数: failed（started は引数を取らない）"
      exit 1
    fi
    print_started
    ;;
  *)
    echo "引数: failed（listening・started のどちらかを指定する）"
    exit 1
    ;;
esac
