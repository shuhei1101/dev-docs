"""再起動の対象を読み取りで確認し、起動する各バージョンの CLI を npx のキャッシュへ取得する。"""

import sys

sys.dont_write_bytecode = True

from collections.abc import Callable  # noqa: E402
from concurrent.futures import ThreadPoolExecutor  # noqa: E402

from common import (  # noqa: E402
    FETCH_TIMEOUT_SECONDS,
    PREVIOUS_CLI,
    PREVIOUS_VERSION,
    TARGET_CLI,
    UNIT,
    UNIT_CLI,
    NotRunningError,
    run,
    running_version,
    settings_version,
    unit_state,
)


def server_version() -> str:
    """稼働中のバージョンを返却する。停止中は実行で起動するため、失敗にしない。"""
    try:
        return running_version()
    except NotRunningError:
        return "停止中"


def fetch(cli: str) -> str:
    """CLI を npx のキャッシュへ取得し、バージョンを返却する。"""
    return run(["npx", "-y", cli, "--version"], FETCH_TIMEOUT_SECONDS).stdout.strip()


def previous() -> str:
    """切り戻しで起動する CLI を取得し、再起動の前に稼働しているバージョンと一致するかを確認する。"""
    version = fetch(PREVIOUS_CLI)
    if version != PREVIOUS_VERSION:
        message = f"バージョンが {version} です（想定は {PREVIOUS_VERSION}）"
        raise RuntimeError(message)
    return version


def main() -> int:
    """対象ごとに読み取り、結果の行を出力する。"""
    checks: dict[str, Callable[[], str]] = {
        "端末の設定": settings_version,
        f"unit {UNIT}": unit_state,
        "常駐サーバー": server_version,
        "v0.17.2 の CLI": lambda: fetch(TARGET_CLI),
        "unit が起動する CLI": lambda: fetch(UNIT_CLI),
        "前のバージョンの CLI": previous,
    }
    failed = False
    # 取得の待ちを重ねないよう、並列で確認する
    with ThreadPoolExecutor(max_workers=len(checks)) as executor:
        futures = {name: executor.submit(check) for name, check in checks.items()}
        for name, future in futures.items():
            try:
                print(f"{name}: ok（{future.result()}）")
            except (OSError, RuntimeError) as error:
                print(f"{name}: failed\n{error}")
                failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
