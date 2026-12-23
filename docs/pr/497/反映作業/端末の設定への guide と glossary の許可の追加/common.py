"""配信元 dev-docs の行の write_api_kinds の変更で共有する値と処理。"""

from __future__ import annotations

import http.client
import json
import random
import re
import shutil
import sys
import time
import urllib.parse
from collections.abc import Callable
from pathlib import Path

sys.dont_write_bytecode = True

API_HOST = "127.0.0.1"
API_PORT = 8786
TARGET = "dev-docs"
# 追加する種類と、行が無くなるため削除する種類
ADDED = ["guide", "glossary"]
REMOVED = ["files_guide"]
SETTINGS = Path.home() / ".config/project-index/settings.yaml"
# 稼働中の project-index が参照する、配信元の設定
CONFIG = Path("/home/shuhei2441/repo/dev-docs/.claude/worktrees/develop/project-index.yaml")
# 確認で差分だけを取得する手順書（dryRun のため、何も書き込まない）
SAMPLE_ID = "guide-setup-install"
SAMPLE_PATH = "docs/guide/導入/guide-setup-install.yaml"
# 全体の期限。外側のコマンドの待ちの上限 300 秒から、余裕 50% を除いて導く
DEADLINE_SEC = 200
STARTED = time.monotonic()
# 一時的なエラーの試行の回数と、指数バックオフの 1 回目の間隔の上限（秒）
ATTEMPTS = 3
BACKOFF_BASE_SEC = 1
HTTP_OK = 200
HTTP_SERVER_ERROR = 500
HTTP_CONFLICT = 409


class TransientError(Exception):
    """一時的な通信エラー（接続の失敗・タイムアウト・5xx）。"""


def remaining() -> float:
    """全体の期限までの残り時間（秒）を返却する。期限を過ぎていれば `RuntimeError`。"""
    left = DEADLINE_SEC - (time.monotonic() - STARTED)
    if left <= 0:
        raise RuntimeError(f"全体の期限 {DEADLINE_SEC} 秒を過ぎました")
    return left


def send(method: str, path: str, body: object | None = None) -> tuple[int, object]:
    """project-index を 1 回呼び、状態コードと本文（成功は JSON、失敗は文字列）を返却する。"""
    data = None if body is None else json.dumps(body).encode()
    connection = http.client.HTTPConnection(API_HOST, API_PORT, timeout=remaining())
    try:
        connection.request(method, path, body=data, headers={"Content-Type": "application/json"})
        response = connection.getresponse()
        text = response.read().decode(errors="replace")
        if response.status >= HTTP_SERVER_ERROR:
            raise TransientError(f"{method} {path}: {response.status} {text}")
        if response.status != HTTP_OK:
            return response.status, text
        return response.status, json.loads(text)
    except (OSError, http.client.HTTPException, json.JSONDecodeError) as error:
        raise TransientError(f"{method} {path}: {error!r}") from error
    finally:
        connection.close()


def wait(attempt: int) -> None:
    """次の試行の前に、指数バックオフ + ジッターで待つ（最後の試行の後は待たない）。"""
    if attempt < ATTEMPTS - 1:
        time.sleep(min(random.uniform(0, BACKOFF_BASE_SEC * (1 << attempt)), remaining()))


def read(method: str, path: str, body: object | None = None) -> dict:
    """状態を変えない要求を上限つきで再試行し、応答を返却する。成功しなければ `RuntimeError`。"""
    last = ""
    for attempt in range(ATTEMPTS):
        try:
            status, result = send(method, path, body)
        except TransientError as error:
            last = str(error)
            wait(attempt)
            continue
        if status != HTTP_OK or not isinstance(result, dict):
            raise RuntimeError(f"{method} {path}: {status} {result}")
        return result
    raise RuntimeError(last)


def fetch() -> tuple[str, dict]:
    """端末の設定の `version` と対象の配信元の行を返却する。"""
    body = read("GET", "/settings/sources")
    row = next((row for row in body["sources"] if row.get("id") == TARGET), None)
    if row is None:
        raise RuntimeError(f"端末の設定に {TARGET} の行がありません")
    return str(body["version"]), row


def write_api_kinds(row: dict) -> list[str]:
    """端末の設定の行の `directCommit.writeApiKinds` を返却する。"""
    return list((row.get("directCommit") or {}).get("writeApiKinds") or [])


def swap(kinds: list[str], *, add: list[str], remove: list[str]) -> list[str]:
    """`remove` を除き、無い `add` を末尾に加えた並びを返却する。"""
    kept = [kind for kind in kinds if kind not in remove]
    return [*kept, *(kind for kind in add if kind not in kept)]


def apply_kinds(version: str, row: dict, plan: Callable[[list[str]], list[str]]) -> None:
    """`write_api_kinds` を `plan` の並びへ書き換える（失敗したら、未適用の場合のみ再送信する）。"""
    path = f"/settings/sources/{TARGET}"
    last = ""
    for attempt in range(ATTEMPTS):
        body = {
            "expectedVersion": version,
            "source": {"direct_commit": {"write_api_kinds": plan(write_api_kinds(row))}},
        }
        try:
            status, result = send("PATCH", path, body)
        except TransientError as error:
            last = str(error)
        else:
            if status == HTTP_OK:
                return
            last = f"PATCH {path}: {status} {result}"
            # 409 は端末の設定が先に変わった場合。取り直した version で再送信する
            if status != HTTP_CONFLICT:
                raise RuntimeError(last)
        wait(attempt)
        version, row = fetch()
        current = write_api_kinds(row)
        if plan(current) == current:
            return
    raise RuntimeError(last)


def missing_config_kinds() -> list[str]:
    """配信元の設定の `direct_commit.kinds` に無い追加の種類を返却する。"""
    block = re.search(
        r"^direct_commit:\n(?:[ ]+.*\n)*?[ ]+kinds:\n((?:[ ]+- .*\n)+)",
        CONFIG.read_text(encoding="utf-8"),
        re.MULTILINE,
    )
    kinds = re.findall(r"- (\S+)", block.group(1)) if block else []
    return [kind for kind in ADDED if kind not in kinds]


def backup_settings() -> Path:
    """端末の設定を同じ場所の `settings.yaml.bak-{日時}` へコピーし、そのパスを返却する。"""
    target = SETTINGS.with_name(f"{SETTINGS.name}.bak-{time.strftime('%Y%m%d-%H%M%S')}")
    shutil.copy2(SETTINGS, target)
    return target


def fail(step: str, detail: object) -> int:
    """失敗の行と詳細を出して 1 を返却する。"""
    print(f"{step}: failed")
    print(detail, file=sys.stderr)
    return 1


def try_commit() -> str:
    """手順書の `rev` を変える直コミットを `dryRun` で送信し、差分を返却する（何も変えない）。"""
    document = read("GET", f"/sources/{TARGET}/docs/{urllib.parse.quote(SAMPLE_PATH)}")
    write = {
        "op": "update",
        "id": SAMPLE_ID,
        "expected_version": {"rev": document["itemVersions"]["rev"]},
        "set": {"rev": document["value"]["rev"] + 1},
    }
    body = {"writes": [write], "message": "直コミットの確認", "dryRun": True}
    result = read("POST", f"/sources/{TARGET}/commits", body)
    if result.get("applied") or not result["results"][0]["diff"]:
        raise RuntimeError(f"差分のみを返却しませんでした: {json.dumps(result, ensure_ascii=False)}")
    return result["results"][0]["diff"]
