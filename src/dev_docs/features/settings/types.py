"""端末の設定の型。"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, ClassVar, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from dev_docs.features.lifecycle.types import COMMAND_TIMEOUT_SEC
from dev_docs.integrations.project_index.client import (
    PROJECT_INDEX_DEFAULT,
    PROJECT_INDEX_TIMEOUT_SEC,
    PROJECT_INDEX_WRITE_TIMEOUT_SEC,
)
from dev_docs.integrations.project_index.types import OUTSIDE_READ_DEFAULT
from dev_docs.shared.api_model import ApiModel
from dev_docs.shared.errors import DevDocsError, Violation
from dev_docs.shared.plain_value import PlainDict, PlainMapping, mapping_of

if TYPE_CHECKING:
    from dev_docs.integrations.project_index.types import (
        SettingsSourcesView as ProjectIndexSettingsView,
    )
    from dev_docs.integrations.project_index.types import SourceState, SourceStateKind


# 文書の取得全体を待つ上限の既定値（秒）
DOCUMENT_FETCH_TIMEOUT_SEC = 60.0
# 画面が mdmark の読み込みを待つ上限の既定値（秒）。画面の screen-timeouts.ts の既定値と同じ値にする。
# Slow 3G で v0.17.1 を読み込む時間（8.8 秒）に余裕 50% を加えて切り上げた値。転送量が変わったら同じ式で決め直す
MDMARK_LOAD_TIMEOUT_SEC = 15.0
# 最も長い内側の待ちに加えて、停止の待ちと画面の API の待ちの既定値にする秒数
OUTER_MARGIN_SEC = 60.0


class SourceScope(BaseModel):
    """`sources[].scope` の `read`・`write`。"""

    model_config = ConfigDict(extra="forbid")

    read: list[str] = Field(default_factory=list)
    write: list[str] | None = None


class SourceStorage(BaseModel):
    """`sources[].storage`（読み書きの方法）。"""

    model_config = ConfigDict(extra="forbid")

    type: Literal["git", "disk"]


type SettingsStatusKind = Literal["serving", "not_served", "disabled", "pending_reload"]


def settings_status(kind: SourceStateKind) -> SettingsStatusKind:
    """端末の設定の API の状態を画面の状態にする。`loading` は再読み込み待ちとして扱う。"""
    return "pending_reload" if kind == "loading" else kind


class SourceEntry(BaseModel):
    """設定画面が送信する `sources[]` の 1 行（project-index の端末の設定の行の構造）。"""

    model_config = ConfigDict(extra="forbid")

    config: list[str]
    id: str | None = None
    enabled: bool = True
    scope: SourceScope = SourceScope()
    outside_read: bool = OUTSIDE_READ_DEFAULT
    # `None` は送信しない（project-index がファイルの同じ配信元の行の今の値で埋める）
    storage: SourceStorage | None = None

    @field_validator("config", mode="before")
    @classmethod
    def _as_list(cls, value: object) -> object:
        """文字列 1 つで記載されたときも配列にする。"""
        return [value] if isinstance(value, str) else value


class ProjectIndexTimeouts(BaseModel):
    """project-index の応答を待つ上限（秒）。"""

    model_config = ConfigDict(frozen=True)

    read_sec: float
    write_sec: float


class DocumentTimeouts(BaseModel):
    """文書の取得全体を待つ上限（秒）。"""

    model_config = ConfigDict(frozen=True)

    fetch_sec: float


class UpdateTimeouts(BaseModel):
    """更新のコマンド 1 つを待つ上限（秒）。"""

    model_config = ConfigDict(frozen=True)

    command_sec: float


class ShutdownTimeouts(BaseModel):
    """停止するときに処理中の要求を待つ上限（秒）。"""

    model_config = ConfigDict(frozen=True)

    wait_sec: float


class ScreenTimeouts(BaseModel):
    """画面が待つ上限（秒）。"""

    model_config = ConfigDict(frozen=True)

    api_sec: float
    mdmark_sec: float


class DefaultScreenTimeouts(BaseModel):
    """既定値のファイルが持つ、画面が待つ上限（秒）。`api_sec` は計算で決まるため持たない。"""

    model_config = ConfigDict(frozen=True)

    mdmark_sec: float


class DefaultTimeouts(BaseModel):
    """既定値のファイルの `timeouts`。"""

    model_config = ConfigDict(frozen=True)

    project_index: ProjectIndexTimeouts
    document: DocumentTimeouts
    update: UpdateTimeouts
    screen: DefaultScreenTimeouts


class TerminalDefaults(BaseModel):
    """検証に合格した既定値のファイル（`config/defaults.yaml`）。"""

    model_config = ConfigDict(frozen=True)

    port: int
    bind: str
    project_index: str
    timeouts: DefaultTimeouts


def _longest_inner(project_index: ProjectIndexTimeouts, document: DocumentTimeouts) -> float:
    """画面の API の処理が待つ上限のうち、最も長い秒数を返却する。"""
    return max(project_index.read_sec, project_index.write_sec, document.fetch_sec)


class TerminalTimeouts(BaseModel):
    """端末の設定の `timeouts` に、既定値と計算した外側の値を埋めたもの。"""

    model_config = ConfigDict(frozen=True)

    project_index: ProjectIndexTimeouts
    document: DocumentTimeouts
    update: UpdateTimeouts
    shutdown: ShutdownTimeouts
    screen: ScreenTimeouts

    def longest_inner_sec(self) -> float:
        """画面の API の処理が待つ上限のうち、最も長い秒数を返却する。"""
        return _longest_inner(self.project_index, self.document)


def resolve_timeouts(value: PlainMapping, *, defaults: DefaultTimeouts) -> TerminalTimeouts:
    """端末の設定の `timeouts` の値に、既定値と計算した外側の値を埋める。"""
    # 1. 内側の値: 指定が無ければ既定値にする
    project_index = ProjectIndexTimeouts.model_validate(mapping_of(value.get("project_index")))
    document = DocumentTimeouts.model_validate(mapping_of(value.get("document")))
    # 2. 外側の値の既定値: 最も長い内側の待ちに余裕を加える
    outer = _longest_inner(project_index, document) + OUTER_MARGIN_SEC
    shutdown: PlainDict = {"wait_sec": outer, **mapping_of(value.get("shutdown"))}
    screen: PlainDict = {"api_sec": outer, **mapping_of(value.get("screen"))}
    # 3. 指定された外側の値は、計算した値より優先する
    return TerminalTimeouts(
        project_index=project_index,
        document=document,
        update=UpdateTimeouts.model_validate(mapping_of(value.get("update"))),
        shutdown=ShutdownTimeouts.model_validate(shutdown),
        screen=ScreenTimeouts.model_validate(screen),
    )


class TerminalConfig(BaseModel):
    """検証に合格して既定値を埋めた端末の設定。"""

    model_config = ConfigDict(frozen=True, arbitrary_types_allowed=True)

    file: Path
    version: str
    clone: Path
    state_dir: Path
    log_dir: Path
    # 画面が読み込む mdmark のバージョン（develop・タグ・commit の SHA）
    mdmark_version: str
    port: int
    bind: str
    project_index: str
    leftover_sources: list[str] = Field(default_factory=list)
    timeouts: TerminalTimeouts


class SettingsSourcesRequest(ApiModel):
    """PUT `/_api/settings/sources` の本文。"""

    model_config = ConfigDict(extra="forbid")

    sources: list[SourceEntry]
    # 画面が端末の設定の取得か前の保存で受けた内容のバージョン。`None` は照合しない
    expected_version: str | None = None


class SourceViolation(ApiModel):
    """検証で除外した理由 1 件。"""

    path: str
    reason: str


class SourceConfigVersion(ApiModel):
    """設定のバージョンとサーバーが読み込めるバージョン。"""

    config: str
    server: str


class SettingsSourceStatus(ApiModel):
    """再読み込みした後の配信元 1 つの状態。"""

    id: str | None
    status: SettingsStatusKind
    errors: list[SourceViolation] = Field(default_factory=list)
    config_version: SourceConfigVersion | None = None


class SettingsSourcesResponse(ApiModel):
    """再読み込みした後の配信元ごとの状態。"""

    sources: list[SettingsSourceStatus]
    # 保存した後の端末の設定の内容のバージョン
    version: str | None = None

    @classmethod
    def from_states(cls, states: list[SourceState]) -> SettingsSourcesResponse:
        """project-index の配信元の状態の並びから作る。"""
        items: list[SettingsSourceStatus] = []
        for status in states:
            item = SettingsSourceStatus(
                id=status.id,
                status=settings_status(status.status),
                errors=(
                    [SourceViolation(path=v.path, reason=v.rule) for v in status.errors]
                    if status.status == "not_served"
                    else []
                ),
            )
            if status.config_version is not None:
                config, server = status.config_version
                item.config_version = SourceConfigVersion(config=config, server=server)
            items.append(item)
        return cls(sources=items)

    @classmethod
    def from_view(cls, view: ProjectIndexSettingsView) -> SettingsSourcesResponse:
        """project-index の端末の設定の取得の結果の状態と内容のバージョンから作る。"""
        return cls(sources=cls.from_states(view.states).sources, version=view.version)


class SettingsSourceRow(ApiModel):
    """端末の設定の取得の `sources[]` の 1 行（行の値に配信元の状態を重ねたもの）。"""

    id: str | None
    config: list[str]
    enabled: bool
    scope: SourceScope
    status: SettingsStatusKind
    errors: list[SourceViolation] = Field(default_factory=list)
    config_version: SourceConfigVersion | None = None
    outside_read: bool = OUTSIDE_READ_DEFAULT
    storage: SourceStorage | None = None


class SettingsSourcesView(ApiModel):
    """GET `/_api/settings/sources` の応答。"""

    settings_path: str
    sources: list[SettingsSourceRow]
    # project-index の端末の設定の内容のバージョン（ファイル全体の内容のハッシュ）
    version: str | None = None


@dataclass(kw_only=True)
class TerminalConfigInvalidError(DevDocsError):
    """端末の設定が無い・YAML として読み込めない・スキーマに違反すること。"""

    status: ClassVar[int] = 422
    file: Path = Path()
    violations: list[Violation] = field(default_factory=list)
