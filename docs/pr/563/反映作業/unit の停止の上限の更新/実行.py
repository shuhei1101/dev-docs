"""unit の `TimeoutStopSec` を変更後の秒数に書き換え、`daemon-reload` で読み込ませる（サーバーは再起動しない）。"""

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
    NEW_STOP_SEC,
    NEW_WAIT_SEC,
    OLD_STOP_SEC,
    READ_ERRORS,
    TIMEOUT_LINE,
    UNIT_FILE,
    fail,
    loaded_stop_sec,
    shutdown_wait_sec,
    systemctl,
    unit_property,
    verify_problem,
    wait_problem,
)


def replace_unit(content: str) -> str | None:
    """検証に合格した内容で unit を置き換える。不合格なら、unit に触れずに理由を返却する。"""
    # 検証はファイル名で unit の種類を判別する。置き換えのため、unit と同じファイルシステムに作る
    with tempfile.TemporaryDirectory(dir=UNIT_FILE.parent, prefix=".dev-docs-pr563-") as folder:
        file = Path(folder) / UNIT_FILE.name
        file.write_text(content, encoding="utf-8")
        shutil.copymode(UNIT_FILE, file)
        problem = verify_problem(file)
        if problem is not None:
            return problem
        print("検証: ok")
        stamp = datetime.now().astimezone().strftime("%Y%m%d-%H%M%S")
        backup = UNIT_FILE.with_name(f"{UNIT_FILE.name}.bak-{stamp}-pr563")
        shutil.copy2(UNIT_FILE, backup)
        print(f"退避: ok（{backup}）")
        os.replace(file, UNIT_FILE)
    return None


def main() -> int:
    """前提確認・計画・適用の順に実行する。"""
    args = sys.argv[1:]
    if args not in ([], ["--dry-run"]):
        return fail("前提確認", f"使用できない引数です: {args}")
    dry_run = bool(args)
    # 前提確認
    try:
        before = UNIT_FILE.read_text(encoding="utf-8")
        wait = shutdown_wait_sec()
        # サーバーの再起動で変わるため、応答を確認した後に取得する
        pid = unit_property("MainPID")
    except READ_ERRORS as error:
        return fail("前提確認", error)
    # 変更前か適用済みの値の行が 1 つのみある場合に限り、書き換える
    values = TIMEOUT_LINE.findall(before)
    if before.count("TimeoutStopSec") != 1 or values not in (
        [str(OLD_STOP_SEC)],
        [str(NEW_STOP_SEC)],
    ):
        return fail(
            "前提確認",
            f"TimeoutStopSec が {OLD_STOP_SEC} か {NEW_STOP_SEC} の 1 行ではありません: {values}",
        )
    problem = wait_problem(wait)
    if problem is not None:
        # 変更前のコードで動いている: マージの後の再起動で満たされる
        if not dry_run:
            return fail("前提確認", problem)
        print(
            f"サーバーが返却する停止の待ちの上限: missing（{wait} 秒。変更前のコードで稼働中。"
            f"変更後の {NEW_WAIT_SEC:g} 秒で計画する）"
        )
    print("前提確認: ok")
    # 計画
    after = TIMEOUT_LINE.sub(f"TimeoutStopSec={NEW_STOP_SEC}", before)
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
        print(f"unit の読み込み: {'changed' if changed or loaded != NEW_STOP_SEC else 'skipped'}")
        return 0
    # 適用（一時ファイルを検証し、退避してから置き換える）
    if changed:
        try:
            problem = replace_unit(after)
        except READ_ERRORS as error:
            return fail("unit の書き換え", error)
        if problem is not None:
            return fail("検証", problem)
    print(f"unit の書き換え: {'changed' if changed else 'skipped'}")
    if not changed and loaded == NEW_STOP_SEC:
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
