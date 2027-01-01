"""develop の worktree・npm・npm のレジストリ・共有フックの配置先を参照できるかを確認する。"""

import sys

sys.dont_write_bytecode = True

import os

from common import DEVELOP, HOOK, REGISTRY_TIMEOUT, VERSION_TIMEOUT, run_npm

failed = False

names = ("package.json", "package-lock.json", "lefthook.yml")
missing = [name for name in names if not (DEVELOP / name).is_file()]
if missing:
    print(f"develop の worktree: failed（{DEVELOP} に {'・'.join(missing)} が無い）", flush=True)
    failed = True
else:
    print(f"develop の worktree: ok（{DEVELOP}）", flush=True)

for label, path in (("develop への書き込み", DEVELOP), ("フックの配置先", HOOK.parent)):
    if os.access(path, os.W_OK):
        print(f"{label}: ok（{path}）", flush=True)
    else:
        print(f"{label}: failed（{path} に書き込めない）", flush=True)
        failed = True

ok, output = run_npm("--version", timeout=VERSION_TIMEOUT)
if ok:
    print(f"npm の起動: ok（{output}）", flush=True)
else:
    print(f"npm の起動: failed\n{output}", flush=True)
    failed = True

# npm ci は、インストールの前に node_modules を削除するため、先に接続を確認する
ok, output = run_npm("ping", timeout=REGISTRY_TIMEOUT)
if ok:
    print("npm のレジストリ: ok", flush=True)
else:
    print(f"npm のレジストリ: failed\n{output}", flush=True)
    failed = True

sys.exit(1 if failed else 0)
