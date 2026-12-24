"""常駐の MCP サーバー mdmark-mcp の、実行中のバージョンが v0.17.1 以降であることを確認する。"""

import json
import re
import sys
import time
import urllib.request

sys.dont_write_bytecode = True

URL = "http://127.0.0.1:8782/mcp"
MINIMUM = (0, 17, 1)
# 1 回の打ち切り（秒）と、接続できない場合の試行の回数・間隔（秒）
TIMEOUT = 20
ATTEMPTS = 3
RETRY_INTERVAL = 2


def initialize() -> str:
    """`initialize` を送信し、応答の本文を返却する。接続の失敗は上限まで再試行する。"""
    body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": {"name": "reflection-check", "version": "1"},
        },
    }
    request = urllib.request.Request(
        URL,
        data=json.dumps(body).encode(),
        headers={
            "content-type": "application/json",
            "accept": "application/json, text/event-stream",
        },
    )
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
                return response.read().decode()
        except OSError:
            if attempt == ATTEMPTS:
                raise
            time.sleep(RETRY_INTERVAL)
    raise AssertionError


def main() -> int:
    """観測したバージョンと判定の結果を出力する。"""
    try:
        text = initialize()
    except OSError as error:
        print("常駐サーバーのバージョン: failed")
        print(f"{URL}: {error}")
        return 1
    found = re.search(r'"serverInfo":\{[^}]*"version":"(v(\d+)\.(\d+)\.(\d+)[^"]*)"', text)
    if found is None:
        print("常駐サーバーのバージョン: failed")
        print(f"応答に serverInfo.version がありません: {text[:300]}")
        return 1
    current = tuple(int(part) for part in found.group(2, 3, 4))
    print(f"serverInfo.version: {found.group(1)}")
    if current < MINIMUM:
        print("常駐サーバーのバージョン: failed")
        print("v0.17.1 より前です。systemctl --user restart mdmark-mcp で再起動してください")
        return 1
    print("常駐サーバーのバージョン: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
