"""プラグインの記録・GitHub・claude のコマンド・常駐の MCP サーバーを読み取れるかを確認する。"""

import sys

sys.dont_write_bytecode = True

from common import PORT, SERVICE, TAG, entries, github, run  # noqa: E402


def main() -> int:
    """対象ごとに結果を 1 行出力する。"""
    checks = {
        "プラグインの記録": lambda: f"{len(entries())} 件",
        "mdmark のタグ": lambda: github(f"commits/{TAG}", ".sha"),
        "claude のコマンド": lambda: run("claude", "--version"),
        "常駐の MCP サーバー": lambda: run("systemctl", "--user", "is-active", SERVICE),
        "ポート": lambda: run("ss", "-Hltn", f"sport = :{PORT}") or "待ち受けなし",
    }
    failed = False
    for step, check in checks.items():
        try:
            print(f"{step}: ok（{check()}）")
        except RuntimeError as error:
            print(f"{step}: failed")
            print(error)
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
