from __future__ import annotations

import pytest

from dev_docs.shared.plain_value import (
    PlainValue,
    as_mapping,
    as_sequence,
    mapping_of,
    mappings_of,
    object_entries,
    object_items,
    sequence_of,
    strings_of,
    text_of,
)


def test_as_mapping() -> None:
    """辞書をそのまま返却する（正常系）。"""
    # 準備
    value: PlainValue = {"a": 1}
    # 実行
    result = as_mapping(value)
    # 検証
    assert result is value


def test_as_mapping_when_not_mapping() -> None:
    """辞書でない（異常系）。"""
    # 実行・検証
    with pytest.raises(TypeError, match="list"):
        as_mapping([1])


def test_as_sequence() -> None:
    """配列をそのまま返却する（正常系）。"""
    # 準備
    value: PlainValue = [1, "a"]
    # 実行
    result = as_sequence(value)
    # 検証
    assert result is value


def test_as_sequence_when_str() -> None:
    """文字列は配列にしない（異常系）。"""
    # 実行・検証
    with pytest.raises(TypeError, match="str"):
        as_sequence("ab")


def test_text_of() -> None:
    """値を文字列にする（正常系）。"""
    # 準備
    mapping: dict[str, PlainValue] = {"a": 3}
    # 実行
    result = text_of(mapping, "a")
    # 検証
    assert result == "3"


@pytest.mark.parametrize(
    ("key", "default", "expected"),
    [
        pytest.param("a", "x", "x", id="missing"),
        pytest.param("b", "x", "x", id="none"),
        pytest.param("c", "x", "x", id="empty"),
        pytest.param("a", "", "", id="default_omitted"),
    ],
)
def test_text_of_when_missing(key: str, default: str, expected: str) -> None:
    """無い・None・空の文字列は既定（正常系）。"""
    # 準備
    mapping: dict[str, PlainValue] = {"b": None, "c": ""}
    # 実行
    result = text_of(mapping, key, default)
    # 検証
    assert result == expected


@pytest.mark.parametrize("key", [pytest.param("a", id="zero"), pytest.param("b", id="false")])
def test_text_of_when_falsy_value(key: str) -> None:
    """0 と False も既定（正常系）。"""
    # 準備
    mapping: dict[str, PlainValue] = {"a": 0, "b": False}
    # 実行
    result = text_of(mapping, key, "x")
    # 検証
    assert result == "x"


def test_sequence_of() -> None:
    """配列の要素を並べる（正常系）。"""
    # 準備
    value: PlainValue = [1, "a"]
    # 実行
    result = sequence_of(value)
    # 検証
    assert result == [1, "a"]


@pytest.mark.parametrize(
    "value",
    [
        pytest.param(None, id="none"),
        pytest.param("ab", id="str"),
        pytest.param({"a": 1}, id="dict"),
    ],
)
def test_sequence_of_when_not_sequence(value: PlainValue) -> None:
    """配列でない値は空（正常系）。"""
    # 実行
    result = sequence_of(value)
    # 検証
    assert result == []


def test_mappings_of() -> None:
    """辞書の要素だけを残す（正常系）。"""
    # 準備
    value: PlainValue = [{"a": 1}, "x", None, {"b": 2}]
    # 実行
    result = mappings_of(value)
    # 検証
    assert result == [{"a": 1}, {"b": 2}]


def test_mappings_of_when_not_sequence() -> None:
    """配列でない値は空（正常系）。"""
    # 実行
    result = mappings_of(None)
    # 検証
    assert result == []


def test_mapping_of() -> None:
    """辞書はそのまま（正常系）。"""
    # 準備
    value: PlainValue = {"a": 1}
    # 実行
    result = mapping_of(value)
    # 検証
    assert result is value


@pytest.mark.parametrize("value", [pytest.param(None, id="none"), pytest.param([1], id="list")])
def test_mapping_of_when_not_mapping(value: PlainValue) -> None:
    """辞書でない値は空（正常系）。"""
    # 実行
    result = mapping_of(value)
    # 検証
    assert result == {}


def test_object_items() -> None:
    """配列の要素の並び（正常系）。"""
    # 準備
    value: object = [1, "a"]
    # 実行
    result = object_items(value)
    # 検証
    assert result == [1, "a"]


def test_object_items_when_not_list() -> None:
    """配列でない（正常系）。"""
    # 準備
    value: object = "a"
    # 実行
    result = object_items(value)
    # 検証
    assert result == []


def test_object_entries() -> None:
    """辞書（正常系）。"""
    # 準備
    value: object = {"a": 1}
    # 実行
    result = object_entries(value)
    # 検証
    assert result == {"a": 1}


def test_object_entries_when_not_dict() -> None:
    """辞書でない（正常系）。"""
    # 準備
    value: object = ["a"]
    # 実行
    result = object_entries(value)
    # 検証
    assert result is None


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        pytest.param("a", ["a"], id="str"),
        pytest.param(
            {"k": "a", "n": {"m": ["b", 1, None]}, "o": "c"}, ["a", "b", "c"], id="nested"
        ),
        pytest.param([{"k": "a"}, "b"], ["a", "b"], id="list"),
        pytest.param(3, [], id="number"),
        pytest.param(None, [], id="none"),
    ],
)
def test_strings_of(value: PlainValue, expected: list[str]) -> None:
    """入れ子の値から文字列を出る順に集める（正常系）。"""
    # 実行
    result = list(strings_of(value))
    # 検証
    assert result == expected
