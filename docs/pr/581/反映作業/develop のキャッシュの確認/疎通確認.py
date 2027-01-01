"""確認のスクリプトが使用する GitHub の API を、読み取りのみで参照できるかを確認する。"""

import sys

sys.dont_write_bytecode = True

from _common import ReadError, develop_keys, push_run, report, workflow_commit, workflow_text  # noqa: E402

status = 0
for step, call in (
    ("test.yml の履歴", workflow_commit),
    ("test.yml の内容", lambda: f"{len(workflow_text())} 文字"),
    ("実行の一覧", lambda: "該当あり" if push_run(workflow_commit()) else "該当なし"),
    ("キャッシュの一覧", lambda: f"{len(develop_keys(''))} 件を参照"),
):
    try:
        report(step, f"ok（{call()}）")
    except ReadError as error:
        report(step, f"failed（{error}）")
        status = 1
sys.exit(status)
