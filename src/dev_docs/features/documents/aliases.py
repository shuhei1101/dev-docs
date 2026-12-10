"""エイリアスのキーの検証と、エイリアスの集め。"""

from __future__ import annotations

import functools
from collections.abc import Mapping, Sequence
from importlib import resources
from typing import cast

from dev_docs.features.documents.types import AliasCollection, AliasEntry, AliasType
from dev_docs.integrations.project_index.types import IndexedDocument, SourceView
from dev_docs.shared.errors import Violation
from dev_docs.shared.plain_value import PlainDict, PlainValue
from dev_docs.shared.yaml_io import load_yaml

ALIAS_SCHEMA_PATH = "schemas/aliases.schema.yaml"
ALIAS_REQUIRED_KEYS: dict[str, tuple[str | tuple[str, ...], ...]] = {
    "term": ("id", "name", "description"),
    "doc": ("id", "name", "description"),
    "command": ("id", "name", "command"),
    "url": ("id", "name", "url"),
    "skill": ("id", "name", "skill"),
    "tool": ("id", "name", "tool"),
    "path": ("id", "name", "path"),
    "env": ("id", "name", ("url", "port")),
    "avoid": ("id", "name", "replacement"),
}
ALIAS_LIST_KEYS = ("aliases", "avoid")
ENTRY_KEYS = ("id", "name", "aliases", "description", "avoid")


def _read(path: str) -> PlainValue:
    """配布に同梱したファイルを YAML として読み込む。"""
    return load_yaml(resources.files("dev_docs").joinpath(path).read_text(encoding="utf-8"))


@functools.cache
def alias_schema() -> PlainDict:
    """同梱した alias-inject のエイリアスのスキーマを返却する。"""
    schema = _read(ALIAS_SCHEMA_PATH)
    # 同梱したスキーマの最上位は辞書
    if not isinstance(schema, dict):
        raise TypeError(f"{ALIAS_SCHEMA_PATH} の最上位が辞書ではありません")
    return schema


def _alias_keys() -> list[str]:
    """スキーマの `metadata` のキー（エイリアスのキー）。"""
    node: PlainValue = alias_schema()
    for key in ("$defs", "alias", "properties", "metadata", "properties"):
        # 同梱したスキーマはこのパスに辞書を持つ
        if not isinstance(node, Mapping):
            raise TypeError(f"{ALIAS_SCHEMA_PATH} の {key} の親が辞書ではありません")
        node = node[key]
    if not isinstance(node, Mapping):
        raise TypeError(f"{ALIAS_SCHEMA_PATH} の metadata の properties が辞書ではありません")
    return list(node)


def _empty(value: PlainValue) -> bool:
    """値が無いか空文字か。"""
    return value is None or value == ""


def _type_rule(key: str, value: PlainValue) -> str | None:
    """エイリアスのキーの値の型の誤りを返却する。"""
    if key in ALIAS_LIST_KEYS:
        if isinstance(value, str):
            return None
        if isinstance(value, list) and value and all(isinstance(item, str) for item in value):
            return None
        return "文字列か文字列の並びではありません"
    if key == "related":
        if isinstance(value, list) and all(
            isinstance(item, str) or (isinstance(item, dict) and isinstance(item.get("to"), str))
            for item in value
        ):
            return None
        return "related の要素は文書の ID か to を持つ辞書です"
    if key == "port":
        valid = isinstance(value, (int, str)) and not isinstance(value, bool)
        return None if valid else "整数か文字列ではありません"
    return None if isinstance(value, str) else "文字列ではありません"


def check_alias_document(document: IndexedDocument) -> list[Violation]:
    """文書 1 件のエイリアスのキーの値を、スキーマのキーと引用の種類の必須で検証する。"""
    metadata = document.metadata
    violations: list[Violation] = []
    for required in ALIAS_REQUIRED_KEYS.get(str(metadata.get("alias_type")), ()):
        if isinstance(required, tuple):
            if all(_empty(metadata.get(key)) for key in required):
                violations.append(
                    Violation(
                        path=required[0],
                        rule=f"{'・'.join(required)} のどれか 1 つが要ります",
                        doc=document.path,
                    )
                )
        elif _empty(metadata.get(required)):
            violations.append(Violation(path=required, rule="必須のキーが無い", doc=document.path))
    for key in _alias_keys():
        value = metadata.get(key)
        if value is None:
            continue
        rule = _type_rule(key, value)
        if rule is not None:
            violations.append(Violation(path=key, rule=rule, doc=document.path))
    return violations


def _as_list(value: PlainValue) -> list[str]:
    """文字列 1 つを要素 1 つの並びにする（検証済みの文字列か文字列の並び）。"""
    if isinstance(value, str):
        return [value]
    return [item for item in value if isinstance(item, str)] if isinstance(value, list) else []


def collect_aliases(view: SourceView, documents: Sequence[IndexedDocument]) -> AliasCollection:
    """`alias_type` を持つ行の文書を検証し、合格した文書のエイリアスと違反を返却する。"""
    has_alias_rows = any(row.alias_type is not None for row in view.documents)
    entries: list[AliasEntry] = []
    violations: list[Violation] = []
    keys = _alias_keys()
    for document in documents:
        metadata = document.metadata
        if "alias_type" not in metadata:
            continue
        found = check_alias_document(document)
        if found:
            violations.extend(found)
            continue
        avoid = metadata.get("avoid")
        description = metadata.get("description")
        entries.append(
            AliasEntry(
                id=document.id,
                name=str(metadata["name"]),
                aliases=_as_list(metadata.get("aliases", [])),
                description=description if isinstance(description, str) else None,
                # 値は check_alias_document の必須の判定に使用した引用の種類
                alias_type=cast(AliasType, metadata["alias_type"]),
                avoid=None if avoid is None else _as_list(avoid),
                extra={
                    key: metadata[key]
                    for key in keys
                    if key not in ENTRY_KEYS and metadata.get(key) is not None
                },
            )
        )
    return AliasCollection(entries=entries, violations=violations, has_alias_rows=has_alias_rows)
