"""プラグイン mdmark の全てのスコープと常駐の MCP サーバーが、v0.17.0 以降で動作しているかを確認する。"""

import sys

sys.dont_write_bytecode = True

from common import TAG, entries, includes_tag, label, server_problems  # noqa: E402


def main() -> int:
    """プラグインの commit と、実行中の常駐を観測する。"""
    failed = False
    try:
        for entry in entries():
            passed = includes_tag(entry["gitCommitSha"])
            failed = failed or not passed
            result = "ok" if passed else "failed"
            print(f"プラグイン（{label(entry)}）: {result}（{entry['gitCommitSha'][:12]}）")
    except RuntimeError as error:
        print("プラグイン: failed")
        print(error)
        failed = True
    try:
        problems = server_problems()
    except (OSError, RuntimeError, ValueError) as error:
        problems = [str(error)]
    if problems:
        print("常駐の MCP サーバー: failed")
        print("\n".join(problems))
        return 1
    print(f"常駐の MCP サーバー: ok（{TAG} 以降）")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
