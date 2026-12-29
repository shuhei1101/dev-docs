"""反映作業「unit の停止の上限の更新」のスクリプトが共通に使用する、unit と管理の MCP の読み取り。"""

from __future__ import annotations

import http.client
import json
import random
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

UNIT = "dev-docs.service"
UNIT_FILE = Path.home() / ".config" / "systemd" / "user" / UNIT
STATUS_URL = "http://127.0.0.1:8781/_admin/mcp/"
# 変更後のコードのサーバーが返却する停止の待ちの上限（秒。書き込みの待ち 90 秒 + 60 秒）
NEW_WAIT_SEC = 150.0
# unit の `TimeoutStopSec` の、変更前と変更後の秒数（停止の待ちの上限 + 余裕 60 秒）
OLD_STOP_SEC = 180
NEW_STOP_SEC = 210
# 管理の MCP の応答と systemctl の終了を待つ上限（秒）
WAIT_SEC = 60
# 管理の MCP への問い合わせの再試行の間隔（秒。指数バックオフ）。サーバーの再起動で接続を受け付けない時間は、
# 2026-12-25〜29 のログの実測で最長 64 秒。ジッターで最も短い場合も合計 94 秒待ち、64 秒を超える。
# 最も長い場合の 60 秒 × 7 回 + 126 秒 = 546 秒は、スクリプトの待ちの上限の 600 秒に収まる
RETRY_INTERVALS_SEC = (2, 4, 8, 16, 32, 64)
# 間隔に掛けるジッターの下限（上限は 1）
JITTER_MIN = 0.75
HTTP_SERVER_ERROR = 500
TIMEOUT_LINE = re.compile(r"^TimeoutStopSec=(\d+)$", re.MULTILINE)


def fail(step: str, detail: object) -> int:
    """失敗の行と理由を出し、終了コード 1 を返却する。"""
    print(f"{step}: failed")
    print(detail)
    return 1


def is_temporary(error: Exception) -> bool:
    """再試行する通信エラー（接続の失敗・タイムアウト・HTTP 5xx）かを返却する。"""
    if isinstance(error, urllib.error.HTTPError):
        return error.code >= HTTP_SERVER_ERROR
    return isinstance(error, (OSError, http.client.HTTPException))


def fetch_json(request: urllib.request.Request) -> dict:
    """応答の JSON を返却する。一時的な通信エラーのみ、間隔を空けて再試行する。"""
    for interval in (*RETRY_INTERVALS_SEC, None):
        try:
            with urllib.request.urlopen(request, timeout=WAIT_SEC) as response:
                return json.load(response)
        except (OSError, http.client.HTTPException) as error:
            # 再試行で解消しない失敗か、上限まで失敗した: 呼び出し元で failed にする
            if interval is None or not is_temporary(error):
                raise
            wait = interval * random.uniform(JITTER_MIN, 1)
            print(f"{error}。{wait:.1f} 秒後に再試行する", file=sys.stderr)
            time.sleep(wait)
    raise AssertionError


def shutdown_wait_sec() -> float | None:
    """稼働中のサーバーの停止の待ちの上限を返却する（変更前のコードで動いていれば `None`）。"""
    body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": "status", "arguments": {"format": "json"}},
    }
    request = urllib.request.Request(
        STATUS_URL,
        data=json.dumps(body).encode(),
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
    )
    value = (
        fetch_json(request)["result"]["structuredContent"]
        .get("timeouts", {})
        .get("shutdown_wait_sec")
    )
    return None if value is None else float(value)


def wait_problem(wait_sec: float | None) -> str | None:
    """停止の待ちの上限が変更後の値でなければ、その理由を返却する。"""
    if wait_sec == NEW_WAIT_SEC:
        return None
    return (
        f"停止の待ちの上限が {NEW_WAIT_SEC:g} 秒ではありません（{wait_sec}）。"
        "変更後のコードで dev-docs のサーバーを再起動してください"
    )


def systemctl(*args: str) -> str:
    """`systemctl --user` を実行し、標準出力を返却する。"""
    done = subprocess.run(
        ["systemctl", "--user", *args],
        capture_output=True,
        text=True,
        timeout=WAIT_SEC,
        check=True,
    )
    return done.stdout.strip()


def unit_property(name: str) -> str:
    """読み込み済みの unit のプロパティの値を返却する。"""
    return systemctl("show", UNIT, "--property", name, "--value")


def loaded_stop_sec() -> float:
    """systemd が読み込んでいる停止の上限（秒）を返却する。"""
    # `3min` や `1min 30s` の形式の値を、秒に直して読む
    units = {"h": 3600, "min": 60, "s": 1, "ms": 0.001}
    parts = re.findall(r"([\d.]+)(h|min|ms|s)\b", unit_property("TimeoutStopUSec"))
    return sum(float(number) * units[unit] for number, unit in parts)


def verify_problem(path: Path) -> str | None:
    """書き換えた unit のファイルが不正なら、その理由を返却する。"""
    values = TIMEOUT_LINE.findall(path.read_text(encoding="utf-8"))
    if values != [str(NEW_STOP_SEC)]:
        return f"TimeoutStopSec が {NEW_STOP_SEC} の 1 行ではありません: {values}"
    done = subprocess.run(
        ["systemd-analyze", "--user", "verify", str(path)],
        capture_output=True,
        text=True,
        timeout=WAIT_SEC,
        check=False,
    )
    # 値の誤りは無視されて終了コードが 0 になるため、警告の出力も不合格にする
    output = (done.stdout + done.stderr).strip()
    if done.returncode != 0 or output:
        return f"systemd-analyze --user verify {path}（終了コード {done.returncode}）\n{output}"
    return None


READ_ERRORS = (
    OSError,
    http.client.HTTPException,
    KeyError,
    TypeError,
    ValueError,
    AttributeError,
    subprocess.SubprocessError,
)

if __name__ == "__main__":
    sys.exit("このファイルは、同じフォルダのスクリプトから読み込む")
