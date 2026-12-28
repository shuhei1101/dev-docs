"""unit に `TimeoutStopSec` を追加し、`daemon-reload` で読み込ませる（サーバーは再起動しない）。"""

from __future__ import annotations

import difflib
import os
import shutil
import sys
import tempfile
from datetime import datetime
from pathlib import Path

sys.dont_write_bytecode = True

from unit_timeout import (
    READ_ERRORS,
    TIMEOUT_LINE,
    UNIT_FILE,
    expected_stop_sec,
    fail,
    loaded_stop_sec,
    shutdown_wait_sec,
    systemctl,
    unit_property,
)

SECTION = "[Service]\n"


def main() -> int:
    """前提確認・計画・適用の順に実行する。"""
    args = sys.argv[1:]
    if args not in ([], ["--dry-run"]):
        return fail("前提確認", f"使用できない引数です: {args}")
    dry_run = bool(args)
    # 前提確認
    try:
        before = UNIT_FILE.read_text(encoding="utf-8")
        pid = unit_property("MainPID")
        wait = shutdown_wait_sec()
    except READ_ERRORS as error:
        return fail("前提確認", error)
    if before.count(SECTION) != 1:
        return fail("前提確認", f"{UNIT_FILE} の [Service] が 1 つではありません")
    if before.count("TimeoutStopSec") != len(TIMEOUT_LINE.findall(before)):
        return fail("前提確認", "TimeoutStopSec が、秒数のみの行ではありません")
    if wait is None:
        # 変更前のコードで動いている: マージの後の再起動で満たされる
        if not dry_run:
            return fail("前提確認", "サーバーが停止の待ちの上限を返却しません（変更前のコードで稼働中）")
        print("サーバーが返却する停止の待ちの上限: missing（変更前のコードで稼働中。既定の 120 秒で計画する）")
        wait = 120.0
    print("前提確認: ok")
    # 計画
    seconds = expected_stop_sec(wait)
    line = f"TimeoutStopSec={seconds}"
    if TIMEOUT_LINE.search(before):
        after = TIMEOUT_LINE.sub(line, before)
    else:
        after = before.replace(SECTION, f"{SECTION}{line}\n")
    try:
        loaded = loaded_stop_sec()
    except READ_ERRORS as error:
        return fail("読み込み済みの停止の上限", error)
    changed = after != before
    sys.stdout.writelines(
        difflib.unified_diff(
            before.splitlines(keepends=True),
            after.splitlines(keepends=True),
            str(UNIT_FILE),
            str(UNIT_FILE),
        )
    )
    if dry_run:
        print(f"unit の書き換え: {'changed' if changed else 'skipped'}")
        print(f"unit の読み込み: {'changed' if changed or loaded != seconds else 'skipped'}")
        return 0
    # 適用（退避してから置き換える）
    if changed:
        stamp = datetime.now().astimezone().strftime("%Y%m%d-%H%M%S")
        backup = UNIT_FILE.with_name(f"{UNIT_FILE.name}.bak-{stamp}-pr548")
        shutil.copy2(UNIT_FILE, backup)
        print(f"退避: ok（{backup}）")
        with tempfile.NamedTemporaryFile(
            "w", encoding="utf-8", dir=UNIT_FILE.parent, delete=False
        ) as file:
            file.write(after)
        shutil.copymode(UNIT_FILE, file.name)
        os.replace(Path(file.name), UNIT_FILE)
    print(f"unit の書き換え: {'changed' if changed else 'skipped'}")
    if not changed and loaded == seconds:
        print("unit の読み込み: skipped")
        return 0
    try:
        systemctl("daemon-reload")
        after_pid = unit_property("MainPID")
    except READ_ERRORS as error:
        return fail("unit の読み込み", error)
    print("unit の読み込み: changed")
    if after_pid != pid:
        return fail("サーバーのプロセス", f"MainPID が {pid} から {after_pid} に変わりました")
    print(f"サーバーのプロセス: ok（MainPID {pid} のまま）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
