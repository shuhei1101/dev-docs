"""マージの push で起動したジョブ cache の成功を待ち、develop に uv と Python のキャッシュがあるかを確認する。"""

import sys
import time

sys.dont_write_bytecode = True

from _common import (  # noqa: E402
    KEY_PREFIXES,
    MARKER,
    ReadError,
    develop_keys,
    push_run,
    report,
    workflow_commit,
    workflow_text,
)

# 実行の出現と完了を待つ上限の秒数。キャッシュが無い場合の実測（約 120 秒）の 10 倍
WAIT_SEC = 1200
# 実行の状態を確認する間隔の秒数。GitHub API の上限を全てのリポジトリで共有するため、30 秒にする
POLL_SEC = 30


def check_workflow() -> str | None:
    """develop の test.yml が変更後の場合のみ、最後に変更した commit を返却する。"""
    try:
        commit, text = workflow_commit(), workflow_text()
    except ReadError as error:
        report("develop の test.yml", f"failed（{error}）")
        return None
    # マージの変更が develop に入っていない: 実行を待たない
    if MARKER not in text:
        report("develop の test.yml", f"failed（変更前。最後の変更: {commit}）")
        return None
    report("develop の test.yml", f"ok（最後の変更: {commit}）")
    return commit


def wait_run(commit: str) -> bool:
    """commit の push で起動した実行が成功で終わるまで待つ。"""
    end = time.monotonic() + WAIT_SEC
    seen = "実行が無い"
    while True:
        try:
            run = push_run(commit)
        except ReadError as error:
            # 読み取りの失敗では終了せず、上限まで待つ
            seen = str(error)
        else:
            # 実行が現れた: 完了していれば結論で判定する
            if run is not None:
                seen = f"{run['html_url']} {run['status']}/{run['conclusion']}"
                if run["status"] == "completed":
                    ok = run["conclusion"] == "success"
                    report("ジョブ cache の実行", f"{'ok' if ok else 'failed'}（{seen}）")
                    return ok
        # 次の確認が上限を超える: 最後に観測した状態を出力して終える
        if time.monotonic() + POLL_SEC > end:
            report(
                "ジョブ cache の実行", f"failed（{WAIT_SEC} 秒で完了しない。最後の状態: {seen}）"
            )
            return False
        time.sleep(POLL_SEC)


def check_caches() -> bool:
    """接頭辞ごとに、develop のキャッシュがあるかを確認する。"""
    found = True
    for prefix in KEY_PREFIXES:
        try:
            keys = develop_keys(prefix)
        except ReadError as error:
            report(f"キャッシュ {prefix}", f"failed（{error}）")
            found = False
            continue
        report(f"キャッシュ {prefix}", f"ok（{keys[0]}）" if keys else "failed（0 件）")
        found = found and bool(keys)
    return found


target = check_workflow()
if target is None:
    report(
        "ジョブ cache の実行",
        "missing（未実行: develop の test.yml が変更後であることを確認できないため）",
    )
finished = target is not None and wait_run(target)
cached = check_caches()
sys.exit(0 if finished and cached else 1)
