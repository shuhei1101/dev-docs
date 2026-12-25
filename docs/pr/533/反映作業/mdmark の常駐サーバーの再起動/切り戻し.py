"""端末の設定の version をバックアップの値へ戻し、再起動の前のバージョンで常駐サーバーを起動する。"""

import sys

sys.dont_write_bytecode = True

from common import (  # noqa: E402
    PREVIOUS_CLI,
    PREVIOUS_VERSION,
    ROLLBACK_DROP_IN,
    SETTINGS,
    TARGET,
    VERSION_LINE,
    latest_backup,
    parse_version,
    restart_and_wait,
    settings_version,
)

DROP_IN = f"""[Service]
ExecStart=
ExecStart=/bin/sh -c 'npx -y {PREVIOUS_CLI} serve'
"""


def restore_settings() -> None:
    """実行スクリプトが変更した version のみを、バックアップの値へ戻す。"""
    current = settings_version()
    # 既に前のバージョンか
    if parse_version(current) < TARGET:
        # 前のバージョン: 戻すものが無い
        print(f"端末の設定の書き戻し: skipped（{current}）")
        return
    backup = latest_backup()
    # この作業で設定を更新したか
    if backup is None:
        # 更新していない（ほかの配布先が適用済み）か、消えている: 別のバックアップで代用しない
        message = "この作業のバックアップがありません。端末の設定は変更していません"
        raise RuntimeError(message)
    before = settings_version(backup)
    text = VERSION_LINE.sub(f"version: {before}", SETTINGS.read_text(encoding="utf-8"), count=1)
    _ = SETTINGS.write_text(text, encoding="utf-8")
    print(f"端末の設定の書き戻し: changed（{current} → {before}。{backup}）")


def main() -> int:
    """設定を戻し、unit の起動するバージョンを上書きして再起動する。"""
    failed = False
    try:
        restore_settings()
    except (OSError, RuntimeError) as error:
        # 設定を戻せない場合も、常駐サーバーは前のバージョンで起動する
        print(f"端末の設定の書き戻し: failed\n{error}")
        failed = True
    try:
        ROLLBACK_DROP_IN.parent.mkdir(parents=True, exist_ok=True)
        _ = ROLLBACK_DROP_IN.write_text(DROP_IN, encoding="utf-8")
        version = restart_and_wait()
    except (OSError, RuntimeError) as error:
        print(f"前のバージョンの起動: failed\n{error}")
        return 1
    if version != PREVIOUS_VERSION:
        print(f"前のバージョンの起動: failed\n稼働中のバージョンが {version} です")
        return 1
    print(f"前のバージョンの起動: changed（{version}）")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
