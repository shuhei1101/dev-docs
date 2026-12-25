"""プラグイン mdmark の全てのスコープの commit が v0.17.2 を含むかを確認する。"""

import sys

sys.dont_write_bytecode = True

from common import entries, label, outdated  # noqa: E402


def main() -> int:
    """スコープごとに commit を観測する。"""
    try:
        rows = entries()
        old = outdated(rows)
    except RuntimeError as error:
        print(f"プラグイン: failed\n{error}")
        return 1
    for row in rows:
        result = "failed" if row in old else "ok"
        print(f"プラグイン（{label(row)}）: {result}（{row['gitCommitSha'][:12]}）")
    return 1 if old else 0


if __name__ == "__main__":
    sys.exit(main())
