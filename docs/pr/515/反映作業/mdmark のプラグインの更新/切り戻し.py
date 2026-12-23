"""実行スクリプトが退避した行で、プラグイン mdmark のインストールの記録を更新の前に戻す。"""

import json
import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True

from common import BACKUP, INSTALLED, PLUGIN  # noqa: E402


def main() -> int:
    """退避した行と同じスコープの行のみを戻す。"""
    try:
        saved = json.loads(BACKUP.read_text(encoding="utf-8"))
        data = json.loads(INSTALLED.read_text(encoding="utf-8"))
        # 前のバージョンのファイルは、プラグインのキャッシュに残っている場合のみ戻せる
        missing = [e["installPath"] for e in saved if not Path(e["installPath"]).is_dir()]
        if missing:
            raise FileNotFoundError(f"前のバージョンのキャッシュがありません: {missing}")
        old = {(e["scope"], e.get("projectPath")): e for e in saved}
        data["plugins"][PLUGIN] = [
            old.get((e["scope"], e.get("projectPath")), e) for e in data["plugins"][PLUGIN]
        ]
        new = INSTALLED.with_name(f"{INSTALLED.name}.reflection-515")
        new.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(new, INSTALLED)
    except (OSError, ValueError, KeyError) as error:
        print("インストールの記録の書き戻し: failed")
        print(error)
        return 1
    print(f"インストールの記録の書き戻し: changed（{len(saved)} 件）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
