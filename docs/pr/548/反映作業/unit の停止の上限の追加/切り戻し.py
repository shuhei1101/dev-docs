"""実行スクリプトが追加した `TimeoutStopSec` を、退避した unit の内容に戻して読み込ませる。"""

from __future__ import annotations

import re
import sys

sys.dont_write_bytecode = True

from unit_timeout import READ_ERRORS, TIMEOUT_LINE, UNIT_FILE, fail, systemctl

BACKUP_NAME = re.compile(re.escape(UNIT_FILE.name) + r"\.bak-\d{8}-\d{6}-pr548")


def main() -> int:
    """`TimeoutStopSec` の行のみを、退避したファイルの状態に戻す。"""
    current = UNIT_FILE.read_text(encoding="utf-8")
    # 自分の作業 PR のバックアップのうち、追加の前の内容（行が無い）を持つ最新のものを選ぶ
    backups = sorted(
        path
        for path in UNIT_FILE.parent.iterdir()
        if BACKUP_NAME.fullmatch(path.name)
        and not TIMEOUT_LINE.search(path.read_text(encoding="utf-8"))
    )
    if not backups:
        return fail("退避したファイル", f"{UNIT_FILE.parent} に該当するファイルがありません")
    print(f"退避したファイル: ok（{backups[-1]}）")
    if not TIMEOUT_LINE.search(current):
        print("unit の書き戻し: skipped")
        return 0
    # 他の行の変更を残すため、追加した行のみを除く
    kept = [
        line
        for line in current.splitlines(keepends=True)
        if not TIMEOUT_LINE.fullmatch(line.rstrip("\n"))
    ]
    UNIT_FILE.write_text("".join(kept), encoding="utf-8")
    print("unit の書き戻し: changed")
    try:
        systemctl("daemon-reload")
    except READ_ERRORS as error:
        return fail("unit の読み込み", error)
    print("unit の読み込み: changed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
