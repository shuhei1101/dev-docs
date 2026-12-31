"""共有 Git フックの再生成の対象と、状態の判定。"""

import subprocess
from pathlib import Path

DEVELOP = Path("/home/shuhei2441/repo/dev-docs/.claude/worktrees/develop")
HOOK = Path("/home/shuhei2441/repo/dev-docs/.git/hooks/pre-commit")
LEFTHOOK = DEVELOP / "node_modules/.bin/lefthook"
VERSION = "2.2.2"
COMMAND = (
    "sh -c '[ ! -x node_modules/.bin/lefthook ] || exec node_modules/.bin/lefthook $0 $1; "
    "git diff --cached --quiet -- frontend mdmark-version.ini || "
    "{ echo npm ci を実行してから commit してください >&2; exit 1; }'"
)
# lefthook の終了を待つ上限（秒）。実測の最大値（1 秒未満）の 10 倍と、10 秒の長い方
TIMEOUT = 10


def config_error() -> str | None:
    """develop の設定が再生成の前提を満たさない場合に、理由を返す。"""
    # 変更後の lefthook.yml が develop の worktree に入っているか
    config = DEVELOP / "lefthook.yml"
    if not config.is_file():
        return f"{config} が無い"
    if f"lefthook: {COMMAND}" not in config.read_text(encoding="utf-8").splitlines():
        return f"{config} の lefthook に、期待するコマンドが無い"
    return None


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


def run_lefthook(*args: str) -> tuple[bool, str]:
    """develop の worktree で lefthook を実行し、成否と出力を返す。"""
    command = [str(LEFTHOOK), *args]
    try:
        result = subprocess.run(
            command, cwd=DEVELOP, capture_output=True, text=True, timeout=TIMEOUT, check=False
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        return False, f"$ {' '.join(command)}\n{type(error).__name__}: {error}"
    output = (result.stdout + result.stderr).strip()
    if result.returncode != 0:
        return False, f"$ {' '.join(command)}\n終了コード {result.returncode}\n{output}"
    return True, output


def version_error() -> str | None:
    """develop の lefthook が起動しないか、確認済みのバージョンでない場合に、理由を返す。"""
    ok, output = run_lefthook("version")
    # 起動しない場合は、実行したコマンドと出力を理由にする
    if not ok:
        return output
    # 動作を確認したバージョン以外では、再生成しない
    if output.split()[0] != VERSION:
        return f"lefthook が {VERSION} でない（{output}）"
    return None
