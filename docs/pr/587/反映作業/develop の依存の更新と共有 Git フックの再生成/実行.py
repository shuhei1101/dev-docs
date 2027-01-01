"""develop の worktree で npm ci を実行し、依存の更新と共有の pre-commit フックの再生成を行う。"""

import sys

sys.dont_write_bytecode = True

from common import (
    COMMAND,
    DEVELOP,
    HOOK,
    INSTALL_TIMEOUT,
    config_error,
    dependency_differences,
    hook_state,
    run_npm,
    summarize,
)


def stop(step: str, reason: str) -> None:
    """失敗の行を出して終える。"""
    print(f"{step}: failed（{reason}）", flush=True)
    sys.exit(1)


# 前提確認
args = sys.argv[1:]
if args not in ([], ["--dry-run"]):
    stop("前提確認", f"受け付けない引数: {args}")
if error := config_error():
    stop("前提確認", error)
state, observed = hook_state()
if state == "unknown":
    stop("前提確認", observed)
print("前提確認: ok", flush=True)

# 計画（--dry-run もここを通る）
differences = dependency_differences()
if not differences and state == "applied":
    # 依存もフックも適用済み: 何もしない
    print(f"依存の更新とフックの再生成: skipped（依存が一致し、{observed}）", flush=True)
    sys.exit(0)
print(f"対象: {DEVELOP / 'node_modules'}（異なる依存 {summarize(differences)}）", flush=True)
print(f"対象: {HOOK}（{observed}）\nフックが持つコマンド: {COMMAND}", flush=True)
if args == ["--dry-run"]:
    # 計画まで出して、何も変更せずに終える
    print("依存の更新とフックの再生成: changed", flush=True)
    sys.exit(0)

# 適用（npm ci の prepare が lefthook install を実行する）
ok, output = run_npm("ci", timeout=INSTALL_TIMEOUT)
if not ok:
    stop("依存の更新とフックの再生成", output)
if differences := dependency_differences():
    stop("依存の更新とフックの再生成", f"異なる依存 {summarize(differences)}")
state, observed = hook_state()
if state != "applied":
    stop("依存の更新とフックの再生成", observed)
print("依存の更新とフックの再生成: changed", flush=True)
