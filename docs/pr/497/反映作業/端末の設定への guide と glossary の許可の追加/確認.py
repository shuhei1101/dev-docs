"""配信元 dev-docs で、guide と glossary を直コミットできるかを観測する。"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import common  # noqa: E402


def main() -> int:
    """観測した値を出し、どれかが合わなければ 1 を返却する。"""
    try:
        _, row = common.fetch()
    except RuntimeError as error:
        return common.fail("端末の設定の API", error)
    kinds = common.write_api_kinds(row)
    checks = {
        **{f"writeApiKinds の {kind}": kind in kinds for kind in common.ADDED},
        **{f"writeApiKinds に無い {kind}": kind not in kinds for kind in common.REMOVED},
        f"{common.TARGET} の状態（{row.get('status')}）": row.get("status") == "serving",
    }
    for name, passed in checks.items():
        print(f"{name}: {'ok' if passed else 'failed'}")
    if not all(checks.values()):
        return 1
    try:
        print(f"手順書の直コミットの dryRun: ok（{common.try_commit()!r}）")
    except (RuntimeError, KeyError) as error:
        return common.fail("手順書の直コミットの dryRun", error)
    return 0


if __name__ == "__main__":
    sys.exit(main())
