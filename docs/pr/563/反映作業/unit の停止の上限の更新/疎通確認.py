"""unit のファイル・systemd --user・管理の MCP を読み取れるかを確認する。"""

from __future__ import annotations

import sys

sys.dont_write_bytecode = True

from unit_timeout import (
    READ_ERRORS,
    UNIT_FILE,
    fail,
    shutdown_wait_sec,
    unit_property,
    wait_problem,
)


def main() -> int:
    """読み取りのみで、作業が触る対象につながるかを確認する。"""
    if not UNIT_FILE.is_file():
        return fail("unit のファイル", f"{UNIT_FILE} がありません")
    print(f"unit のファイル: ok（{UNIT_FILE}）")
    try:
        pid = unit_property("MainPID")
    except READ_ERRORS as error:
        return fail("systemd --user", error)
    print(f"systemd --user: ok（MainPID {pid}）")
    try:
        wait = shutdown_wait_sec()
    except READ_ERRORS as error:
        return fail("管理の MCP の status", error)
    problem = wait_problem(wait)
    if problem is not None:
        return fail("管理の MCP の status", problem)
    print(f"管理の MCP の status: ok（停止の待ちの上限 {wait:g} 秒）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
