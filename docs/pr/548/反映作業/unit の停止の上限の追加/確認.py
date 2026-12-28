"""systemd が読み込んでいる停止の上限が、サーバーの停止の待ちの上限に余裕を加えた値かを確認する。"""

from __future__ import annotations

import sys

sys.dont_write_bytecode = True

from unit_timeout import (
    READ_ERRORS,
    expected_stop_sec,
    fail,
    loaded_stop_sec,
    shutdown_wait_sec,
    unit_property,
)


def main() -> int:
    """読み取りのみで、有効になった値を観測する。"""
    try:
        wait = shutdown_wait_sec()
        loaded = loaded_stop_sec()
        pid = unit_property("MainPID")
    except READ_ERRORS as error:
        return fail("停止の上限", error)
    if wait is None:
        return fail("停止の上限", "サーバーが停止の待ちの上限を返却しません（変更前のコードで稼働中）")
    expected = expected_stop_sec(wait)
    if loaded != expected:
        return fail("停止の上限", f"読み込み済みの値 {loaded:g} 秒、期待する値 {expected} 秒")
    print(f"停止の上限: ok（{loaded:g} 秒。サーバーの停止の待ちの上限 {wait:g} 秒）")
    print(f"サーバーのプロセス: ok（MainPID {pid}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
