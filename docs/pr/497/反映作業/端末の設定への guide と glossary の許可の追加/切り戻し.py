"""配信元 dev-docs の行の write_api_kinds を、変更の前の種類へ戻す。"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import common  # noqa: E402


def plan(kinds: list[str]) -> list[str]:
    """追加した種類を除き、削除した種類を戻した write_api_kinds を返却する。"""
    return common.swap(kinds, add=common.REMOVED, remove=common.ADDED)


def main() -> int:
    """変更の前の種類を送信する。"""
    step = "直コミットできる種類の戻し"
    try:
        version, row = common.fetch()
        current = common.write_api_kinds(row)
        if plan(current) == current:
            print(f"{step}: skipped")
            return 0
        common.apply_kinds(version, row, plan)
    except RuntimeError as error:
        return common.fail(step, error)
    print(f"{step}: changed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
