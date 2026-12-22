from __future__ import annotations

import pytest

from dev_docs.features.convert.schema_node import SchemaNode
from dev_docs.shared.plain_value import PlainDict, PlainValue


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


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        pytest.param({"contentMediaType": "text/markdown"}, True, id="markdown"),
        pytest.param({"contentMediaType": "text/html"}, False, id="html"),
        pytest.param({"type": "string"}, False, id="string"),
        pytest.param({}, False, id="missing"),
    ],
)
def test_is_markdown(raw: PlainValue, expected: bool) -> None:
    """定義そのものの宣言（正常系）。"""
    # 準備
    node = SchemaNode.of(raw)
    # 実行
    result = node.is_markdown
    # 検証
    assert result is expected


def _items_schema(body: PlainValue) -> PlainDict:
    """`items` の要素の `body` が `body` の定義を持つスキーマを作る。"""
    return {"properties": {"items": {"items": {"properties": {"body": body}}}}}


@pytest.mark.parametrize(
    ("raw", "title"),
    [
        pytest.param(
            {"allOf": [_items_schema({"contentMediaType": "text/markdown"})]}, "body", id="only"
        ),
        pytest.param(
            {
                **_items_schema({"title": "本文"}),
                "allOf": [_items_schema({"contentMediaType": "text/markdown"})],
            },
            "本文",
            id="with_title",
        ),
        pytest.param(
            {"allOf": [{"allOf": [_items_schema({"contentMediaType": "text/markdown"})]}]},
            "body",
            id="nested",
        ),
    ],
)
def test_is_markdown_when_all_of(raw: PlainValue, title: str) -> None:
    """allOf の要素の宣言（正常系）。"""
    # 準備
    node = SchemaNode.of(raw)
    # 実行
    body = node.child("items").element.child("body")
    # 検証
    assert body.is_markdown is True
    assert body.title_or("body") == title


@pytest.mark.parametrize(
    ("raw", "key", "expected"),
    [
        pytest.param(
            {
                "properties": {"a": {"type": "string"}},
                "additionalProperties": {"title": "本文", "contentMediaType": "text/markdown"},
            },
            "補足",
            True,
            id="additional",
        ),
        pytest.param(
            {
                "properties": {"a": {"type": "string"}},
                "additionalProperties": {"title": "本文", "contentMediaType": "text/markdown"},
            },
            "a",
            False,
            id="declared_key",
        ),
        pytest.param({"additionalProperties": False}, "補足", False, id="not_allowed"),
    ],
)
def test_is_markdown_when_additional_properties(raw: PlainValue, key: str, expected: bool) -> None:
    """additionalProperties の宣言（正常系）。"""
    # 準備
    node = SchemaNode.of(raw)
    # 実行
    child = node.child(key)
    # 検証
    assert child.is_markdown is expected
    assert child.title_or(key) == key
