"""端末の設定と稼働中の常駐サーバーが v0.17.2 以降であることを読み取りで確認する。"""

import sys

sys.dont_write_bytecode = True

from common import (  # noqa: E402
    TARGET,
    UNIT,
    parse_version,
    running_version,
    settings_version,
    unit_state,
)


def main() -> int:
    """観測した値を出力し、全て満たせば 0 を返却する。"""
    failed = False
    checks = {
        "端末の設定の version": (settings_version, lambda v: parse_version(v) >= TARGET),
        f"unit {UNIT}": (unit_state, lambda v: v == "active"),
        "常駐サーバーのバージョン": (running_version, lambda v: parse_version(v) >= TARGET),
    }
    for name, (observe, satisfied) in checks.items():
        try:
            value = observe()
            passed = satisfied(value)
        except (OSError, RuntimeError) as error:
            value, passed = str(error), False
        print(f"{name}: {'ok' if passed else 'failed'}（{value}）")
        failed = failed or not passed
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
