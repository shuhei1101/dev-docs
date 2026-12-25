"""mdmark のプラグインの更新の各スクリプトが使用する対象と、記録の読み取り。"""

import json
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import TypedDict, cast

REPO = "shuhei1101/mdmark"
TAG = "v0.17.2"
PLUGIN = "mdmark@mdmark"
INSTALLED = Path.home() / ".claude/plugins/installed_plugins.json"
# 更新の前のインストールの記録のバックアップ
BACKUP_DIR = Path.home() / ".config/dev-docs/bk"
BACKUP_NAME = re.compile(r"installed_plugins\.json\.bak-\d{8}-\d{6}-pr533")
# 記録の行の数の上限。待ちの合計を決めるため、超えたら止める（2026-12-25 の時点は 2 行）
MAX_ROWS = 2

# 待ちの上限（秒）。スクリプトを起動するコマンドの待ちの上限 300 秒に、内側の合計と余裕 50% を収める。
# 実測は 2026-12-25 のロードアベレージ 30 前後の値
# - 1 行の GitHub の読み取り: 15 × 3 + 2 × 2 = 49
# - 実行: version 5 + 読み取り 49 × 2 行 + マーケットプレイス 50 + 更新 15 × 2 行 = 183（余裕を加えて 275）
# - 確認: 読み取り 49 × 2 行 = 98
# - 切り戻し: 読み取り 49 × 2 行 × バックアップ 2 件（実行の試行は 2 回まで）= 196（余裕を加えて 294）
# claude --version の実測は最大 0.02 秒
VERSION_TIMEOUT = 5
# GitHub の読み取り 1 回の実測は 10 回で最大 1.8 秒（約 8 倍）
GITHUB_TIMEOUT = 15
# マーケットプレイスの更新の実測は 3 回で最大 3.8 秒、初回の取得は 8.9 秒（約 5 倍）
MARKETPLACE_TIMEOUT = 50
# プラグイン 1 件の実測は、導入・更新の確認とも 0.3 秒（50 倍）
UPDATE_TIMEOUT = 15
# GitHub の読み取りの試行の回数と間隔（秒）
ATTEMPTS = 3
RETRY_INTERVAL = 2


class Entry(TypedDict):
    """インストールの記録の 1 行のうち、使用する項目。"""

    scope: str
    projectPath: str
    gitCommitSha: str
    installPath: str


def run(*command: str, timeout: int, cwd: Path | None = None) -> str:
    """コマンドを実行し、標準出力を返却する。失敗は、コマンドと stderr を持つ RuntimeError にする。"""
    try:
        done = subprocess.run(
            command, cwd=cwd, capture_output=True, text=True, timeout=timeout, check=False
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
            return run("gh", "api", f"repos/{REPO}/{path}", "--jq", query, timeout=GITHUB_TIMEOUT)
        except RuntimeError:
            if attempt == ATTEMPTS:
                raise
            time.sleep(RETRY_INTERVAL)
    raise AssertionError


def entries(path: Path = INSTALLED) -> list[Entry]:
    """インストールの記録（既定）か、そのバックアップの、プラグイン mdmark のスコープごとの行を返却する。"""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        found = cast("list[Entry]", data["plugins"][PLUGIN])
    except (OSError, ValueError, KeyError) as error:
        raise RuntimeError(f"{path}: {error!r}") from error
    if not found:
        raise RuntimeError(f"{path}: {PLUGIN} の行がありません")
    if len(found) > MAX_ROWS:
        raise RuntimeError(
            f"{path}: {PLUGIN} の行が {len(found)} 件で、上限 {MAX_ROWS} 件を超えます"
        )
    return found


def key(entry: Entry) -> tuple[str, str | None]:
    """スコープを見分ける値を返却する。"""
    return entry["scope"], entry.get("projectPath")


def label(entry: Entry) -> str:
    """スコープの表示名を返却する。"""
    return " ".join(filter(None, key(entry)))


def includes_tag(commit: str) -> bool:
    """commit が v0.17.2 のタグを含むかを返却する。"""
    return github(f"compare/{TAG}...{commit}", ".status") in {"ahead", "identical"}


def outdated(rows: list[Entry]) -> list[Entry]:
    """commit が v0.17.2 のタグを含まない行を返却する。"""
    return [row for row in rows if not includes_tag(row["gitCommitSha"])]


def backup_installed() -> Path:
    """インストールの記録を、日時と作業 PR の番号を持つ名前でバックアップする。"""
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    name = f"{INSTALLED.name}.bak-{time.strftime('%Y%m%d-%H%M%S')}-pr533"
    return Path(shutil.copy2(INSTALLED, BACKUP_DIR / name))


def latest_backup() -> tuple[Path, list[Entry]] | None:
    """この作業のバックアップのうち、更新前の行を持つ最新のものと、その行を返却する。"""
    names = BACKUP_DIR.iterdir() if BACKUP_DIR.is_dir() else ()
    own = sorted((path for path in names if BACKUP_NAME.fullmatch(path.name)), reverse=True)
    for path in own:
        old = outdated(entries(path))
        if old:
            return path, old
    return None
