from __future__ import annotations

import pytest

from dev_docs.shared.plain_value import PlainValue, as_mapping, as_sequence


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
