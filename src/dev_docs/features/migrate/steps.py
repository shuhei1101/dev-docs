"""パッケージに同梱した移し替えの手順を読み込み、メモリの上の YAML に適用する。

手順は `migrations/{設定}/{バージョン}/steps.yaml` に記載する。ファイルへの書き込みは `service.py` が受け持つ。
"""

from __future__ import annotations

from collections.abc import Mapping
from importlib import resources
from importlib.resources.abc import Traversable
from typing import Literal, TypeGuard, cast

from ruamel.yaml.comments import CommentedMap

from dev_docs.features.migrate.types import (
    MIGRATIONS_DIR,
    STEPS_FILE,
    MigrationFailedError,
    MigrationStep,
)
from dev_docs.shared.plain_value import PlainMapping, PlainValue, object_items
from dev_docs.shared.yaml_io import (
    YamlLoadError,
    load_yaml,
    rename_roundtrip_key,
    roundtrip_entries,
)

OPERATIONS = ("rename", "add", "delete", "lift", "unwrap", "export_sources")
EXPORT_PATH = "sources"
ARRAY_SUFFIX = "[]"
WILDCARD = "*"


def load_steps(kind: Literal["settings"], *, mine: str, current: str) -> list[MigrationStep]:
    """対象のバージョンより新しく読み込めるバージョン以下の手順を、古い順に読み込む。"""
    root = resources.files("dev_docs") / MIGRATIONS_DIR / kind
    if not root.is_dir():
        return []
    versions = sorted(
        int(entry.name)
        for entry in root.iterdir()
        if entry.name.isdecimal() and int(mine) < int(entry.name) <= int(current)
    )
    steps: list[MigrationStep] = []
    for number in versions:
        name = str(number)
        steps.extend(_read_version(root / name / STEPS_FILE, name))
    return steps


def _read_version(file: Traversable, version: str) -> list[MigrationStep]:
    """1 つのバージョンの `steps.yaml` を手順にする。"""
    label = f"{version}/{STEPS_FILE}"
    try:
        value = load_yaml(file.read_text(encoding="utf-8"), file=label)
    except (OSError, YamlLoadError) as error:
        raise MigrationFailedError(f"{label}: {error}") from error
    rows = value.get("steps") if isinstance(value, dict) else None
    if not isinstance(rows, list):
        raise MigrationFailedError(f"{label}: steps の並びがありません")
    steps: list[MigrationStep] = []
    for row in rows:
        # 操作は選択肢の中だけ。改名と引き上げは新しいキーを持ち、引き上げは取り出すキーも持つ
        op = row.get("op") if isinstance(row, dict) else None
        if not isinstance(row, dict) or not isinstance(op, str) or op not in OPERATIONS:
            raise MigrationFailedError(f"{label}: op は {'・'.join(OPERATIONS)} のどれかです")
        to = row.get("to")
        take = row.get("take")
        match = row.get("match")
        if op in ("rename", "lift") and not to:
            raise MigrationFailedError(f"{label}: {op} には to が要ります（{row.get('path')}）")
        if op == "lift" and not take:
            raise MigrationFailedError(f"{label}: lift には take が要ります（{row.get('path')}）")
        # match は辞書だけ（誤った手順を広く適用しない）
        if match is not None and not isinstance(match, dict):
            raise MigrationFailedError(f"{label}: match は辞書です（{row.get('path')}）")
        if op == "export_sources" and row.get("path") != EXPORT_PATH:
            raise MigrationFailedError(f"{label}: export_sources の path は {EXPORT_PATH} です")
        steps.append(
            MigrationStep(
                version=version,
                op=op,
                path=str(row.get("path", "")),
                description=str(row.get("description", "")),
                to=None if to is None else str(to),
                value=row.get("value"),
                match=match if isinstance(match, dict) else None,
                take=None if take is None else str(take),
            )
        )
    return steps


class _Parent:
    """末尾のキーを持つ親の辞書と、その親の辞書を持つ辞書（`lift` が使用する）。"""

    # ruamel.yaml の `CommentedMap` はクラスの属性の注釈では型が決まらないため、`__init__` で代入する
    def __init__(
        self, node: CommentedMap, owner: CommentedMap | None = None, owner_key: str | None = None
    ) -> None:
        self.node = node
        self.owner = owner
        self.owner_key = owner_key


def _parents(data: CommentedMap, parts: list[str]) -> list[_Parent]:
    """キーのパスの末尾の手前までをたどり、末尾のキーを持つ親の辞書を集める。"""
    parents = [_Parent(data)]
    for part in parts:
        next_parents: list[_Parent] = []
        for parent in parents:
            # `{キー}[]` は配列の要素ごとにたどる
            key = part.removesuffix(ARRAY_SUFFIX)
            child = roundtrip_entries(parent.node).get(key)
            if part.endswith(ARRAY_SUFFIX):
                next_parents.extend(
                    _Parent(item) for item in object_items(child) if isinstance(item, CommentedMap)
                )
            elif isinstance(child, CommentedMap):
                next_parents.append(_Parent(child, parent.node, key))
        parents = next_parents
    return parents


def _rename(parent: CommentedMap, step: MigrationStep, key: str) -> None:
    """同じ位置・同じコメントでキーを改名する。"""
    to = cast("str", step.to)
    if to in parent:
        raise MigrationFailedError(
            f"{step.version}: {step.path} を {to} に改名できません（{to} があります）"
        )
    rename_roundtrip_key(parent, key, to)


def _matches(value: PlainValue, step: MigrationStep) -> TypeGuard[PlainMapping]:
    """値が辞書で、`match` のキーと値を全て持つか（`match` が無ければ辞書なら該当する）。"""
    if not isinstance(value, Mapping):
        return False
    return all(key in value and value[key] == item for key, item in (step.match or {}).items())


def _lift(parent: _Parent, step: MigrationStep, key: str) -> None:
    """値の `take` を、親の辞書を持つ辞書の `to` に配置し、キーを削除する。"""
    node = roundtrip_entries(parent.node)
    # ruamel.yaml の値は型を持たないため、素の値として扱う
    plain = cast("PlainValue", node[key])
    take = cast("str", step.take)
    to = cast("str", step.to)
    if parent.owner is None or not _matches(plain, step) or take not in plain:
        return
    owner = roundtrip_entries(parent.owner)
    if to in owner:
        raise MigrationFailedError(
            f"{step.version}: {step.path} を {to} に引き上げられません（{to} があります）"
        )
    owner[to] = plain[take]
    del node[key]
    # 親の辞書が空になったら、親の辞書も削除する
    if not node and parent.owner_key is not None:
        del owner[parent.owner_key]


def _unwrap(parent: CommentedMap, step: MigrationStep, key: str) -> None:
    """辞書の値を、`take` の値（無ければキー名）に置き換える。"""
    node = roundtrip_entries(parent)
    # ruamel.yaml の値は型を持たないため、素の値として扱う
    plain = cast("PlainValue", node[key])
    if _matches(plain, step):
        node[key] = plain.get(step.take, key) if step.take is not None else key


def _apply_key(parent: _Parent, step: MigrationStep, key: str) -> None:
    """親の辞書の 1 つのキーに操作を適用する。"""
    node = roundtrip_entries(parent.node)
    if step.op == "rename":
        if key in node:
            _rename(parent.node, step, key)
    elif step.op == "add":
        if key not in node:
            node[key] = step.value
    elif step.op == "delete":
        if key in node and (step.value is None or node[key] == step.value):
            del node[key]
    elif key in node:
        if step.op == "lift":
            _lift(parent, step, key)
        else:
            _unwrap(parent.node, step, key)


def apply_step(data: CommentedMap, step: MigrationStep) -> None:
    """メモリの上の YAML に 1 つの手順を適用する（`export_sources` は移し替えの適用が行う）。"""
    if step.op == "export_sources":
        return
    *parents_path, key = step.path.split(".")
    for parent in _parents(data, parents_path):
        # 末尾が `*` なら親の辞書の全てのキーに適用する（キーが無い親では何もしない）
        keys = list(roundtrip_entries(parent.node)) if key == WILDCARD else [key]
        for name in keys:
            _apply_key(parent, step, name)
