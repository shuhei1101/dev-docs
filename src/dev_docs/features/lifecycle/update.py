"""クローンの更新と、移し替えの要否の確認。"""

from __future__ import annotations

import logging
import subprocess
import tomllib
from pathlib import Path

from dev_docs.features.lifecycle.control import RestartControl
from dev_docs.features.lifecycle.types import COMMAND_TIMEOUT_KEY, UpdateResult
from dev_docs.shared.errors import RestartInProgressError, UpdateFailedError, timeout_reason
from dev_docs.shared.version import RUNNING_VERSION

logger = logging.getLogger(__name__)

STDERR_TAIL_CHARS = 500


def _run(argv: list[str], *, cwd: Path, timeout: float) -> str:
    """クローンで 1 つのコマンドを打ち切りつきで実行し、標準出力を返却する。"""
    command = " ".join(argv)
    try:
        result = subprocess.run(argv, cwd=cwd, capture_output=True, text=True, timeout=timeout)
    except FileNotFoundError as error:
        raise UpdateFailedError(
            message=f"{command}: コマンドが見つかりません", command=argv
        ) from error
    except subprocess.TimeoutExpired as error:
        raise UpdateFailedError(
            message=f"{command}: {timeout_reason(timeout, COMMAND_TIMEOUT_KEY)}", command=argv
        ) from error
    # 終了コードが 0 以外
    if result.returncode != 0:
        logger.error(
            "更新のコマンドが失敗した（%s・終了コード %s・%s）",
            command,
            result.returncode,
            result.stderr[-STDERR_TAIL_CHARS:],
        )
        raise UpdateFailedError(
            message=f"{command}: 終了コード {result.returncode}",
            command=argv,
            stderr=result.stderr,
        )
    return result.stdout


def update_clone(clone: Path, *, control: RestartControl, timeout: float) -> UpdateResult:
    """クローンを更新し、移し替えが要らなければ再起動を要求する。"""
    # 他の更新が進んでいるか、再起動を要求済みなら断る
    if not control.update_lock.acquire(blocking=False):
        raise RestartInProgressError(message="再起動か更新の途中です")
    try:
        if control.requested:
            raise RestartInProgressError(message="再起動か更新の途中です")
        return _update(clone, control, timeout)
    finally:
        control.update_lock.release()


def _update(clone: Path, control: RestartControl, timeout: float) -> UpdateResult:
    """更新の本体（`update_lock` を取った中で呼ぶ）。"""
    previous_version = RUNNING_VERSION
    before = _run(["git", "rev-parse", "HEAD"], cwd=clone, timeout=timeout).strip()
    logger.info("クローンを更新する（%s）", clone)
    _run(["git", "pull", "--ff-only"], cwd=clone, timeout=timeout)
    after = _run(["git", "rev-parse", "HEAD"], cwd=clone, timeout=timeout).strip()
    # 新しい commit が無ければ何もしない
    if before == after:
        return UpdateResult(
            previous_version=previous_version,
            version=previous_version,
            updated=False,
            migration_needed=False,
            restarting=False,
        )
    _run(["uv", "sync"], cwd=clone, timeout=timeout)
    with (clone / "pyproject.toml").open("rb") as file:
        version = str(tomllib.load(file)["project"]["version"])
    # 新しいコードで移し替えの要否を確認する
    python = clone / ".venv" / "bin" / "python"
    plan = _run([str(python), "-m", "dev_docs", "migrate", "--plan"], cwd=clone, timeout=timeout)
    migration_needed = bool(plan.strip())
    if migration_needed:
        # 移し替えが要るときは、利用者が移し替えてから再起動する
        logger.warning("移し替えが要るため再起動しない（%s）", version)
    else:
        control.request()
    return UpdateResult(
        previous_version=previous_version,
        version=version,
        updated=True,
        migration_needed=migration_needed,
        restarting=not migration_needed,
    )
