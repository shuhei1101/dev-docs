"""develop の依存の更新と共有 Git フックの再生成の対象と、状態の判定。"""

import json
import subprocess
from pathlib import Path

DEVELOP = Path("/home/shuhei2441/repo/dev-docs/.claude/worktrees/develop")
HOOK = Path("/home/shuhei2441/repo/dev-docs/.git/hooks/pre-commit")
COMMAND = (
    "sh -c '[ ! -x node_modules/.bin/lefthook ] || exec node_modules/.bin/lefthook $0 $1; "
    "git diff --cached --quiet -- frontend mdmark-version.ini package-lock.json || "
    "{ echo npm ci を実行してから commit してください >&2; exit 1; }'"
)
# npm ci の終了を待つ上限（秒）。完了待ちの下限の 10 分は、スクリプト全体の待ちの上限 600 秒に収まらないため、
# 600 秒から、ほかの処理の時間（10 秒未満）の余裕を除いた値にする。npm ci の実測は 30 秒未満
INSTALL_TIMEOUT = 540
# npm のバージョンの出力を待つ上限（秒）。実測（1 秒未満）の 10 倍と、10 秒の長い方
VERSION_TIMEOUT = 10
# npm のレジストリの応答を待つ上限（秒）。実測が 1,000 回に満たないため、外部の応答待ちの下限値にする
REGISTRY_TIMEOUT = 60


def config_error() -> str | None:
    """develop の設定が反映の前提を満たさない場合に、理由を返す。"""
    # 変更後の lefthook.yml が develop の worktree に入っているか
    config = DEVELOP / "lefthook.yml"
    if not config.is_file():
        return f"{config} が無い"
    if f"lefthook: {COMMAND}" not in config.read_text(encoding="utf-8").splitlines():
        return f"{config} の lefthook に、期待するコマンドが無い"
    return None


def dependency_differences() -> list[str]:
    """package-lock.json と、node_modules の実物のバージョンが異なる依存を返す。"""
    lock = json.loads((DEVELOP / "package-lock.json").read_text(encoding="utf-8"))
    differences: list[str] = []
    for path, entry in lock["packages"].items():
        # 空のパスはリポジトリ自身を表すため、比較しない
        if not path:
            continue
        manifest = DEVELOP / path / "package.json"
        # 実物があるか
        if manifest.is_file():
            # ある: バージョンを比較する
            actual = json.loads(manifest.read_text(encoding="utf-8")).get("version")
            if actual != entry.get("version"):
                differences.append(f"{path}: {actual}（期待 {entry.get('version')}）")
        elif not entry.get("optional"):
            # 無く、任意の依存でもない: 欠落として扱う（任意の依存は、対象外の OS ではインストールされない）
            differences.append(f"{path}: 無い（期待 {entry.get('version')}）")
    return differences


def hook_state() -> tuple[str, str]:
    """共有フックの状態（applied / before / unknown）と、観測した値を返す。"""
    # フックが無い場合も、再生成の対象にする
    if not HOOK.is_file():
        return "before", "フックが無い"
    text = HOOK.read_text(encoding="utf-8")
    # lefthook 以外が作成したフックは上書きしない
    if "call_lefthook()" not in text:
        return "unknown", "lefthook が生成したフックではない"
    command = text.find(f'test -n "{COMMAND}"')
    lookup = text.find("lefthook -h")
    # コマンドの有無と、探索（lefthook -h）との前後で状態を決める
    if command == -1:
        return "before", "指定したコマンドが無い"
    if lookup != -1 and lookup < command:
        return "unknown", "指定したコマンドが、実行ファイルの探索より後にある"
    return "applied", "指定したコマンドが、実行ファイルの探索より前にある"


def run_npm(*args: str, timeout: int) -> tuple[bool, str]:
    """develop の worktree で npm を実行し、成否と出力を返す。"""
    command = ["npm", *args]
    try:
        result = subprocess.run(
            command, cwd=DEVELOP, capture_output=True, text=True, timeout=timeout, check=False
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        return False, f"$ {' '.join(command)}\n{type(error).__name__}: {error}"
    output = (result.stdout + result.stderr).strip()
    if result.returncode != 0:
        return False, f"$ {' '.join(command)}\n終了コード {result.returncode}\n{output}"
    return True, output


def summarize(differences: list[str]) -> str:
    """異なる依存の件数と、先頭の 5 件を 1 行にする。"""
    return f"{len(differences)} 件。{'、'.join(differences[:5])}"
