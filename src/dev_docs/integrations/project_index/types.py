"""project-index の読み取り API と端末の設定の API の応答の型。"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass, field
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field

from dev_docs.integrations.project_index import models
from dev_docs.shared.errors import Violation
from dev_docs.shared.plain_value import PlainDict, text_of

type SourceStateKind = Literal["serving", "not_served", "disabled", "pending_reload", "loading"]
type FailureReason = Literal["timeout", "exit", "not_runnable", "invalid_yaml"]

LISTED_METADATA_KEYS = ("id", "kind", "name", "description", "tags", "visibility")
# 端末の設定の行の `outside_read` の既定値（project-index の OpenAPI の `SourceEntry` の既定値）
OUTSIDE_READ_DEFAULT: bool = models.SourceEntry.model_fields["outside_read"].default


@dataclass(frozen=True, slots=True, kw_only=True)
class IndexedDocument:
    """project-index が返却した 1 件の文書（ファイル 1 つか `records` の要素 1 つ）。"""

    id: str
    kind: str
    source_id: str
    path: str
    data: PlainDict
    metadata: PlainDict
    version: str
    record_index: int | None = None
    body: str = ""
    body_path: str | None = None
    updated: datetime | None = None
    # 配信元の設定の `documents[].search_exclude` に該当するか（文書の一覧の `excluded`）
    excluded: bool = False

    @property
    def name(self) -> str:
        """文書の名前（メタデータの `name`、空か無ければ文書の ID）を返却する。"""
        return text_of(self.metadata, "name", self.id)


@dataclass(frozen=True, slots=True, kw_only=True)
class DocumentRow:
    """配信元の設定の `documents[]` の有効な 1 行のうち、画面が使用するキー。"""

    id: str
    paths: list[str]
    schema: PlainDict
    title: str | None = None
    records: str | None = None
    search: bool = True
    converter: str | None = None
    alias_type: str | None = None
    # 共通のキー → 列名。nav の条件の使用できる項目と項目の値に使用する
    metadata: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True, slots=True, kw_only=True)
class SourceView:
    """`GET /sources/{source}/config` の応答。配信元の設定のうち画面が使用するキー。"""

    id: str
    git: bool
    default_ref: str | None
    documents: list[DocumentRow]
    nav: PlainDict | None = None
    decision_folders: list[str] = field(default_factory=list)
    diff_ignore_keys: list[str]
    github_repository: str | None = None
    github_issue_labels: list[str] = field(default_factory=list)
    config_hash: str = ""

    def row(self, kind: str) -> DocumentRow | None:
        """行の ID から `DocumentRow` を返却する（無ければ `None`）。"""
        return next((row for row in self.documents if row.id == kind), None)

    def record_kinds(self) -> set[str]:
        """`records` を持つ文書の行の ID を返却する。"""
        return {row.id for row in self.documents if row.records is not None}


@dataclass(frozen=True, slots=True, kw_only=True)
class SourceConfig:
    """`GET /sources/{source}/config?schemas=true` の応答の本文と、その内容のハッシュ。"""

    value: models.SourceConfigResponse
    config_hash: str


@dataclass(frozen=True, slots=True, kw_only=True)
class IndexFailure:
    """project-index が返却した、変換か読み込みの失敗。"""

    reason: FailureReason
    kind: str
    detail: str = ""
    script: str | None = None
    file: str | None = None
    line: int | None = None
    column: int | None = None


@dataclass(frozen=True, slots=True, kw_only=True)
class DocumentList:
    """`GET /sources/{source}/docs` の応答。"""

    ref: str | None
    documents: list[IndexedDocument]


@dataclass(frozen=True, slots=True, kw_only=True)
class DocumentDetail:
    """`GET /sources/{source}/docs/{path}` の応答。"""

    document: IndexedDocument | None
    markdown: str | None = None
    failure: IndexFailure | None = None


@dataclass(frozen=True, slots=True, kw_only=True)
class SourceState:
    """配信元 1 つの状態。"""

    id: str | None
    status: SourceStateKind
    errors: list[Violation] = field(default_factory=list)
    config: list[str] = field(default_factory=list)
    config_version: tuple[str, str] | None = None


@dataclass(frozen=True, slots=True, kw_only=True)
class DecisionIndex:
    """`GET /sources/{source}/decisions` の応答。"""

    counts: dict[str, int]

    @property
    def linkable(self) -> set[str]:
        """該当するフォルダがちょうど 1 つの ID を返却する。"""
        return {decision for decision, count in self.counts.items() if count == 1}


@dataclass(frozen=True, slots=True, kw_only=True)
class SearchHit:
    """検索の結果の 1 件。"""

    id: str
    path: str
    name: str
    snippets: list[str]
    excluded: bool = False
    # 一致した行の数（project-index の検索の結果の `matchCount`）
    match_count: int


@dataclass(frozen=True, slots=True, kw_only=True)
class SearchHits:
    """`GET /sources/{source}/search` の応答。"""

    total_count: int
    items: list[SearchHit]
    # 検索から除外される文書で、結果から除いた件数
    excluded_count: int = 0


@dataclass(frozen=True, slots=True, kw_only=True)
class NamedRef:
    """ブランチかタグ 1 つ。"""

    name: str
    commit: str


@dataclass(frozen=True, slots=True, kw_only=True)
class CommitSummary:
    """最近の commit 1 つ。"""

    commit: str
    date: datetime
    subject: str


@dataclass(frozen=True, slots=True, kw_only=True)
class RefList:
    """`GET /sources/{source}/refs` の応答。"""

    git: bool
    default_ref: str
    branches: list[NamedRef] = field(default_factory=list)
    tags: list[NamedRef] = field(default_factory=list)
    commits: list[CommitSummary] = field(default_factory=list)


@dataclass(frozen=True, slots=True, kw_only=True)
class SettingsSourcesView:
    """`GET`・`PUT /settings/sources` の応答。"""

    settings_path: str
    # 端末の設定の `sources[]` の行（`outside_read` は project-index が既定値を埋めた値）
    rows: list[models.SettingsSourceRow]
    states: list[SourceState]
    # 照合つきの保存の `expected_version` に指定する内容のバージョン
    version: str | None = None
    # 配信元の ID ごとの、書き込みの API から直コミットできる種類（`direct_commit.write_api_kinds`）
    write_api_kinds: dict[str, list[str]] = field(default_factory=dict)


def parse_document(
    source_id: str, value: models.DocumentListEntry, *, record_index: int | None = None
) -> IndexedDocument:
    """project-index の文書の一覧の 1 件を `IndexedDocument` にする。"""
    metadata = value.model_dump(include=set(LISTED_METADATA_KEYS))
    # 共通のキーを求めたときだけ、project-index が解決した値を重ねる
    if value.common_keys is not None:
        metadata.update(value.common_keys.model_dump(mode="json", exclude_none=True))
    return IndexedDocument(
        id=value.id,
        kind=value.kind,
        source_id=source_id,
        path=value.path,
        data=dict(value.value or {}),
        metadata=metadata,
        version=value.version,
        record_index=record_index,
        body_path=value.body_path,
        excluded=value.excluded,
    )


def parse_document_list(
    source_id: str, value: models.DocumentListResponse, *, record_kinds: Collection[str] = ()
) -> DocumentList:
    """project-index の文書の一覧の応答を `DocumentList` にする。"""
    positions: dict[str, int] = {}
    documents: list[IndexedDocument] = []
    for item in value.documents:
        record_index: int | None = None
        # 行の文書は、同じファイルの中で何番目かを添字にする
        if item.kind in record_kinds:
            record_index = positions.get(item.path, 0)
            positions[item.path] = record_index + 1
        documents.append(parse_document(source_id, item, record_index=record_index))
    # Git 管理外の配信元は `ref` が空の文字列
    return DocumentList(ref=value.ref or None, documents=documents)


def _empty_if_none(value: object) -> object:
    """`null` を空の文字列にする（それ以外はそのまま検証に回す）。"""
    return "" if value is None else value


def _false_if_none(value: object) -> object:
    """`null` を `False` にする（それ以外はそのまま検証に回す）。"""
    return False if value is None else value


def _empty_list_if_none(value: object) -> object:
    """`null` を空の配列にする（それ以外はそのまま検証に回す）。"""
    return [] if value is None else value


# 書き込みの API の応答の、null を返却しうる文字列（削除の結果の diff など）
type NullableText = Annotated[str, BeforeValidator(_empty_if_none)]
# 書き込みの API の応答の、null を返却しうる真偽値
type NullableFlag = Annotated[bool, BeforeValidator(_false_if_none)]
# 書き込みの API の応答の、null を返却しうる配列
type NullableList[T] = Annotated[list[T], BeforeValidator(_empty_list_if_none)]


class CommitViolation(BaseModel):
    """書き込みの API の応答の `errors[]`・`conflict.errors[]` の 1 件。"""

    model_config = ConfigDict(extra="ignore", coerce_numbers_to_str=True)

    # `writes[{添字}]`・`deletes[{添字}]` で始まるパスか文書の ID。空は本文全体の違反
    path: NullableText = ""
    reason: NullableText = ""


class CommitScriptOutput(BaseModel):
    """書き込みの API の応答の `conflict.script`（衝突したときのスクリプトの出力）。"""

    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    # 制限時間で止めたときは None
    exit_code: int | None = Field(default=None, alias="exitCode")
    timed_out: NullableFlag = Field(default=False, alias="timedOut")
    stdout: NullableText = ""
    stderr: NullableText = ""


class CommitConflict(BaseModel):
    """書き込みの API の応答の `conflict`。"""

    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    # 差分確認は None
    branch: str | None = None
    base_commit: NullableText = Field(default="", alias="baseCommit")
    errors: NullableList[CommitViolation] = Field(default_factory=list[CommitViolation])
    # スクリプトの指定が無い・差分確認は None
    script: CommitScriptOutput | None = None


class CommitResultItem(BaseModel):
    """書き込みの API の応答の `results[]` の 1 件。"""

    model_config = ConfigDict(extra="ignore")

    kind: str | None = None
    index: int | None = None
    id: NullableText = ""
    status: Literal["created", "updated", "deleted", "replaced"]
    version: str | None = None
    diff: NullableText = ""


class CommitCreated(BaseModel):
    """書き込みの API の応答の `commit`（プッシュしたコミット）。"""

    model_config = ConfigDict(extra="ignore")

    sha: str
    branch: str


class CommitResponse(BaseModel):
    """書き込みの API（`POST /sources/{source}/commits`）の 200 の応答。"""

    model_config = ConfigDict(extra="ignore")

    applied: NullableFlag = False
    results: NullableList[CommitResultItem] = Field(default_factory=list[CommitResultItem])
    commit: CommitCreated | None = None
    conflict: CommitConflict | None = None


class CommitProblem(BaseModel):
    """書き込みの API の 4xx・5xx の problem+json。"""

    model_config = ConfigDict(extra="ignore", populate_by_name=True, coerce_numbers_to_str=True)

    title: str | None = None
    detail: str | None = None
    # 編集を始めたときのコミットが起点に使えない理由（not_ancestor など）
    reason: str | None = None
    next_steps: NullableList[str] = Field(default_factory=list[str], alias="nextSteps")
    # 直コミットを許可していない種類（403）
    kinds: NullableList[str] = Field(default_factory=list[str])
    errors: NullableList[CommitViolation] = Field(default_factory=list[CommitViolation])

    def message(self, status: int) -> str:
        """`detail`、無ければ `title`、無ければ状態コードの既定の説明を返却する。"""
        if self.detail:
            return self.detail
        if self.title:
            return self.title
        fallback = f"project-index が {status} を返却しました"
        return fallback
