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


def as_mapping(value: PlainValue) -> PlainMapping:
    """素の値が辞書であることを確認し、素の値の辞書として返却する。"""
    if isinstance(value, Mapping):
        return value
    raise TypeError(f"辞書ではありません（{type(value).__name__}）")


def as_sequence(value: PlainValue) -> Sequence[PlainValue]:
    """素の値が配列（文字列を除く）であることを確認し、素の値の配列として返却する。"""
    if isinstance(value, Sequence) and not isinstance(value, str):
        return value
    raise TypeError(f"配列ではありません（{type(value).__name__}）")
