"""プラグインの記録・GitHub・claude のコマンドを読み取れるかを確認する。"""

import sys

sys.dont_write_bytecode = True

from common import TAG, VERSION_TIMEOUT, entries, github, run  # noqa: E402


def main() -> int:
    """対象ごとに結果を 1 行出力する。"""
    checks = {
        "プラグインの記録": lambda: f"{len(entries())} 件",
        "mdmark のタグ": lambda: github(f"commits/{TAG}", ".sha"),
        "claude のコマンド": lambda: run("claude", "--version", timeout=VERSION_TIMEOUT),
    }
    failed = False
    for step, check in checks.items():
        try:
            print(f"{step}: ok（{check()}）")
        except RuntimeError as error:
            print(f"{step}: failed\n{error}")
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
