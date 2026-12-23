"""配信元 dev-docs の行の write_api_kinds に guide と glossary を追加し、files_guide を削除する。"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import common  # noqa: E402


def plan(kinds: list[str]) -> list[str]:
    """適用した後の write_api_kinds を返却する。"""
    return common.swap(kinds, add=common.ADDED, remove=common.REMOVED)


def main(argv: list[str]) -> int:
    """前提確認 → 計画 → 適用の順に進める。"""
    # 前提確認: 引数は無しか --dry-run だけ。マージした変更が develop の worktree に入っている
    if argv not in ([], ["--dry-run"]):
        return common.fail("前提確認", f"受け付けない引数です: {argv}")
    try:
        if missing := common.missing_config_kinds():
            return common.fail(
                "前提確認", f"{common.CONFIG} の direct_commit.kinds に {missing} がありません"
            )
        version, row = common.fetch()
    except (RuntimeError, OSError) as error:
        return common.fail("前提確認", error)
    print("前提確認: ok")

    # 計画: 送信する write_api_kinds
    step = "直コミットできる種類の変更"
    current = common.write_api_kinds(row)
    planned = plan(current)
    if planned == current:
        print(f"{step}: skipped")
        return 0
    print(f"追加する種類: {[kind for kind in planned if kind not in current]}")
    print(f"削除する種類: {[kind for kind in current if kind not in planned]}")
    if argv:
        print(f"{step}: changed")
        return 0

    # 適用: バックアップを取り、1 行の変更で送信して、その行の配信元を再読み込みさせる
    try:
        print(f"端末の設定のバックアップ: changed（{common.backup_settings()}）")
        common.apply_kinds(version, row, plan)
    except (RuntimeError, OSError) as error:
        return common.fail(step, error)
    print(f"{step}: changed")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
