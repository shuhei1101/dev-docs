"""実行スクリプトが更新したスコープの行のみを、バックアップから更新の前へ戻す。"""

import json
import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True

from common import INSTALLED, PLUGIN, key, label, latest_backup  # noqa: E402


def main() -> int:
    """更新前の行を持つバックアップを選び、同じスコープの行を戻す。"""
    try:
        found = latest_backup()
        if found is None:
            print("バックアップ: failed\nこの作業の、更新前の行を持つバックアップがありません")
            return 1
        backup, old = found
        print(f"バックアップ: ok（{backup}）")
        # 前のバージョンのファイルは、プラグインのキャッシュに残っている場合のみ戻せる
        missing = [row["installPath"] for row in old if not Path(row["installPath"]).is_dir()]
        if missing:
            print(f"インストールの記録の書き戻し: failed\nキャッシュがありません: {missing}")
            return 1
        data = json.loads(INSTALLED.read_text(encoding="utf-8"))
        previous = {key(row): row for row in old}
        rows = data["plugins"][PLUGIN]
        data["plugins"][PLUGIN] = [previous.get(key(row), row) for row in rows]
        if data["plugins"][PLUGIN] == rows:
            print("インストールの記録の書き戻し: skipped")
            return 0
        new = INSTALLED.with_name(f"{INSTALLED.name}.reflection-533")
        new.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(new, INSTALLED)
    except (OSError, ValueError, KeyError, RuntimeError) as error:
        print(f"インストールの記録の書き戻し: failed\n{error}")
        return 1
    print(f"インストールの記録の書き戻し: changed（{'、'.join(label(row) for row in old)}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
