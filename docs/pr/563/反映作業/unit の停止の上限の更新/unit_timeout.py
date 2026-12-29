"""反映作業「unit の停止の上限の更新」のスクリプトが共通に使用する、unit と管理の MCP の読み取り。"""

from __future__ import annotations

import json
import re
import subprocess
import sys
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
TIMEOUT_LINE = re.compile(r"^TimeoutStopSec=(\d+)$", re.MULTILINE)


def fail(step: str, detail: object) -> int:
    """失敗の行と理由を出し、終了コード 1 を返却する。"""
    print(f"{step}: failed")
    print(detail)
    return 1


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
    with urllib.request.urlopen(request, timeout=WAIT_SEC) as response:
        answer = json.load(response)
    value = answer["result"]["structuredContent"].get("timeouts", {}).get("shutdown_wait_sec")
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


READ_ERRORS = (OSError, urllib.error.URLError, KeyError, ValueError, subprocess.SubprocessError)

if __name__ == "__main__":
    sys.exit("このファイルは、同じフォルダのスクリプトから読み込む")
