"""develop の worktree・lefthook・共有フックの配置先を参照できるかを確認する。"""

import sys

sys.dont_write_bytecode = True

import os

from common import DEVELOP, HOOK, VERSION, version_error

failed = False

if (DEVELOP / "lefthook.yml").is_file():
    print(f"develop の worktree: ok（{DEVELOP}）", flush=True)
else:
    print(f"develop の worktree: failed（{DEVELOP}/lefthook.yml が無い）", flush=True)
    failed = True

if os.access(HOOK.parent, os.W_OK):
    print(f"フックの配置先: ok（{HOOK.parent}）", flush=True)
else:
    print(f"フックの配置先: failed（{HOOK.parent} に書き込めない）", flush=True)
    failed = True

if error := version_error():
    print(f"lefthook の起動: failed\n{error}", flush=True)
    failed = True
else:
    print(f"lefthook の起動: ok（{VERSION}）", flush=True)

sys.exit(1 if failed else 0)
