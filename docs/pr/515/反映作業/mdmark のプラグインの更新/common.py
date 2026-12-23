"""mdmark のプラグインと常駐の MCP サーバーの、動作しているバージョンの取得。"""

import json
import subprocess
import time
from pathlib import Path
from typing import TypedDict, cast

REPO = "shuhei1101/mdmark"
TAG = "v0.17.0"
PLUGIN = "mdmark@mdmark"
INSTALLED = Path.home() / ".claude/plugins/installed_plugins.json"
BACKUP = Path.home() / ".local/state/dev-docs/reflection-515/mdmark-plugin.json"
SERVICE = "mdmark-mcp"
PORT = 8782
# 1 コマンドの待ちの上限（秒）。スクリプトを起動する側の上限 300 秒に、更新の 2 コマンドと再試行が収まる値
COMMAND_TIMEOUT = 60
# GitHub の読み取りの試行の回数と間隔（秒）
ATTEMPTS = 3
RETRY_INTERVAL = 2


class Entry(TypedDict):
    """インストールの記録の 1 行のうち、使用する項目。"""

    scope: str
    projectPath: str
    gitCommitSha: str


def run(*command: str, cwd: Path | None = None) -> str:
    """コマンドを実行し、標準出力を返却する。失敗は、コマンドと stderr を持つ `RuntimeError` にする。"""
    try:
        done = subprocess.run(
            command, cwd=cwd, capture_output=True, text=True, timeout=COMMAND_TIMEOUT, check=False
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise RuntimeError(f"{' '.join(command)}\n{error}") from error
    if done.returncode != 0:
        raise RuntimeError(f"{' '.join(command)}\n{done.stderr or done.stdout}")
    return done.stdout.strip()


def github(path: str, query: str) -> str:
    """GitHub の API を読み取る。一時的な失敗は上限まで再試行する。"""
    for attempt in range(1, ATTEMPTS + 1):
        try:
            return run("gh", "api", f"repos/{REPO}/{path}", "--jq", query)
        except RuntimeError:
            if attempt == ATTEMPTS:
                raise
            time.sleep(RETRY_INTERVAL)
    raise AssertionError


def entries() -> list[Entry]:
    """インストール済みのプラグイン mdmark の、スコープごとの行を返却する。"""
    try:
        data = json.loads(INSTALLED.read_text(encoding="utf-8"))
        found = cast("list[Entry]", data["plugins"][PLUGIN])
    except (OSError, ValueError, KeyError) as error:
        raise RuntimeError(f"{INSTALLED}: {error!r}") from error
    if not found:
        raise RuntimeError(f"{INSTALLED}: {PLUGIN} の行がありません")
    return found


def label(entry: Entry) -> str:
    """スコープの表示名を返却する。"""
    return " ".join(filter(None, (entry["scope"], entry.get("projectPath"))))


def includes_tag(commit: str) -> bool:
    """commit が v0.17.0 のタグを含むかを返却する。"""
    return github(f"compare/{TAG}...{commit}", ".status") in {"ahead", "identical"}


def server_problems() -> list[str]:
    """常駐の MCP サーバーの観測値を出力し、v0.17.0 以降で動作していない理由を返却する。"""
    problems: list[str] = []
    listening = run("ss", "-Hltnp", f"sport = :{PORT}")
    pid = listening.partition("pid=")[2].partition(",")[0]
    if not pid:
        return [f"{PORT} 番のポートで待ち受けているプロセスがありません"]
    # 待ち受けているプロセスのスクリプトのパスから、実行中のパッケージの場所を取得する
    arguments = Path(f"/proc/{pid}/cmdline").read_text(encoding="utf-8").split("\0")
    script = next((a for a in arguments if a.endswith("/node_modules/.bin/mdmark")), None)
    if script is None:
        return [f"待ち受けているプロセスが mdmark ではありません: {' '.join(arguments)}"]
    ini = Path(script).parents[1] / "mdmark/version.ini"
    version = ini.read_text(encoding="utf-8").strip()
    print(f"実行中のパッケージ: {version}（{ini}）")
    if tuple(map(int, version.removeprefix("v").split("."))) < tuple(
        map(int, TAG.removeprefix("v").split("."))
    ):
        problems.append(f"実行中のパッケージが {TAG} より前です")
    started = int(run("date", "-d", run("ps", "-o", "lstart=", "-p", pid), "+%s"))
    tagged = int(run("date", "-d", github(f"commits/{TAG}", ".commit.committer.date"), "+%s"))
    print(f"起動時刻: {run('date', '-d', f'@{started}', '+%F %T')}")
    if started < tagged:
        problems.append(f"起動時刻が {TAG} の commit の時刻より前です")
    return problems
