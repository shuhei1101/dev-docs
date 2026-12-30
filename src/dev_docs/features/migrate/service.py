"""`dev-docs migrate` の対象の決定・手順の一覧・適用。"""

from __future__ import annotations

import logging
import re
from collections.abc import Mapping, Sequence
from datetime import datetime
from pathlib import Path

from pydantic import ValidationError
from ruamel.yaml.comments import CommentedMap
from ruamel.yaml.scalarstring import DoubleQuotedScalarString

from dev_docs.features.admin.service import version_state
from dev_docs.features.migrate.steps import apply_step, load_steps
from dev_docs.features.migrate.types import (
    BACKUP_FORMAT,
    BACKUP_TIME_FORMAT,
    UNCONFIRMED_SAVE_GUIDE,
    ConfigNewerError,
    DestructiveStepBlockedError,
    LegacySourceRow,
    MigrationConfigInvalidError,
    MigrationFailedError,
    MigrationOutcome,
    MigrationStep,
    MigrationTarget,
    ProjectIndexUnreachableMigrationError,
    SourcesPort,
)
from dev_docs.features.settings.query import (
    SETTINGS_VERSION,
    config_path,
    validate_terminal_config,
)
from dev_docs.features.settings.types import DefaultTimeouts
from dev_docs.integrations.project_index import models
from dev_docs.integrations.project_index.types import OUTSIDE_READ_DEFAULT, SettingsSourcesView
from dev_docs.shared.errors import (
    InvalidArgumentError,
    ProjectIndexRejectedError,
    ProjectIndexResponseError,
    ProjectIndexUnreachableError,
)
from dev_docs.shared.files import replace_file
from dev_docs.shared.hashing import content_hash
from dev_docs.shared.plain_value import PlainDict, PlainValue, object_items, sequence_of
from dev_docs.shared.yaml_io import (
    YamlLoadError,
    dump_roundtrip,
    load_roundtrip,
    load_yaml,
    roundtrip_entries,
)

logger = logging.getLogger(__name__)

PROJECT_INDEX_KEY = "project_index"
SOURCES_KEY = "sources"
HTTP_CONFLICT = 409
# 保存の違反の `errors[].path` のうち、送信した行の位置を指す先頭
SENT_ROW_PATH = re.compile(r"\Asources\[(\d+)\]")
# project-index が配信していない `id` 省略の行の `id` に返却する状態の ID
PLACEHOLDER_ID = re.compile(r"\Asources\[\d+\]\Z")


def resolve_target(*, env: Mapping[str, str]) -> MigrationTarget:
    """移し替える端末の設定を決める。"""
    return MigrationTarget(kind="settings", file=config_path(env), current=SETTINGS_VERSION)


def plan_migration(target: MigrationTarget) -> tuple[CommentedMap, list[MigrationStep]]:
    """対象の `version` を読み込み、適用する手順を求める。"""
    try:
        data = load_roundtrip(target.file.read_text(encoding="utf-8"), file=str(target.file))
    except (OSError, YamlLoadError) as error:
        raise MigrationConfigInvalidError(f"{target.file}: {error}") from error
    entries = roundtrip_entries(data)
    version = str(entries["version"]) if "version" in entries else ""
    if not version.isdecimal():
        raise MigrationConfigInvalidError(
            f"{target.file}: version が整数の文字列で記載されていません"
        )
    state = version_state(version, target.current)
    # 新しすぎる設定は移し替えない
    if state == "newer":
        raise ConfigNewerError(
            f"{target.file}: 設定のバージョン {version} が dev-docs で読み込める {target.current}"
            " より新しい。dev-docs を更新してください"
        )
    if state == "current":
        return data, []
    return data, load_steps(target.kind, mine=version, current=target.current)


def export_sources(
    data: CommentedMap, port: SourcesPort, project_index: str
) -> tuple[list[str], list[str]]:
    """`sources` の行を project-index の端末の設定の今の行に加えて 1 回で保存し、移した行を除く。

    移さなかった行の ID と、ID を求められなかった行の `config` を返却する。
    """
    view = _fetch(port)
    current = _current_rows(view)
    rows = roundtrip_entries(data).get(SOURCES_KEY)
    kept_rows: list[object] = []
    kept: list[str] = []
    unresolved: list[str] = []
    adding: list[tuple[str, LegacySourceRow]] = []
    for row in object_items(rows):
        plain = _plain_row(row)
        # 前のバージョンの行として読めない行: ID を求められない行と同じく残す
        try:
            legacy = LegacySourceRow.model_validate(plain)
        except ValidationError:
            kept_rows.append(row)
            unresolved.append(_config_label(plain.get("config")))
            continue
        source_id = _source_id(legacy)
        # project-index と同じ求め方で ID を求められない行は、照らせないため移さない
        if source_id is None:
            kept_rows.append(row)
            unresolved.append(", ".join(legacy.config))
            continue
        if source_id in current:
            # 同じ ID で内容の違う行は、どちらが正しいか決められないため残す
            if current[source_id] != _content(legacy):
                kept_rows.append(row)
                kept.append(source_id)
            continue
        adding.append((source_id, legacy))
    if adding:
        _save(port, view, adding)
    if kept_rows:
        data[SOURCES_KEY] = kept_rows
    elif SOURCES_KEY in data:
        del data[SOURCES_KEY]
    if PROJECT_INDEX_KEY not in data:
        data[PROJECT_INDEX_KEY] = project_index
    return kept, unresolved


def _fetch(port: SourcesPort) -> SettingsSourcesView:
    """project-index の端末の設定を取得し、取得できないことを移し替えの例外に変える。"""
    try:
        return port.fetch()
    except ProjectIndexUnreachableError as error:
        raise _unreachable(error) from error
    except (ProjectIndexResponseError, ProjectIndexRejectedError, InvalidArgumentError) as error:
        raise MigrationFailedError(str(error.message)) from error


def _unreachable(
    error: ProjectIndexUnreachableError, *, unconfirmed: bool = False
) -> ProjectIndexUnreachableMigrationError:
    """project-index から受け取れなかったことを、移し替えの例外にする。"""
    return ProjectIndexUnreachableMigrationError(
        error.address, error.reason, unconfirmed=unconfirmed, loading=error.kind == "loading"
    )


def _save(
    port: SourcesPort, view: SettingsSourcesView, adding: list[tuple[str, LegacySourceRow]]
) -> None:
    """取得した行に加える行を足し、取得したときの内容のバージョンで照合して 1 回で保存する。"""
    payload = [_sent_row(_view_row(row)) for row in view.rows] + [
        _sent_row(row) for _, row in adding
    ]
    ids = [_view_id(view, index) for index in range(len(view.rows))] + [
        source_id for source_id, _ in adding
    ]
    try:
        port.save(payload, view.version)
    except ProjectIndexUnreachableError as error:
        # 配信元を読み込み中: 保存は処理されていないため、確認せずに停止する
        if error.kind == "loading":
            raise _unreachable(error) from error
        # 保存した後の読み直しを待てなかっただけのことがあるため、取得し直して確かめる
        unconfirmed = error.outcome_unknown
        try:
            again = port.fetch()
        except ProjectIndexUnreachableError as retry:
            raise _unreachable(retry, unconfirmed=unconfirmed) from retry
        except (ProjectIndexResponseError, InvalidArgumentError) as retry:
            guide = f"\n{UNCONFIRMED_SAVE_GUIDE}" if unconfirmed else ""
            raise MigrationFailedError(f"{retry.message}{guide}") from retry
        saved = _current_rows(again)
        if all(saved.get(source_id) == _content(row) for source_id, row in adding):
            return
        raise _unreachable(error, unconfirmed=unconfirmed) from error
    except (InvalidArgumentError, ProjectIndexRejectedError) as error:
        lines = [f"project-index が {error.status} を返しました: {error.message}"]
        for violation in error.violations:
            match = SENT_ROW_PATH.match(violation.path)
            if match and int(match[1]) < len(ids):
                lines.append(f"{ids[int(match[1])]}: {violation.rule}")
            else:
                lines.append(f"{violation.path}: {violation.rule}")
        raise MigrationFailedError("\n".join(lines)) from error
    except ProjectIndexResponseError as error:
        message = str(error.message)
        if error.status_code == HTTP_CONFLICT:
            message += (
                "\n取得した後に project-index の端末の設定が変わりました。"
                "dev-docs migrate をやり直してください。"
            )
        raise MigrationFailedError(message) from error


def _current_rows(view: SettingsSourcesView) -> dict[str, PlainDict]:
    """取得した行を、配信元の ID ごとの比べる内容にする（ID を求められない行は除く）。"""
    current: dict[str, PlainDict] = {}
    for index, row in enumerate(view.rows):
        source_id = _view_id(view, index)
        if source_id is not None:
            current.setdefault(source_id, _content(_view_row(row)))
    return current


def _view_id(view: SettingsSourcesView, index: int) -> str | None:
    """取得した行の配信元の ID を、行の `id`、無ければ `config` の `name` で求める。

    状態の ID は、配信していない `id` 省略の行で `sources[{n}]` になり、project-index の照合と
    違う値になるため使用しない。
    """
    return _source_id(_view_row(view.rows[index]))


def _view_row(row: models.SettingsSourceRow) -> LegacySourceRow:
    """取得した行を、端末の設定の行のキーだけの行にする（`None` の値のキーは持たない）。"""
    return LegacySourceRow.model_validate(
        row.model_dump(
            mode="json",
            include={"id", "config", "enabled", "scope", "outside_read", "storage"},
            exclude_none=True,
        )
    )


def _source_id(row: LegacySourceRow) -> str | None:
    """行の配信元の ID を、`id`、無ければ `config` の配信元の設定を重ねた `name` で求める。"""
    own_id = _own_id(row)
    if own_id is not None:
        return own_id
    merged: PlainDict = {}
    for item in row.config:
        # 読めない設定のファイルは飛ばし、読めたファイルだけを重ねる（project-index と同じ）
        try:
            value = load_yaml(Path(item).expanduser().read_text(encoding="utf-8"))
        except OSError, YamlLoadError:
            continue
        if isinstance(value, Mapping):
            merged.update(value)
    name = merged.get("name")
    return name if isinstance(name, str) and name else None


def _own_id(row: LegacySourceRow) -> str | None:
    """行が持つ `id` を返却する。`sources[{n}]` の書式は状態の ID のため、`id` を省いた行とする。"""
    if not row.id or PLACEHOLDER_ID.match(row.id):
        return None
    return row.id


def _content(row: LegacySourceRow) -> PlainDict:
    """行の内容を、既定値と同じキーを除いた `config`・`enabled`・`scope`・`outside_read`・`storage` にする。"""
    content: PlainDict = {"config": list(row.config)}
    if row.enabled is not True:
        content["enabled"] = row.enabled
    if row.outside_read != OUTSIDE_READ_DEFAULT:
        content["outside_read"] = row.outside_read
    if row.storage:
        content["storage"] = row.storage
    scope = row.scope
    # 辞書の作業場所: 既定値と違う `read`・`write` だけを比べる
    if isinstance(scope, Mapping):
        read = scope.get("read")
        if read and isinstance(read, Sequence):
            content["read"] = list(read)
        write = scope.get("write")
        if write is not None and isinstance(write, Sequence):
            content["write"] = list(write)
    # 辞書でない作業場所: そのまま比べる（無い・空は既定値として比べない）
    elif scope:
        content["scope"] = scope
    return content


def _sent_row(row: LegacySourceRow) -> PlainDict:
    """行を、保存で送信する `id`・`config`・`enabled`・`scope`・`outside_read`・`storage` のキーだけにする。"""
    sent: PlainDict = {}
    own_id = _own_id(row)
    if own_id is not None:
        sent["id"] = own_id
    sent["config"] = list(row.config)
    # 元の行が持っていたキーだけを、値を変えずに送信する
    for key in ("enabled", "scope", "outside_read", "storage"):
        if key in row.model_fields_set:
            sent[key] = getattr(row, key)
    return sent


def _plain_row(row: object) -> PlainDict:
    """往復編集の行を素の辞書にする（辞書でなければ空の辞書）。"""
    if isinstance(row, CommentedMap):
        loaded = load_yaml(dump_roundtrip(row))
        return dict(loaded) if isinstance(loaded, Mapping) else {}
    return dict(row) if isinstance(row, Mapping) else {}  # pyright: ignore[reportUnknownArgumentType]


def _config_label(value: PlainValue) -> str:
    """行の `config` を、`unresolved` に加える文字列にする（配列は `, ` でつなぎ、文字列はそのまま）。"""
    if isinstance(value, str):
        return value
    return ", ".join(str(item) for item in sequence_of(value))


def apply_migration(
    target: MigrationTarget,
    data: CommentedMap,
    steps: list[MigrationStep],
    *,
    allow_destructive: bool,
    sources_port: SourcesPort | None,
    project_index: str,
    defaults: DefaultTimeouts,
    now: datetime,
) -> MigrationOutcome:
    """手順を全て適用して新しいスキーマで検証し、バックアップを取ってから 1 回だけ書き込む。"""
    # 破壊的な手順は、許されたときだけ適用する
    destructive = [step for step in steps if step.destructive]
    if destructive and not allow_destructive:
        lines = [f"{step.version}: {step.description}" for step in destructive]
        raise DestructiveStepBlockedError(
            "\n".join(["破壊的な手順があります", *lines, "--allow-destructive で適用できます"])
        )
    # 読み込んだ後にファイルが変わっていないかを、読み込んだ内容との比較とハッシュで確認する
    original = target.file.read_text(encoding="utf-8")
    if dump_roundtrip(load_roundtrip(original)) != dump_roundtrip(data):
        raise MigrationFailedError(f"{target.file}: 読み込んだ後に変わったため書き換えません")
    digest = content_hash(original)
    kept: list[str] = []
    unresolved: list[str] = []
    for step in steps:
        if step.op == "export_sources" and sources_port is not None:
            kept, unresolved = export_sources(data, sources_port, project_index)
            continue
        apply_step(data, step)
    entries = roundtrip_entries(data)
    previous_version = str(entries["version"])
    entries["version"] = DoubleQuotedScalarString(target.current)
    text = dump_roundtrip(data)
    violations = validate_terminal_config(load_yaml(text), defaults=defaults)
    # 適用した結果が新しいスキーマに違反するときは書き込まない
    if violations:
        raise MigrationFailedError("\n".join(f"{v.path}: {v.rule}" for v in violations))
    if content_hash(target.file.read_text(encoding="utf-8")) != digest:
        raise MigrationFailedError(f"{target.file}: 読み込んだ後に変わったため書き換えません")
    backup = target.file.with_name(
        BACKUP_FORMAT.format(name=target.file.name, time=now.strftime(BACKUP_TIME_FORMAT))
    )
    replace_file(backup, original)
    replace_file(target.file, text)
    logger.info(
        "設定を移し替えた（%s・%s から %s・バックアップ %s・移さなかった行 %s・ID を求められなかった行 %s）",
        target.file,
        previous_version,
        target.current,
        backup,
        kept,
        unresolved,
    )
    return MigrationOutcome(backup=backup, kept=kept, unresolved=unresolved)
