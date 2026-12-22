"""配信元の設定・端末の設定の API・稼働中の project-index のコードを、読み取りだけで確認する。"""

import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import common  # noqa: E402


def main() -> int:
    """対象ごとに 1 行の結果を出し、`failed` があれば 1 を返却する。"""
    failed = 0
    # 配信元の設定のファイル
    if common.CONFIG.is_file():
        print("配信元の設定のファイル: ok")
    else:
        failed |= common.fail("配信元の設定のファイル", f"{common.CONFIG} がありません")
    # 端末の設定の API と対象の行
    try:
        common.fetch()
        print("端末の設定の API: ok")
    except RuntimeError as error:
        failed |= common.fail("端末の設定の API", str(error))
    # 稼働中の project-index が、ID のキーを持たないエントリの追加に対応したコードか
    try:
        print(f"稼働中の project-index のコード: ok（{common.check_server_commit()}）")
    except (RuntimeError, OSError, subprocess.TimeoutExpired) as error:
        failed |= common.fail("稼働中の project-index のコード", str(error))
    return failed


if __name__ == "__main__":
    sys.exit(main())
