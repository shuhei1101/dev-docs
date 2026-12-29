"""設定の移し替えの手順・対象・例外の型と終了コード。"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, ClassVar, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from dev_docs.integrations.project_index.types import OUTSIDE_READ_DEFAULT
from dev_docs.main import EXIT_CONFIG_INVALID
from dev_docs.shared.plain_value import PlainDict, PlainValue

if TYPE_CHECKING:
    from dev_docs.integrations.project_index.types import SettingsSourcesView

# パッケージの中の手順のフォルダ。`{MIGRATIONS_DIR}/{kind}/{バージョン}/steps.yaml` を読み込む
MIGRATIONS_DIR = "migrations"
STEPS_FILE = "steps.yaml"
# 対象と同じフォルダに配置するバックアップの名前。時刻は `%Y%m%dT%H%M%S`
BACKUP_FORMAT = "{name}.bak-{time}"
BACKUP_TIME_FORMAT = "%Y%m%dT%H%M%S"
EXIT_MIGRATION_FAILED = 4
EXIT_DESTRUCTIVE_BLOCKED = 5
EXIT_CONFIG_NEWER = 6
EXIT_PROJECT_INDEX_UNREACHABLE = 7
# sources を project-index へ移す手順を持つ端末の設定の version
SOURCES_EXPORT_VERSION = "2"
# 保存の要求を送信した後に失敗し、保存を確認できない場合の案内
UNCONFIRMED_SAVE_GUIDE = (
    "保存の応答を待てず、保存を確認できませんでした。保存は後から反映されることがあります。"
    "再実行すると、保存済みの行は移した行として扱います。"
)


@dataclass(frozen=True)
class MigrationStep:
    """`steps.yaml` の 1 行。"""

    version: str
    op: Literal["rename", "add", "delete", "lift", "unwrap", "export_sources"]
    path: str
    description: str
    to: str | None = None
    value: PlainValue = None
    match: PlainDict | None = None
    take: str | None = None

    @property
    def destructive(self) -> bool:
        """値を捨てる手順か（値を指さない削除）。"""
        return self.op == "delete" and self.value is None


@dataclass(frozen=True)
class MigrationTarget:
    """移し替える設定のファイルと種類。"""

    kind: Literal["settings"]
    file: Path
    current: str


@dataclass(frozen=True)
class MigrationOutcome:
    """バックアップのパスと、project-index へ移さなかった行。"""

    backup: Path
    kept: list[str] = field(default_factory=list)
    # `id` を省き、配信元の設定の `name` も求められずに `sources` に残した行の `config`
    unresolved: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class SourcesPort:
    """`export_sources` の手順が呼ぶ project-index の端末の設定の取得と照合つきの保存。"""

    fetch: Callable[[], SettingsSourcesView]
    # 行と内容のバージョンを受ける照合つきの保存
    save: Callable[[list[PlainDict], str | None], None]


class MigrationError(Exception):
    """`dev-docs migrate` が終了コードに対応させる例外の基底。"""

    exit_code: ClassVar[int]


class MigrationConfigInvalidError(MigrationError):
    """対象の設定が無い・読み込めない・`version` が無い。"""

    exit_code = EXIT_CONFIG_INVALID


class MigrationFailedError(MigrationError):
    """手順を適用できない、新しいスキーマに違反する、書き込む前にファイルが変わった。"""

    exit_code = EXIT_MIGRATION_FAILED


class DestructiveStepBlockedError(MigrationError):
    """破壊的な手順があり `--allow-destructive` が無い。"""

    exit_code = EXIT_DESTRUCTIVE_BLOCKED


class ConfigNewerError(MigrationError):
    """対象の `version` が読み込めるバージョンより新しい。"""

    exit_code = EXIT_CONFIG_NEWER


class ProjectIndexUnreachableMigrationError(MigrationError):
    """`export_sources` の手順で、project-index の端末の設定の API につながらない・保存を確認できない。"""

    exit_code = EXIT_PROJECT_INDEX_UNREACHABLE

    def __init__(
        self, address: str, reason: str, *, unconfirmed: bool = False, loading: bool = False
    ) -> None:
        # 配信元を読み込み中: project-index は起動しているため、読み込みの終了後の再実行を案内する
        if loading:
            lines = [
                f"project-index（{address}）が配信元を読み込み中です。{reason}",
                "読み込みが終わってから、dev-docs migrate を再実行してください。",
            ]
        else:
            lines = [
                f"project-index（{address}）に接続できませんでした。{reason}",
                "project-index を起動してから、dev-docs migrate を再実行してください。",
            ]
        if unconfirmed:
            lines.append(UNCONFIRMED_SAVE_GUIDE)
        super().__init__("\n".join(lines))
        self.address = address
        self.reason = reason
        self.unconfirmed = unconfirmed
        self.loading = loading


class LegacySourceRow(BaseModel):
    """`export_sources` の手順が移す、端末の設定の `sources[]` の 1 行と、取得した project-index の行。

    前のバージョンの設定は今のスキーマで検証しないため、`id` の数は文字列にし、
    `enabled`・`scope`・`outside_read`・`storage` は素の値のまま受けて値を変えずに保存で送信する。
    """

    model_config = ConfigDict(extra="ignore", coerce_numbers_to_str=True)

    # `sources[{n}]` の書式は状態の ID のため、`id` を省いた行として扱う
    id: str | None = None
    config: list[str] = Field(default_factory=list[str])
    enabled: PlainValue = True
    scope: PlainValue = None
    outside_read: PlainValue = OUTSIDE_READ_DEFAULT
    storage: PlainValue = None

    @field_validator("config", mode="before")
    @classmethod
    def _config_list(cls, value: object) -> object:
        """文字列 1 つは要素 1 つの配列、`None` は空の配列、配列は要素ごとに文字列にする。"""
        # 文字列 1 つ: 要素 1 つの配列
        if isinstance(value, str):
            return [value]
        # 省いた: 空の配列
        if value is None:
            return []
        # 配列: 要素を文字列にする
        if isinstance(value, list):
            return [str(item) for item in value]  # pyright: ignore[reportUnknownVariableType, reportUnknownArgumentType]
        # それ以外: 検証で失敗させる
        return value
