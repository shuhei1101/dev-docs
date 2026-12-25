"""端末の設定を v0.17.2 に合わせ、mdmark の MCP の常駐サーバーを再起動する。"""

import sys

sys.dont_write_bytecode = True

from common import (  # noqa: E402
    CLI_TIMEOUT_SECONDS,
    PREVIOUS_VERSION,
    ROLLBACK_DROP_IN,
    TARGET,
    TARGET_CLI,
    UNIT,
    NotRunningError,
    backup_settings,
    parse_version,
    restart_and_wait,
    run,
    running_version,
    settings_version,
)


def update_settings(*, dry_run: bool) -> None:
    """端末の設定の version が v0.17.2 より前なら、バックアップを取って CLI で合わせる。"""
    before = settings_version()
    if parse_version(before) >= TARGET:
        print(f"端末の設定の更新: skipped（{before}）")
        return
    command = ["npx", "-y", TARGET_CLI, "upgrade", "--settings"]
    if dry_run:
        plan = run([*command, "--plan"], CLI_TIMEOUT_SECONDS).stdout
        # 変更履歴の行を除き、手順とバージョンの行のみを出す
        print("\n".join(line for line in plan.splitlines() if " #" not in line))
        print(f"端末の設定の更新: changed（{before} → v0.17.2）")
        return
    print(f"バックアップ: ok（{backup_settings()}）")
    _ = run([*command, "--yes"], CLI_TIMEOUT_SECONDS)
    after = settings_version()
    if parse_version(after) < TARGET:
        message = f"更新した後の version が {after} です"
        raise RuntimeError(message)
    print(f"端末の設定の更新: changed（{before} → {after}）")


def current_version() -> str | None:
    """稼働中のバージョンを返却する。待ち受けていない場合は None。"""
    try:
        return running_version()
    except NotRunningError:
        return None


def restart(before: str | None, *, dry_run: bool) -> None:
    """停止中か、稼働中のプロセスが v0.17.2 より前のコードなら、unit を起動し直す。"""
    if before is not None and parse_version(before) >= TARGET:
        print(f"常駐サーバーの再起動: skipped（稼働中 {before}）")
        return
    state = "停止中" if before is None else f"稼働中 {before} は更新前"
    if dry_run:
        print(f"systemctl --user restart {UNIT}")
        print(f"常駐サーバーの再起動: changed（{state}）")
        return
    # 切り戻しで追加した上書きがあれば、削除して既定の起動に戻す
    ROLLBACK_DROP_IN.unlink(missing_ok=True)
    after = restart_and_wait()
    if parse_version(after) < TARGET:
        message = f"再起動した後のバージョンが {after} です"
        raise RuntimeError(message)
    print(f"常駐サーバーの再起動: changed（{before or '停止中'} → {after}）")


def main(argv: list[str]) -> int:
    """前提確認の後に、設定の更新と再起動を別々に判定して適用する。"""
    if argv not in ([], ["--dry-run"]):
        print(f"前提確認: failed\n受け付けない引数: {argv}")
        return 1
    dry_run = bool(argv)
    try:
        before = current_version()
        # 切り戻しは決めた前のバージョンを起動するため、違うバージョンが稼働中なら止める
        if before is not None and before != PREVIOUS_VERSION and parse_version(before) < TARGET:
            print("前提確認: failed")
            print(f"稼働中のバージョンが想定（{PREVIOUS_VERSION}）と違います: {before}")
            return 1
        _ = settings_version()
    except (OSError, RuntimeError) as error:
        print(f"前提確認: failed\n{error}")
        return 1
    print("前提確認: ok")
    try:
        update_settings(dry_run=dry_run)
    except (OSError, RuntimeError) as error:
        print(f"端末の設定の更新: failed\n{error}")
        return 1
    try:
        restart(before, dry_run=dry_run)
    except (OSError, RuntimeError) as error:
        print(f"常駐サーバーの再起動: failed\n{error}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
