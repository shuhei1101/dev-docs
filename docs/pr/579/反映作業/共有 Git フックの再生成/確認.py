"""共有の pre-commit フックが、指定したコマンドを探索より前に持つかを確認する。"""

import sys

sys.dont_write_bytecode = True

from common import config_error, hook_state

error = config_error()
print(f"develop の設定: {f'failed（{error}）' if error else 'ok'}", flush=True)

state, observed = hook_state()
applied = state == "applied"
print(f"共有フックの内容: {'ok' if applied else 'failed'}（{observed}）", flush=True)

sys.exit(0 if applied and not error else 1)
