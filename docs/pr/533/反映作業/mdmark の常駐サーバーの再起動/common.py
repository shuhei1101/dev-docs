"""mdmark の MCP の常駐サーバーの再起動の各スクリプトが使用する対象と確認。"""

import json
import re
import shutil
import socket
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import cast

# 追従するバージョンと、そのバージョンの CLI
TARGET = (0, 17, 2)
TARGET_CLI = "github:shuhei1101/mdmark#v0.17.2"
# 再起動する systemd --user の unit と、待ち受けの URL
UNIT = "mdmark-mcp"
MCP_URL = "http://127.0.0.1:8782/mcp"
# 端末の設定と、書き換える前のバックアップのフォルダ・名前の末尾
SETTINGS = Path.home() / ".config/mdmark/settings.yaml"
BACKUP_DIR = Path.home() / ".config/mdmark/bk"
BACKUP_NAME = re.compile(r"settings\.yaml\.bak-\d{8}-\d{6}-pr533")
VERSION_LINE = re.compile(r"^version:[ \t]*(\S+)[ \t]*$", re.M)
# 切り戻しで前のバージョンを起動する unit の上書き
ROLLBACK_DROP_IN = Path.home() / f".config/systemd/user/{UNIT}.service.d/rollback-pr533.conf"
# 再起動の前に稼働しているバージョンと、その配布物を持つ commit
# （`+develop.` の後ろの SHA はビルド元の commit で、配布物はその次の commit が持つ）
# （git の参照で SHA を指定すると全ての履歴を取得するため、tarball で指定する）
PREVIOUS_VERSION = "v0.17.1+develop.8ba79ec"
PREVIOUS_CLI = (
    "https://codeload.github.com/shuhei1101/mdmark/tar.gz/55bcff348854e9f791eb79f91ff46d4dfafac06a"
)
# unit が起動する参照
UNIT_CLI = "github:shuhei1101/mdmark#develop"

# 待ちの上限（秒）。スクリプトを起動するコマンドの待ちの上限 300 秒を、内側の待ちに分ける
# - 疎通確認: 取得 240（ほかの確認と並列）
# - 実行: 接続と応答 5 × 2 + CLI 50 + systemctl 5 + 再起動 95 + 待ち受け 125 + 最後の接続と応答 5 × 2 = 295
# - 切り戻し: systemctl 5 + 再起動 95 + 待ち受け 125 + 最後の接続と応答 5 × 2 = 235
# 手元の待ち受けと systemctl の参照の打ち切り
REQUEST_TIMEOUT_SECONDS = 5
# npx のキャッシュへの取得の打ち切り。キャッシュが無い状態で 3 件を並列に取得した実測 106 秒
# （ロードアベレージ 46）の約 2.3 倍
FETCH_TIMEOUT_SECONDS = 240
# 疎通確認で取得済みの CLI の実行の打ち切り。取得済みの npx の起動の実測 9.7 秒の約 5 倍
CLI_TIMEOUT_SECONDS = 50
# 再起動のコマンドの打ち切り。unit の停止の上限 TimeoutStopSec=90 秒に 5 秒を追加した値
RESTART_TIMEOUT_SECONDS = 95
# 待ち受けを待つ上限。上限 300 秒からほかの待ち 170 秒を引いた 130 秒に収まる値。取得済みの起動の実測 9.7 秒の約 13 倍で、
# 疎通確認の後に develop が進んで取得が発生した場合の 116 秒（取得 106 + 起動 9.7）も収まる。
# 負荷が高く時間切れになった場合は、index.yaml の `失敗時` のとおり疎通確認で取得を済ませてから再実行する
LISTEN_TIMEOUT_SECONDS = 125
LISTEN_INTERVAL_SECONDS = 2


class NotRunningError(RuntimeError):
    """常駐サーバーが待ち受けていない。"""


def run(command: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
    """コマンドを実行して結果を返却する。失敗は RuntimeError にする。"""
    try:
        result = subprocess.run(
            command, capture_output=True, text=True, timeout=timeout, check=False, cwd=Path.home()
        )
    except subprocess.TimeoutExpired as error:
        message = f"{' '.join(command)}\n{timeout} 秒を超えたため打ち切りました"
        raise RuntimeError(message) from error
    if result.returncode != 0:
        message = f"{' '.join(command)}\n{result.stderr}"
        raise RuntimeError(message)
    return result


def parse_version(text: str) -> tuple[int, int, int]:
    """`v0.17.2+develop.1a2b3c4` のようなバージョンの数の組を返却する。"""
    match = re.match(r"v(\d+)\.(\d+)\.(\d+)", text)
    if match is None:
        message = f"バージョンを読み取れません: {text}"
        raise RuntimeError(message)
    return int(match.group(1)), int(match.group(2)), int(match.group(3))


def running_version() -> str:
    """稼働中の常駐サーバーが initialize の応答の serverInfo で返却するバージョンを返却する。

    待ち受けていない場合は NotRunningError にする。
    """
    # ポートへ接続できない場合は停止中とし、接続できた後の応答の誤り・時間切れと分ける
    address = urllib.parse.urlsplit(MCP_URL)
    try:
        with socket.create_connection(
            (address.hostname, address.port), timeout=REQUEST_TIMEOUT_SECONDS
        ):
            pass
    except OSError as error:
        message = f"{MCP_URL} に接続できません: {error}"
        raise NotRunningError(message) from error
    body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "reflection-pr533", "version": "1"},
        },
    }
    request = urllib.request.Request(
        MCP_URL,
        data=json.dumps(body).encode(),
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            text = cast("bytes", response.read()).decode()
    except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
        message = f"{MCP_URL} の応答を取得できません: {error}"
        raise RuntimeError(message) from error
    match = re.search(r'"serverInfo":\{"name":"mdmark","version":"([^"]+)"', text)
    if match is None:
        message = f"{MCP_URL} の応答に mdmark のバージョンがありません: {text[:200]}"
        raise RuntimeError(message)
    return match.group(1)


def settings_version(path: Path = SETTINGS) -> str:
    """端末の設定（既定）か、そのバックアップの version を返却する。"""
    match = VERSION_LINE.search(path.read_text(encoding="utf-8"))
    if match is None:
        message = f"{path} に version がありません"
        raise RuntimeError(message)
    return match.group(1)


def backup_settings() -> Path:
    """端末の設定を、日時と作業 PR の番号を持つ名前でバックアップする。"""
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    backup = BACKUP_DIR / f"{SETTINGS.name}.bak-{time.strftime('%Y%m%d-%H%M%S')}-pr533"
    return Path(shutil.copy2(SETTINGS, backup))


def latest_backup() -> Path | None:
    """この作業のバックアップのうち、version が追従するバージョンより前の、最新のものを返却する。"""
    found = [
        path
        for path in (BACKUP_DIR.iterdir() if BACKUP_DIR.is_dir() else ())
        if BACKUP_NAME.fullmatch(path.name) and parse_version(settings_version(path)) < TARGET
    ]
    return max(found, key=lambda path: path.name, default=None)


def unit_state() -> str:
    """unit の状態（active など）を返却する。"""
    result = run(
        ["systemctl", "--user", "show", UNIT, "--property=ActiveState", "--value"],
        REQUEST_TIMEOUT_SECONDS,
    )
    return result.stdout.strip()


def restart_and_wait() -> str:
    """unit を再起動し、待ち受けた常駐サーバーのバージョンを返却する。"""
    _ = run(["systemctl", "--user", "daemon-reload"], REQUEST_TIMEOUT_SECONDS)
    _ = run(["systemctl", "--user", "restart", UNIT], RESTART_TIMEOUT_SECONDS)
    deadline = time.monotonic() + LISTEN_TIMEOUT_SECONDS
    while True:
        try:
            return running_version()
        except RuntimeError as error:
            if time.monotonic() >= deadline:
                message = f"{error}\nログ: journalctl --user -u {UNIT}"
                raise RuntimeError(message) from error
        time.sleep(LISTEN_INTERVAL_SECONDS)
