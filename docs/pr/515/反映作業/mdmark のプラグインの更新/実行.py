"""commit が v0.17.0 を含まないスコープのプラグイン mdmark を更新する。"""

import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True

from common import BACKUP, PLUGIN, TAG, entries, includes_tag, label, run  # noqa: E402


def main(argv: list[str]) -> int:
    """前提確認・計画・適用の順に進める。`--dry-run` は計画で終える。"""
    if argv not in ([], ["--dry-run"]):
        print("前提確認: failed")
        print(f"受け付けない引数です: {argv}")
        return 1
    try:
        run("claude", "--version")
        plan = [(entry, includes_tag(entry["gitCommitSha"])) for entry in entries()]
    except RuntimeError as error:
        print("前提確認: failed")
        print(error)
        return 1
    print("前提確認: ok")

    # 計画: 更新が要るスコープ
    for entry, current in plan:
        state = f"{TAG} 以降" if current else f"{TAG} より前"
        print(f"{label(entry)}: {entry['gitCommitSha'][:12]}（{state}）")
    targets = [entry for entry, current in plan if not current]
    if not targets:
        print("プラグインの更新: skipped")
        return 0
    if argv:
        print(f"プラグインの更新: changed（{len(targets)} 件）")
        return 0

    # 適用: 対象の行のバックアップ → マーケットプレイスの更新 → スコープごとの更新
    try:
        BACKUP.parent.mkdir(parents=True, exist_ok=True)
        if not BACKUP.exists():
            BACKUP.write_text(json.dumps(targets, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"バックアップ: ok（{BACKUP}）")
        run("claude", "plugin", "marketplace", "update", PLUGIN.partition("@")[2])
        for entry in targets:
            # プロジェクトスコープの更新は、対象のフォルダで実行する
            folder = Path(entry["projectPath"]) if entry.get("projectPath") else Path.home()
            run("claude", "plugin", "update", PLUGIN, "--scope", entry["scope"], cwd=folder)
            print(f"プラグインの更新（{label(entry)}）: changed")
    except (OSError, RuntimeError) as error:
        print("プラグインの更新: failed")
        print(error)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
