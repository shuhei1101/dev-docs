"""dev-docs が追従している mdmark のタグの読み込み。"""

from __future__ import annotations

import re
from pathlib import Path

# クローンの直下の、追従している mdmark のタグを 1 行目に持つファイル
MDMARK_VERSION_FILE = Path(__file__).resolve().parents[3] / "mdmark-version.ini"
# タグの形式（v{x}.{y}.{z}）。1 行目の全体と照合する
MDMARK_TAG_PATTERN = re.compile(r"v[0-9]+\.[0-9]+\.[0-9]+")


class MdmarkVersionError(ValueError):
    """追従している mdmark のタグを読み込めない。"""

    def __init__(self, *, file: Path, reason: str) -> None:
        super().__init__(f"{file}: 1 行目: {reason}")
        self.file = file
        self.reason = reason


def read_mdmark_version(path: Path = MDMARK_VERSION_FILE) -> str:
    """`mdmark-version.ini` の 1 行目のタグを返却する。"""
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError as error:
        raise MdmarkVersionError(file=path, reason="ファイルがありません") from error
    first_line = text.split("\n", 1)[0]
    # タグの形式でない（空のファイルを含む）: 既定の値で補わずに止める
    if not MDMARK_TAG_PATTERN.fullmatch(first_line):
        raise MdmarkVersionError(file=path, reason="mdmark のタグ（v{x}.{y}.{z}）ではありません")
    return first_line
