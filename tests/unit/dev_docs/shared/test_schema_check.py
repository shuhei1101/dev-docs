from __future__ import annotations

from referencing import Registry, Resource
from referencing.jsonschema import SchemaRegistry, SchemaResource

from dev_docs.shared.errors import Violation
from dev_docs.shared.plain_value import PlainDict
from dev_docs.shared.schema_check import format_path, schema_violations


def test_format_path() -> None:
    """キーと添字をつなぐ（正常系）。"""
    # 準備
    parts: list[str | int] = ["sources", 0, "config"]
    # 実行
    result = format_path(parts)
    # 検証
    assert result == "sources[0].config"


def test_format_path_when_index_first() -> None:
    """先頭が添字（正常系）。"""
    # 準備
    parts: list[str | int] = [0, "id"]
    # 実行
    result = format_path(parts)
    # 検証
    assert result == "[0].id"


def test_format_path_when_empty() -> None:
    """空の並び（正常系）。"""
    # 準備
    parts: list[str | int] = []
    # 実行
    result = format_path(parts)
    # 検証
    assert result == ""


def test_schema_violations() -> None:
    """違反が無い（正常系）。"""
    # 準備
    schema = {"type": "object"}
    # 実行
    result = schema_violations(schema, {})
    # 検証
    assert result == []


def test_schema_violations_when_many() -> None:
    """違反を全て集め、項目のパスの順に並べる（正常系）。"""
    # 準備
    schema = {"properties": {"a": {"type": "string"}, "b": {"type": "string"}}}
    # 実行
    result = schema_violations(schema, {"b": 1, "a": 1})
    # 検証
    assert [violation.path for violation in result] == ["a", "b"]


def test_schema_violations_when_registry() -> None:
    """別のファイルを `$ref` で指すスキーマ（正常系）。"""
    # 準備
    common: SchemaResource = Resource.from_contents(
        {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            "$defs": {"name": {"type": "string"}},
        }
    )
    empty: SchemaRegistry = Registry()
    registry: SchemaRegistry = empty.with_resource("common.json", common)
    schema: PlainDict = {"$ref": "common.json#/$defs/name"}
    # 実行
    result = schema_violations(schema, 1, registry=registry)
    # 検証
    assert result == [Violation(path="$", rule="型が違う（期待: string）")]


def test_schema_violations_when_required() -> None:
    """必須のキーが無い誤りは無いキーごと（正常系）。"""
    # 準備
    schema: PlainDict = {"properties": {"s": {"required": ["a", "b"]}}}
    # 実行
    result = schema_violations(schema, {"s": {"a": 1}})
    # 検証
    assert result == [Violation(path="s.b", rule="必須のキーが無い")]


def test_schema_violations_when_multiple_required() -> None:
    """必須のキーが複数無い誤りは無いキーごとに 1 件（正常系）。"""
    # 準備
    schema: PlainDict = {"required": ["a", "b"]}
    # 実行
    result = schema_violations(schema, {})
    # 検証
    assert result == [
        Violation(path="a", rule="必須のキーが無い"),
        Violation(path="b", rule="必須のキーが無い"),
    ]


def test_schema_violations_when_additional_properties() -> None:
    """知らないキーの誤りはキーごと（正常系）。"""
    # 準備
    schema: PlainDict = {"properties": {"a": {}}, "additionalProperties": False}
    # 実行
    result = schema_violations(schema, {"a": 1, "x": 2})
    # 検証
    assert result == [Violation(path="x", rule="知らないキー")]


def test_schema_violations_when_type() -> None:
    """型の誤り（正常系）。"""
    # 準備
    schema: PlainDict = {"properties": {"a": {"type": "string"}}}
    # 実行
    result = schema_violations(schema, {"a": 1})
    # 検証
    assert result == [Violation(path="a", rule="型が違う（期待: string）")]


def test_schema_violations_when_enum() -> None:
    """列挙の誤り（最上位）（正常系）。"""
    # 準備
    schema: PlainDict = {"enum": ["x", "y"]}
    # 実行
    result = schema_violations(schema, "z")
    # 検証
    assert result == [Violation(path="$", rule="次のどれかにする: ['x', 'y']")]


def test_schema_violations_when_other() -> None:
    """その他の誤りは誤りの message（正常系）。"""
    # 準備
    schema: PlainDict = {"minimum": 1}
    # 実行
    result = schema_violations(schema, 0)
    # 検証
    assert result == [Violation(path="$", rule="0 is less than the minimum of 1")]
