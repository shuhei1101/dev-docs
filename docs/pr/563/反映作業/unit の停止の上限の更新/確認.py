"""systemd が読み込んでいる停止の上限が、サーバーの停止の待ちの上限に余裕を加えた値かを確認する。"""

from __future__ import annotations

import sys

sys.dont_write_bytecode = True

from unit_timeout import (
    NEW_STOP_SEC,
    READ_ERRORS,
    fail,
    loaded_stop_sec,
    shutdown_wait_sec,
    unit_property,
    wait_problem,
)


def main() -> int:
    """読み取りのみで、有効になった値を観測する。"""
    try:
        wait = shutdown_wait_sec()
        loaded = loaded_stop_sec()
        pid = unit_property("MainPID")
    except READ_ERRORS as error:
        return fail("停止の上限", error)
    problem = wait_problem(wait)
    if problem is not None:
        return fail("停止の上限", problem)
    if loaded != NEW_STOP_SEC:
        return fail("停止の上限", f"読み込み済みの値 {loaded:g} 秒、期待する値 {NEW_STOP_SEC} 秒")
    print(f"停止の上限: ok（{loaded:g} 秒。サーバーの停止の待ちの上限 {wait:g} 秒）")
    print(f"サーバーのプロセス: ok（MainPID {pid}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
