"""JSON Schema の違反を、項目のパスつきの `Violation` にする。"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import cast

from jsonschema import Draft202012Validator
from jsonschema.exceptions import ValidationError
from jsonschema.protocols import Validator
from referencing.jsonschema import SchemaRegistry

from dev_docs.shared.errors import Violation
from dev_docs.shared.plain_value import PlainMapping, PlainValue, object_entries, object_items

# jsonschema が受ける JSON の値の型（YAML の日付・日時は持たない）
type _JsonValue = str | int | float | bool | Mapping[str, _JsonValue] | Sequence[_JsonValue] | None


def format_path(parts: Iterable[str | int]) -> str:
    """`sources[0].config` の構造の項目のパスにする。"""
    result = ""
    for part in parts:
        if isinstance(part, int):
            result += f"[{part}]"
        else:
            result += f".{part}" if result else str(part)
    return result


def _as_list(value: object) -> list[str]:
    """`required` の値を文字列の並びとして読み込む。"""
    return [str(item) for item in object_items(value)]


def _keys(value: object) -> list[str] | None:
    """辞書のキーを文字列の並びとして読み込む（辞書でなければ None）。"""
    entries = object_entries(value)
    return None if entries is None else [str(key) for key in entries]


def _from_error(error: ValidationError) -> list[Violation]:
    """jsonschema の誤り 1 つを違反の並びにする（必須のキーと知らないキーは 1 キーずつ）。"""
    base = list(error.absolute_path)
    keys = _keys(error.instance)
    if error.validator == "required" and keys is not None:
        return [
            Violation(path=format_path([*base, key]), rule="必須のキーが無い")
            for key in _as_list(error.validator_value)
            if key not in keys
        ]
    if error.validator == "additionalProperties" and keys is not None:
        schema = error.schema
        known = (
            set(_keys(schema.get("properties")) or [])
            if isinstance(schema, Mapping)
            else set[str]()
        )
        return [
            Violation(path=format_path([*base, key]), rule="知らないキー")
            for key in keys
            if key not in known
        ]
    path = format_path(base) or "$"
    if error.validator == "type":
        return [Violation(path=path, rule=f"型が違う（期待: {error.validator_value}）")]
    if error.validator == "enum":
        return [Violation(path=path, rule=f"次のどれかにする: {error.validator_value}")]
    return [Violation(path=path, rule=error.message)]


def _validator(schema: PlainMapping, registry: SchemaRegistry | None) -> Validator:
    """スキーマの検査器を、引数と戻り値の型を持つ jsonschema の `Validator` で受ける。"""
    if registry is None:
        return Draft202012Validator(dict(schema))
    return Draft202012Validator(dict(schema), registry=registry)


def schema_violations(
    schema: PlainMapping, value: PlainValue, *, registry: SchemaRegistry | None = None
) -> list[Violation]:
    """スキーマの違反を全て集める（`registry` は別のファイルを `$ref` で指すスキーマの解決先）。"""
    validator = _validator(schema, registry)
    errors = sorted(
        # YAML の日付・日時を含む値もそのまま検査する（jsonschema は実行時に型を確かめずに辿る）
        validator.iter_errors(cast(_JsonValue, value)),
        key=lambda item: list(map(str, item.absolute_path)),
    )
    violations: list[Violation] = []
    for error in errors:
        # 必須のキーが複数無いときは、同じ誤りが無いキーの数だけ返るため、重複を除く
        violations.extend(item for item in _from_error(error) if item not in violations)
    return violations
