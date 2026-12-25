"""commit が v0.17.2 を含まないスコープのプラグイン mdmark を更新する。"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True

from common import (  # noqa: E402
    MARKETPLACE_TIMEOUT,
    PLUGIN,
    TAG,
    UPDATE_TIMEOUT,
    VERSION_TIMEOUT,
    backup_installed,
    entries,
    label,
    outdated,
    run,
)


def main(argv: list[str]) -> int:
    """前提確認・計画・適用の順に進める。`--dry-run` は計画で終える。"""
    if argv not in ([], ["--dry-run"]):
        print(f"前提確認: failed\n受け付けない引数: {argv}")
        return 1
    try:
        run("claude", "--version", timeout=VERSION_TIMEOUT)
        rows = entries()
        targets = outdated(rows)
    except RuntimeError as error:
        print(f"前提確認: failed\n{error}")
        return 1
    print("前提確認: ok")

    # 計画: 更新が要るスコープ
    for row in rows:
        state = f"{TAG} より前" if row in targets else f"{TAG} 以降"
        print(f"{label(row)}: {row['gitCommitSha'][:12]}（{state}）")
    if not targets:
        print("プラグインの更新: skipped")
        return 0
    if argv:
        print(f"プラグインの更新: changed（{len(targets)} 件）")
        return 0

    # 適用: 記録のバックアップ → マーケットプレイスの更新 → スコープごとの更新
    try:
        print(f"バックアップ: ok（{backup_installed()}）")
        run(
            "claude",
            "plugin",
            "marketplace",
            "update",
            PLUGIN.partition("@")[2],
            timeout=MARKETPLACE_TIMEOUT,
        )
        for row in targets:
            # プロジェクトスコープの更新は、対象のフォルダで実行する
            folder = Path(row["projectPath"]) if row.get("projectPath") else Path.home()
            run(
                "claude",
                "plugin",
                "update",
                PLUGIN,
                "--scope",
                row["scope"],
                cwd=folder,
                timeout=UPDATE_TIMEOUT,
            )
            print(f"プラグインの更新（{label(row)}）: changed")
    except (OSError, RuntimeError) as error:
        print(f"プラグインの更新: failed\n{error}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
