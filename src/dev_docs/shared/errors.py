"""開発ドキュメントサーバーのエラーの階層。

呼び出し側へ返却する失敗は、機能によらず、このファイルの `DevDocsError` の子クラスで送出する。
"""

from __future__ import annotations

import dataclasses
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import ClassVar, Literal, cast, override

from dev_docs.shared.plain_value import PlainDict, PlainValue


def timeout_setting_guide(key: str) -> str:
    """待つ上限を変更する端末の設定のキーを案内する文を作る。"""
    return f"上限は、端末の設定の {key} で変更できます。"


def timeout_reason(limit: float, key: str) -> str:
    """待つ上限の秒数と設定のキーから、時間切れの理由の文を作る。"""
    return f"待つ上限の {limit:g} 秒を超えました。{timeout_setting_guide(key)}"


@dataclass(frozen=True, slots=True, kw_only=True)
class Violation:
    """違反 1 件の項目のパス・決まり・修正方法。"""

    path: str
    rule: str
    fix: str = ""
    index: int | None = None
    doc: str | None = None


@dataclass(kw_only=True)
class DevDocsError(Exception):
    """MCP の isError と画面の problem+json に変換するエラーの基底。"""

    message: str = ""
    next_steps: list[str] = field(default_factory=list)
    # 書き込みの要求を送信した後の失敗で、書き込まれたかが分からないか
    outcome_unknown: bool = False
    status: ClassVar[int] = 500

    @override
    def __str__(self) -> str:
        return self.message

    @property
    def name(self) -> str:
        """クラスの名前（MCP の本文の先頭と problem+json の type の末尾に出す）。"""
        return type(self).__name__

    def http_status(self) -> int:
        """problem+json の状態コード（既定はクラスの `status`）。"""
        return self.status

    def details(self) -> PlainDict:
        """子クラスが持つ追加のプロパティを辞書で返却する。"""
        base = {item.name for item in dataclasses.fields(DevDocsError)}
        result: PlainDict = {}
        for item in dataclasses.fields(self):
            if item.name in base:
                continue
            result[item.name] = _plain(getattr(self, item.name))
        return result


def _plain(value: object) -> PlainValue:
    """違反の dataclass を辞書に、パスを文字列にし、配列と辞書は中身を再帰で変換する。"""
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        fields: dict[str, object] = dataclasses.asdict(value)
        return {key: _plain(item) for key, item in fields.items()}
    if isinstance(value, Path):
        return str(value)
    # 文字列を除く配列は要素ごとに変換する
    if isinstance(value, Sequence) and not isinstance(value, str):
        return [_plain(item) for item in cast(Sequence[object], value)]
    # 辞書はキーを文字列にして値を変換する
    if isinstance(value, Mapping):
        return {
            str(key): _plain(item) for key, item in cast(Mapping[object, object], value).items()
        }
    # 残りはスカラー（str・int・float・bool・None など）としてそのまま返却する
    return cast(PlainValue, value)


@dataclass(kw_only=True)
class UnknownSourceError(DevDocsError):
    """無い配信元。"""

    status: ClassVar[int] = 404
    source_id: str = ""


@dataclass(kw_only=True)
class SourceNotServedError(DevDocsError):
    """配信していない配信元。"""

    status: ClassVar[int] = 404
    violations: list[Violation] = field(default_factory=list)
    disabled: bool = False


@dataclass(kw_only=True)
class InvalidArgumentError(DevDocsError):
    """引数の誤り。"""

    status: ClassVar[int] = 400
    violations: list[Violation] = field(default_factory=list)


@dataclass(kw_only=True)
class RefNotFoundError(DevDocsError):
    """無いリビジョン。"""

    status: ClassVar[int] = 404
    argument: str = ""
    value: str = ""


@dataclass(kw_only=True)
class DocumentNotFoundError(DevDocsError):
    """無い文書。"""

    status: ClassVar[int] = 404
    missing: list[str] = field(default_factory=list)
    candidates: dict[str, list[str]] = field(default_factory=dict)


@dataclass(kw_only=True)
class CrossOriginError(DevDocsError):
    """別のオリジンからの要求。"""

    status: ClassVar[int] = 403


@dataclass(kw_only=True)
class RestartInProgressError(DevDocsError):
    """再起動か更新の途中。"""

    status: ClassVar[int] = 409


@dataclass(kw_only=True)
class SettingsVersionConflictError(DevDocsError):
    """端末の設定の内容のバージョンが、取得したときから変わっていること。"""

    status: ClassVar[int] = 409
    # project-index の今の内容のバージョン
    current: str = ""


@dataclass(kw_only=True)
class UpdateFailedError(DevDocsError):
    """更新のコマンドの失敗。"""

    status: ClassVar[int] = 500
    command: list[str] = field(default_factory=list)
    stderr: str = ""


@dataclass(kw_only=True)
class ScreenBuildMissingError(DevDocsError):
    """画面のビルドが無い。"""

    status: ClassVar[int] = 503


@dataclass(kw_only=True)
class ProjectIndexUnreachableError(DevDocsError):
    """project-index につながらない・制限時間を超えた・配信元を読み込み中。"""

    status: ClassVar[int] = 503
    address: str = ""
    reason: str = ""
    # 接続を断られた（unreachable）か、制限時間の中で応答が無かった（timeout）か、
    # 配信元を読み込み中か（loading）、要求の経路を持たない古い project-index か（unsupported）
    kind: Literal["unreachable", "timeout", "loading", "unsupported"] = "unreachable"

    def __post_init__(self) -> None:
        # 配信元を読み込み中: 接続先と理由を含めず、待ってからの再試行のみを案内する
        if self.kind == "loading":
            self.message = self.message or _LOADING_MESSAGE
            return
        if not self.message:
            self.message = (
                f"project-index（{self.address}）{_UNREACHABLE_MESSAGES[self.kind]}{self.reason}"
            )
        if not self.next_steps:
            self.next_steps = [_UNREACHABLE_NEXT_STEPS[self.kind]]


_LOADING_MESSAGE = (
    "project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。"
)
# project-index につながらない理由ごとの本文（接続先の後ろに続ける）と次の手
_UNREACHABLE_MESSAGES: dict[str, str] = {
    "unreachable": "に接続できませんでした。",
    "timeout": "から応答がありませんでした。",
    "unsupported": "がこの要求の経路を持ちません。",
}
_UNREACHABLE_NEXT_STEPS: dict[str, str] = {
    "unreachable": "project-index を起動してから、再読み込みしてください。",
    "timeout": "しばらく待ってから、再読み込みしてください。",
    "unsupported": "project-index を更新してから、再読み込みしてください。",
}


@dataclass(kw_only=True)
class ProjectIndexTimeoutError(DevDocsError):
    """project-index の書き込みの API が待ちの上限までに応答しない（コミットされたかが分からない）。"""

    status: ClassVar[int] = 504
    address: str = ""
    # 待った上限（秒）
    limit_sec: float = 0


@dataclass(kw_only=True)
class ProjectIndexRejectedError(DevDocsError):
    """project-index が要求を受け付けない（422）。"""

    status: ClassVar[int] = 422
    violations: list[Violation] = field(default_factory=list)


@dataclass(kw_only=True)
class FileTooLargeError(DevDocsError):
    """ファイルが project-index の大きさの上限を超える。`message` は project-index の `detail`。"""

    status: ClassVar[int] = 422
    limit_bytes: int = 0
    size_bytes: int = 0


@dataclass(kw_only=True)
class ProjectIndexResponseError(DevDocsError):
    """project-index の想定しない応答。"""

    status: ClassVar[int] = 502
    status_code: int = 0
    summary: str = ""
    address: str = ""
    # project-index の problem+json の detail（読めなければ summary）
    reason: str = ""
