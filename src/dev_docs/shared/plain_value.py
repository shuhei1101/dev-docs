"""YAML・JSON から読み込んだ素の値の型。

YAML・JSON の値を受け渡す引数・戻り値・フィールドは、`Any` ではなくこの型で表す。
キーが決定している値は、`TypedDict` か pydantic のモデルにする。
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from datetime import date, datetime
from typing import cast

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


def text_of(mapping: Mapping[str, PlainValue], key: str, default: str = "") -> str:
    """辞書のキーの値を文字列にし、無いか偽の値なら既定を返却する。"""
    value = mapping.get(key)
    # 無い・None・空の文字列・0・False・空の配列・空の辞書: 既定
    if not value:
        return default
    return str(value)


def sequence_of(value: PlainValue) -> list[PlainValue]:
    """素の値が配列ならその要素の並び、配列でなければ空の並びを返却する。"""
    if isinstance(value, Sequence) and not isinstance(value, str):
        return list(value)
    return []


def mappings_of(value: PlainValue) -> list[PlainMapping]:
    """素の値が配列なら辞書の要素だけの並び、配列でなければ空の並びを返却する。"""
    return [item for item in sequence_of(value) if isinstance(item, Mapping)]


def mapping_of(value: PlainValue) -> PlainMapping:
    """素の値が辞書ならその辞書、辞書でなければ空の辞書を返却する。"""
    if isinstance(value, Mapping):
        return value
    return {}


def strings_of(value: PlainValue) -> Iterator[str]:
    """素の値と、辞書の値・配列の要素を再帰でたどり、含まれる文字列を出る順に返却する。"""
    if isinstance(value, str):
        yield value
        return
    # 辞書でも配列でもない値は、たどる要素が無い
    for item in value.values() if isinstance(value, Mapping) else sequence_of(value):
        yield from strings_of(item)


def object_items(value: object) -> list[object]:
    """型を持たない値が配列（list）ならその配列、配列でなければ空の並びを返却する。"""
    return cast("list[object]", value) if isinstance(value, list) else []


def object_entries(value: object) -> dict[object, object] | None:
    """型を持たない値が辞書（dict）ならその辞書、辞書でなければ None を返却する。"""
    return cast("dict[object, object]", value) if isinstance(value, dict) else None
