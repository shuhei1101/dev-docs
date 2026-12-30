"""設定の設計書に表示する、設定ファイルの既定値の取得と追加。

project-index への問い合わせと値の変換を、分割せずにこのファイルにまとめる。
機能を削除する場合に、このファイルと 2 か所の呼び出しの削除のみで完了するため。
"""

from __future__ import annotations

import asyncio
import dataclasses
import json
import logging
import tomllib
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from datetime import date, time
from decimal import Decimal
from math import isfinite
from pathlib import PurePosixPath
from typing import TYPE_CHECKING, Literal, cast

from dev_docs.shared.errors import (
    DocumentNotFoundError,
    FileTooLargeError,
    ProjectIndexUnreachableError,
)
from dev_docs.shared.plain_value import (
    PlainDict,
    PlainMapping,
    PlainValue,
    mapping_of,
    mappings_of,
    sequence_of,
)
from dev_docs.shared.yaml_io import YamlLoadError, load_yaml

if TYPE_CHECKING:
    from dev_docs.integrations.project_index.client import ProjectIndexClient
    from dev_docs.integrations.project_index.types import DocumentDetail, SourceView

logger = logging.getLogger(__name__)

# 設定の設計書の種類のスキーマが `x-kind` に持つ値
CONFIG_KIND = "config"
# 設定ファイルとして取得するパスの拡張子
CONFIG_SUFFIXES = frozenset({".yaml", ".yml", ".json", ".toml"})
# 配列を値に持つキーの末尾
ARRAY_SUFFIX = "[]"


@dataclass(frozen=True, slots=True, kw_only=True)
class DefaultColumn:
    """既定値を加える配列と、列のキー・名前・位置。"""

    table: Literal["settings", "overrides"]
    key: Literal["default", "value"]
    title: str
    # 隣に配置する列のキーと、その次に配置するか（False は前）
    anchor: str
    after: bool


DEFAULT_COLUMNS = (
    DefaultColumn(
        table="settings", key="default", title="既定値", anchor="description", after=False
    ),
    DefaultColumn(table="overrides", key="value", title="値", anchor="key", after=True),
)


class ConfigFileSyntaxError(ValueError):
    """設定ファイルを読み込めないことを、行と列のみで表す（ライブラリの理由の文は、設定ファイルの値を含む場合がある）。"""

    def __init__(self, *, line: int | None = None, column: int | None = None) -> None:
        super().__init__("構文の誤り" if line is None else f"構文の誤り（{line} 行 {column} 列）")
        self.line = line
        self.column = column


def _is_secret(key: str, secrets: frozenset[str]) -> bool:
    """秘密のキーと同じか、その配下のキーかを返却する。"""
    return any(
        key == secret or key.startswith((f"{secret}.", f"{secret}{ARRAY_SUFFIX}."))
        for secret in secrets
    )


def _missing_rows(
    data: PlainMapping, column: DefaultColumn
) -> Iterator[tuple[PlainMapping, str, str]]:
    """既定値を加える行を、`file` と `key` を添えて並べる。"""
    secrets = frozenset(
        key.removesuffix(ARRAY_SUFFIX)
        for row in mappings_of(data.get("settings"))
        if row.get("secret") is True and isinstance(key := row.get("key"), str)
    )
    for row in mappings_of(data.get(column.table)):
        file, key = row.get("file"), row.get("key")
        # 設計書が値を持つ行・取得元を特定できない行: 加えない
        if column.key in row or not isinstance(file, str) or not isinstance(key, str):
            continue
        base = key.removesuffix(ARRAY_SUFFIX)
        # 配列の要素の中のキー・秘密のキー: 加えない
        if ARRAY_SUFFIX in base or _is_secret(base, secrets):
            continue
        yield row, file, key


def _is_config_path(path: str) -> bool:
    """配信元の直下からの正規化されたパスで、読み込める形式のファイルかを返却する。"""
    return PurePosixPath(path).suffix in CONFIG_SUFFIXES and not any(
        segment in {"", ".", ".."} for segment in path.split("/")
    )


def list_config_files(data: PlainMapping) -> list[str]:
    """設計書の値から、既定値の取得が必要な設定ファイルのパスを重複なしで並べる。"""
    files = (file for column in DEFAULT_COLUMNS for _, file, _ in _missing_rows(data, column))
    return list(dict.fromkeys(file for file in files if _is_config_path(file)))


def _load(text: str, suffix: str) -> PlainValue:
    """文字列を、拡張子の形式で読み込む。"""
    match suffix:
        case ".json":
            return cast("PlainValue", json.loads(text))
        case ".toml":
            return cast("PlainValue", tomllib.loads(text))
        case _:
            return load_yaml(text)


def load_config_file(content: bytes, path: str) -> PlainMapping:
    """設定ファイルのバイト列を、拡張子の形式で素の値の辞書にする（最上位が辞書でなければ空）。"""
    try:
        return mapping_of(_load(content.decode("utf-8-sig"), PurePosixPath(path).suffix))
    # 元の例外は値を含む場合があるため、行と列のみを引き継ぐ
    except YamlLoadError as error:
        raise ConfigFileSyntaxError(line=error.line, column=error.column) from None
    except (json.JSONDecodeError, tomllib.TOMLDecodeError) as error:
        raise ConfigFileSyntaxError(line=error.lineno, column=error.colno) from None
    # 文字コードの誤り・深すぎる入れ子など、位置を持たない失敗
    except ValueError, RecursionError:
        raise ConfigFileSyntaxError from None


def _text(value: PlainValue) -> str | None:
    """値を表に表示する文字列にする（空でない辞書・配列と、対応しない型は `None`）。"""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str):
        return value or '""'
    # 指数を使用しない 10 進の文字列（無限大と非数は `str` の表記）
    if isinstance(value, float) and isfinite(value):
        return f"{Decimal(repr(value)):f}"
    if isinstance(value, int | float):
        return str(value)
    # datetime は date の派生クラス。時刻は TOML のみが返却する
    if isinstance(value, date | time):
        return value.isoformat()
    if value == []:
        return "[]"
    return "{}" if value == {} else None


def find_default(values: PlainMapping, key: str) -> str | list[str] | None:
    """設定ファイルの値からキーの値をたどり、表に表示する文字列にする（取得できなければ `None`）。"""
    value: PlainValue = values
    for step in key.removesuffix(ARRAY_SUFFIX).split("."):
        # 辞書でない値の配下・無いキー: 取得できない
        if not isinstance(value, Mapping) or step not in value:
            return None
        value = value[step]
    if not isinstance(value, list) or not value:
        return _text(value)
    # 辞書か配列を含む配列: 要素の中の秘密の値の露出を防ぐため表示しない
    if any(isinstance(item, Mapping | list) for item in value):
        return None
    texts = [_text(item) for item in value]
    return None if None in texts else [text for text in texts if text is not None]


def _with_column(schema: PlainMapping, column: DefaultColumn) -> PlainMapping:
    """配列の要素のスキーマに、既定値の列の定義を加える（既にあれば変更しない）。"""
    tables = mapping_of(schema.get("properties"))
    table = mapping_of(tables.get(column.table))
    item = mapping_of(table.get("items"))
    properties = mapping_of(item.get("properties"))
    if column.key in properties:
        return schema
    keys = list(properties)
    # 基準の列が無いスキーマ: 末尾に加える
    position = (
        keys.index(column.anchor) + column.after if column.anchor in properties else len(keys)
    )
    entries = list(properties.items())
    entries.insert(position, (column.key, {"title": column.title, "type": "string"}))
    return {
        **schema,
        "properties": {
            **tables,
            column.table: {**table, "items": {**item, "properties": dict(entries)}},
        },
    }


def add_config_defaults(
    data: PlainMapping, schema: PlainMapping, files: Mapping[str, PlainMapping]
) -> tuple[PlainDict, PlainDict]:
    """設計書が値を持たない行に既定値を加えた文書の値と、列の定義を加えたスキーマを作成する。"""
    shown: PlainDict = dict(data)
    for column in DEFAULT_COLUMNS:
        # 行は辞書でハッシュを持たないため、同じオブジェクトかで対応させる
        found = {
            id(row): default
            for row, file, key in _missing_rows(data, column)
            if (default := find_default(files.get(file, {}), key)) is not None
        }
        if found:
            shown[column.table] = [
                {**row, column.key: found[id(row)]}
                if isinstance(row, Mapping) and id(row) in found
                else row
                for row in sequence_of(data.get(column.table))
            ]
        schema = _with_column(schema, column)
    return shown, dict(schema)


async def _fetch(
    client: ProjectIndexClient, source_id: str, path: str, ref: str | None
) -> PlainMapping:
    """設定ファイルを取得して読み込む（使用できなければ空にし、理由を値を含めずにログへ出力する）。"""
    try:
        found = await client.file(source_id, path, ref=ref)
        return await asyncio.to_thread(load_config_file, found.content, path)
    # 無いファイル: 該当する設計書が多く、表示のたびに出力するとほかの警告が埋もれるため出力しない
    except DocumentNotFoundError:
        return {}
    except FileTooLargeError:
        reason = "大きさの上限の超過"
    except ConfigFileSyntaxError as error:
        reason = str(error)
    except ProjectIndexUnreachableError as error:
        # つながらない・時間切れ: 文書を取得できない場合と同じく呼び出し元へ伝える
        if error.kind != "unsupported":
            raise
        reason = "ファイルの取得の経路が無い"
    logger.warning("設定ファイルを使用できません（%s・%s）: %s", source_id, path, reason)
    return {}


async def with_config_defaults(
    client: ProjectIndexClient, view: SourceView, detail: DocumentDetail, *, ref: str | None
) -> tuple[SourceView, DocumentDetail]:
    """設定の設計書に設定ファイルの既定値を加えた、変換用の配信元の表示の設定と文書の詳細を返却する。"""
    document = detail.document
    row = view.row(document.kind) if document is not None else None
    # 設定の設計書でない文書・配信元の変換を使用する種類: そのまま変換する
    if (
        document is None
        or row is None
        or row.converter is not None
        or row.schema.get("x-kind") != CONFIG_KIND
    ):
        return view, detail
    paths = list_config_files(document.data)
    if not paths:
        return view, detail
    try:
        async with asyncio.TaskGroup() as group:
            tasks = {path: group.create_task(_fetch(client, view.id, path, ref)) for path in paths}
    except ExceptionGroup as group_error:
        # 呼び出し元へは最初の例外をそのまま伝える
        raise group_error.exceptions[0] from None
    files = {path: task.result() for path, task in tasks.items()}
    data, schema = add_config_defaults(document.data, row.schema, files)
    shown_row = dataclasses.replace(row, schema=schema)
    return (
        dataclasses.replace(
            view, documents=[shown_row if item is row else item for item in view.documents]
        ),
        dataclasses.replace(detail, document=dataclasses.replace(document, data=data)),
    )
