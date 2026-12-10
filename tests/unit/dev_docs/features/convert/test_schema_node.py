from __future__ import annotations

import pytest

from dev_docs.features.convert.schema_node import SchemaNode
from dev_docs.shared.plain_value import PlainValue


def test_of_when_not_mapping() -> None:
    """辞書でない定義（正常系）。"""
    # 実行
    node = SchemaNode.of(True)
    # 検証
    assert node.raw == {}
    assert node.properties == {}
    assert node.title_or("k") == "k"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        pytest.param({"title": "名前"}, "名前", id="title"),
        pytest.param({"title": ""}, "name", id="empty"),
        pytest.param({}, "name", id="missing"),
    ],
)
def test_title_or(raw: PlainValue, expected: str) -> None:
    """title とキー（正常系）。"""
    # 準備
    node = SchemaNode.of(raw)
    # 実行
    title = node.title_or("name")
    # 検証
    assert title == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        pytest.param({"x-heading": "見出し", "title": "名前"}, "見出し", id="heading"),
        pytest.param({"title": "名前"}, "名前", id="title"),
        pytest.param({}, "k", id="key"),
    ],
)
def test_heading_or(raw: PlainValue, expected: str) -> None:
    """x-heading・title・キーの順（正常系）。"""
    # 準備
    node = SchemaNode.of(raw)
    # 実行
    heading = node.heading_or("k")
    # 検証
    assert heading == expected


def test_properties() -> None:
    """並びを保つ（正常系）。"""
    # 準備
    node = SchemaNode.of({"properties": {"b": {"title": "B"}, "a": True}})
    # 実行
    properties = node.properties
    # 検証
    assert list(properties) == ["b", "a"]
    assert properties["b"].raw == {"title": "B"}
    assert properties["a"].raw == {}


@pytest.mark.parametrize(
    "raw",
    [
        pytest.param({"type": "object"}, id="missing"),
        pytest.param({"properties": None}, id="null"),
    ],
)
def test_properties_when_missing(raw: PlainValue) -> None:
    """properties が無い（正常系）。"""
    # 準備
    node = SchemaNode.of(raw)
    # 実行
    properties = node.properties
    # 検証
    assert properties == {}
