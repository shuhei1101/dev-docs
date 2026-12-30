"""稼働中のサーバーの文書の API で、対象の値の表が、行の詳細に表のまま出力されているかを確認する。"""

from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import json
import random
import re
import time
import urllib.request

API = "http://127.0.0.1:8781/_api/sources/gui-support/docs/"
# 文書のパス・表の行の先頭の列の値・値の中の表の数
TARGETS = (
    ("docs/interface/IF-159-1.yaml", "画面の要素の待ち", 2),
    ("docs/interface/IF-159-1.yaml", "残った下書き", 1),
    ("docs/screen/SCR-93-2.yaml", "読み込みのエラー", 1),
)
# ネットワークの応答を待つ上限の下限値 60 秒。2 つの文書 × 3 回 × 60 秒と間隔の合計は、起動する側の上限 600 秒に収まる
TIMEOUT_SEC = 60
ATTEMPTS = 3
DELIMITER_ROW = re.compile(r"^[ \t>]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$")
# 表の直後に続けて並ぶ行の詳細
ROW_DETAILS = re.compile(r"(?:\s*<!-- row-detail: \{.*?\} -->.*?<!-- /row-detail -->)*", re.S)
ESCAPED_DELIMITER = re.compile(r"\\\|[ \t]*:?-+:?[ \t]*\\\|")


def fetch_markdown(path: str) -> str:
    """文書の本文の Markdown を取得する。一時的な通信の失敗は、間隔を延ばして再試行する。"""
    for attempt in range(ATTEMPTS):
        try:
            with urllib.request.urlopen(API + path, timeout=TIMEOUT_SEC) as response:
                return str(json.load(response)["markdown"])
        except OSError:
            # 最後の回: 呼び出し元で失敗として出力する
            if attempt == ATTEMPTS - 1:
                raise
            time.sleep(2**attempt + random.random())
    raise AssertionError


def problem_of(markdown: str, name: str, expected: int) -> str | None:
    """対象の行のセルと行の詳細を調べ、期待と異なれば内容を返却する。"""
    lines = markdown.split("\n")
    row = next((i for i, line in enumerate(lines) if line.startswith(f"| {name} |")), None)
    if row is None:
        return "表の行がありません"
    if ESCAPED_DELIMITER.search(lines[row]):
        return "表が、セルに文字のまま出力されています"
    # 区切りの行までさかのぼり、見出しの行を除いた行の位置を求める
    start = row
    while not DELIMITER_ROW.match(lines[start]):
        start -= 1
    end = lines.index("<!-- /table -->", row)
    marker = f'<!-- row-detail: {{"at": {row - start}}} -->'
    matched = ROW_DETAILS.match("\n".join(lines[end + 1 :]))
    following = "" if matched is None else matched.group()
    if marker not in following:
        return "行の詳細がありません"
    detail = following.split(marker, 1)[1].split("<!-- /row-detail -->", 1)[0].split("\n")
    count = sum("|" in line and DELIMITER_ROW.match(line) is not None for line in detail)
    if count < expected:
        return f"行の詳細の表が {count} つです（期待する数は {expected} つ以上）"
    return None


def main() -> int:
    """読み取りのみで、対象の値ごとに結果の行を出力する。"""
    failed = False
    documents: dict[str, str] = {}
    for path, name, expected in TARGETS:
        try:
            if path not in documents:
                documents[path] = fetch_markdown(path)
        except (OSError, ValueError, KeyError) as error:
            print(f"{name}の表示: failed\nGET {API}{path}\n{error!r}")
            failed = True
            continue
        problem = problem_of(documents[path], name, expected)
        if problem is None:
            print(f"{name}の表示: ok（{path}。行の詳細の表 {expected} つ以上）")
        else:
            print(f"{name}の表示: failed\nGET {API}{path}\n{problem}")
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
