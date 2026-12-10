"""YAML・JSON から読み込んだ素の値の型。"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import date, datetime

# 辞書・配列でない素の値（YAML の安全なローダーは日付と日時を date・datetime で返却する）
type PlainScalar = str | int | float | bool | date | datetime | None

# YAML・JSON から読み込んだ値と、YAML・JSON に書き出す値。
# 読み取り専用の Sequence・Mapping で表し、dict[str, str] や list[int] もそのまま指定できるようにする
type PlainValue = PlainScalar | Sequence[PlainValue] | Mapping[str, PlainValue]

# 引数で受ける、キーが文字列の素の値の辞書
type PlainMapping = Mapping[str, PlainValue]

# 組み立てる・書き換える、キーが文字列の素の値の辞書
type PlainDict = dict[str, PlainValue]
