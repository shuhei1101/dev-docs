"""develop の依存が package-lock.json と一致し、共有の pre-commit フックが指定したコマンドを持つかを確認する。"""

import sys

sys.dont_write_bytecode = True

from common import config_error, dependency_differences, hook_state, summarize

error = config_error()
print(f"develop の設定: {f'failed（{error}）' if error else 'ok'}", flush=True)

differences = dependency_differences()
if differences:
    print(f"develop の依存: failed（異なる依存 {summarize(differences)}）", flush=True)
else:
    print("develop の依存: ok（package-lock.json と一致する）", flush=True)

state, observed = hook_state()
applied = state == "applied"
print(f"共有フックの内容: {'ok' if applied else 'failed'}（{observed}）", flush=True)

sys.exit(0 if applied and not error and not differences else 1)
