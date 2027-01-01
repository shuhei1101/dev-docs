"""GitHub の読み取りと結果の行の出力を、疎通確認と確認のスクリプトへ提供する。"""

import json
import random
import subprocess
import time
from datetime import datetime

REPO = "repos/shuhei1101/dev-docs"
WORKFLOW = ".github/workflows/test.yml"
# 変更後の test.yml のみが持つ文字列
MARKER = "key: uv-python-"
# 変更後の test.yml が保存する uv と Python のキャッシュのキーの接頭辞
KEY_PREFIXES = ("setup-uv-2-", "uv-python-")

# 1 回の読み取りを待つ上限の秒数。実測が 1,000 回に満たないため、規約『資源値の決め方』の下限値にする
CALL_SEC = 60
# 読み取りの試行回数と、再試行の間隔の初期値の秒数（再試行ごとに 2 倍にし、揺らぎを加える）
TRIES = 3
BACKOFF_SEC = 5
JITTER_SEC = 2
# スクリプト全体の上限の秒数。レートリミットの回復は、この時刻までに回復する場合のみ待つ
SCRIPT_SEC = 2400
_DEADLINE = time.monotonic() + SCRIPT_SEC


class ReadError(Exception):
    """再試行の後も読み取りに失敗したことを表す。"""


def report(step: str, result: str) -> None:
    """結果の行を直ちに出力する。"""
    print(f"{step}: {result}", flush=True)


def _gh(args: list[str]) -> tuple[bool, str]:
    """gh api を 1 回実行し、成否と出力を返却する。"""
    try:
        done = subprocess.run(
            ["gh", "api", *args], capture_output=True, text=True, timeout=CALL_SEC, check=False
        )
    except (subprocess.TimeoutExpired, OSError) as error:
        return False, f"{type(error).__name__}: {error}"
    return done.returncode == 0, done.stdout if done.returncode == 0 else done.stderr.strip()


def _wait_rate_limit() -> None:
    """レートリミットの回復を待つ。全体の上限までに回復しない場合は、回復の時刻を含む例外を送出する。"""
    ok, out = _gh(["rate_limit", "--jq", ".resources.core.reset"])
    if not ok:
        raise ReadError(f"レートリミットの回復の時刻を参照できない（{out}）")
    wait = max(0.0, int(out) - time.time()) + random.uniform(0, JITTER_SEC)
    # 全体の上限までに回復しない: 待たずに終える
    if time.monotonic() + wait > _DEADLINE:
        raise ReadError(
            f"レートリミットの回復が {datetime.fromtimestamp(int(out)).astimezone()} になる"
        )
    time.sleep(wait)


def read(path: str, *options: str) -> str:
    """リポジトリの API を、回数の上限つきの再試行で参照する。"""
    out = ""
    for attempt in range(TRIES):
        ok, out = _gh([f"{REPO}/{path}", *options])
        if ok:
            return out
        # 回数の上限に達した: 再試行せずに終える
        if attempt + 1 == TRIES:
            break
        if "rate limit" in out.lower():
            # レートリミット: 回復の時刻まで待つ
            _wait_rate_limit()
        else:
            # それ以外の失敗: 間隔を延ばしながら再試行する
            time.sleep(BACKOFF_SEC * 2**attempt + random.uniform(0, JITTER_SEC))
    raise ReadError(f"gh api {REPO}/{path} が {TRIES} 回失敗: {out}")


def workflow_commit() -> str:
    """develop で test.yml を最後に変更した commit を返却する。"""
    commits = json.loads(read(f"commits?sha=develop&path={WORKFLOW}&per_page=1"))
    return str(commits[0]["sha"])


def workflow_text() -> str:
    """develop の test.yml の内容を返却する。"""
    return read(f"contents/{WORKFLOW}?ref=develop", "-H", "Accept: application/vnd.github.raw")


def push_run(commit: str) -> dict[str, str] | None:
    """commit の push で起動した test.yml の実行を返却する。まだ無い場合は None を返却する。"""
    path = f"actions/workflows/test.yml/runs?branch=develop&event=push&head_sha={commit}&per_page=1"
    runs = json.loads(read(path))["workflow_runs"]
    return runs[0] if runs else None


def develop_keys(prefix: str) -> list[str]:
    """develop のキャッシュのうち、接頭辞が一致するキーを返却する。"""
    path = f"actions/caches?ref=refs/heads/develop&key={prefix}&per_page=10"
    return [cache["key"] for cache in json.loads(read(path))["actions_caches"]]
