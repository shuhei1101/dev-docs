"""配信元の設定と端末の設定の API に、読み取りだけでつながるかを確認する。"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import common  # noqa: E402


def main() -> int:
    """対象ごとに 1 行の結果を出し、`failed` があれば 1 を返却する。"""
    failed = 0
    for path in (common.CONFIG, common.SETTINGS):
        if path.is_file():
            print(f"{path.name}: ok")
        else:
            failed |= common.fail(path.name, f"{path} がありません")
    try:
        _, row = common.fetch()
        print(f"端末の設定の API: ok（{common.TARGET} は {row.get('status')}）")
    except RuntimeError as error:
        failed |= common.fail("端末の設定の API", error)
    return failed


if __name__ == "__main__":
    sys.exit(main())
