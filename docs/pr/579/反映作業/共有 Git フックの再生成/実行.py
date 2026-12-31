"""develop の lefthook.yml の内容で、共有の pre-commit フックを再生成する。"""

import sys

sys.dont_write_bytecode = True

from common import COMMAND, HOOK, config_error, hook_state, run_lefthook, version_error


def stop(step: str, reason: str) -> None:
    """失敗の行を出して終える。"""
    print(f"{step}: failed（{reason}）", flush=True)
    sys.exit(1)


# 前提確認
args = sys.argv[1:]
if args not in ([], ["--dry-run"]):
    stop("前提確認", f"受け付けない引数: {args}")
if error := config_error() or version_error():
    stop("前提確認", error)
state, observed = hook_state()
if state == "unknown":
    stop("前提確認", observed)
print("前提確認: ok", flush=True)

# 計画（--dry-run もここを通る）
if state == "applied":
    # 適用済み: 何もしない
    print(f"フックの再生成: skipped（{observed}）", flush=True)
    sys.exit(0)
print(f"対象: {HOOK}（{observed}）\n追加されるコマンド: {COMMAND}", flush=True)
if args == ["--dry-run"]:
    # 計画まで出して、フックを変更せずに終える
    print("フックの再生成: changed", flush=True)
    sys.exit(0)

# 適用
ok, output = run_lefthook("install")
if not ok:
    stop("フックの再生成", output)
state, observed = hook_state()
if state != "applied":
    stop("フックの再生成", observed)
print("フックの再生成: changed", flush=True)
