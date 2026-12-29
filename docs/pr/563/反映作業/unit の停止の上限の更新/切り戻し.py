"""実行スクリプトが変更した `TimeoutStopSec` を、退避した unit の値に戻して読み込ませる。"""

from __future__ import annotations

import re
import sys

sys.dont_write_bytecode = True

from unit_timeout import (
    NEW_STOP_SEC,
    OLD_STOP_SEC,
    READ_ERRORS,
    TIMEOUT_LINE,
    UNIT_FILE,
    fail,
    systemctl,
)

BACKUP_NAME = re.compile(re.escape(UNIT_FILE.name) + r"\.bak-\d{8}-\d{6}-pr563")


def restore() -> int:
    """`TimeoutStopSec` の値のみを、退避したファイルの値に戻す。"""
    current = UNIT_FILE.read_text(encoding="utf-8")
    # 自分の作業 PR のバックアップのうち、変更前の値を持つ最新のものを選ぶ
    backups = sorted(
        path
        for path in UNIT_FILE.parent.iterdir()
        if BACKUP_NAME.fullmatch(path.name)
        and TIMEOUT_LINE.findall(path.read_text(encoding="utf-8")) == [str(OLD_STOP_SEC)]
    )
    if not backups:
        return fail("退避したファイル", f"{UNIT_FILE.parent} に該当するファイルがありません")
    print(f"退避したファイル: ok（{backups[-1]}）")
    values = TIMEOUT_LINE.findall(current)
    if values not in ([str(OLD_STOP_SEC)], [str(NEW_STOP_SEC)]):
        return fail(
            "unit の書き戻し", f"TimeoutStopSec が、変更前か変更後の値ではありません: {values}"
        )
    changed = values == [str(NEW_STOP_SEC)]
    if changed:
        # 他の行の変更を残すため、変更した値のみを戻す
        restored = TIMEOUT_LINE.sub(f"TimeoutStopSec={OLD_STOP_SEC}", current)
        UNIT_FILE.write_text(restored, encoding="utf-8")
    print(f"unit の書き戻し: {'changed' if changed else 'skipped'}")
    try:
        systemctl("daemon-reload")
    except READ_ERRORS as error:
        return fail("unit の読み込み", error)
    print("unit の読み込み: changed")
    return 0


def main() -> int:
    """切り戻し、ファイルの読み書きの失敗も結果の行にする。"""
    try:
        return restore()
    except READ_ERRORS as error:
        return fail("unit の書き戻し", error)


if __name__ == "__main__":
    sys.exit(main())
