"""再起動と更新の結果の型と定数。"""

from __future__ import annotations

from dataclasses import dataclass

# `git pull`・`uv sync`・`migrate --plan` それぞれの打ち切りの既定値（秒）と、変更する端末の設定のキー
COMMAND_TIMEOUT_SEC = 600.0
COMMAND_TIMEOUT_KEY = "timeouts.update.command_sec"
# `os.execv` に指定する `sys.executable` の後ろの引数
SERVE_ARGV = ("-m", "dev_docs", "serve")


@dataclass(frozen=True)
class RestartResult:
    """`restart` の結果。"""

    pid: int
    restarting: bool = True


@dataclass(frozen=True)
class UpdateResult:
    """`update` の結果。"""

    previous_version: str
    version: str
    updated: bool
    migration_needed: bool
    restarting: bool
