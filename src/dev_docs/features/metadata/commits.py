"""画面の編集中の変更を文書の書き込みと削除に変えて、project-index の書き込みの API へ送信する。"""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from typing import ClassVar, Literal, TypedDict, override

from pydantic import Field, TypeAdapter, ValidationError, model_validator

from dev_docs.features.convert.service import ConvertService
from dev_docs.features.metadata.metadata import KIND_SPECS, RULE_INDEX_KIND, key_mapping
from dev_docs.features.view.edit import WHOLE_FILE_PATH, body_item_paths
from dev_docs.integrations.project_index import models
from dev_docs.integrations.project_index.client import (
    WRITE_TIMEOUT_KEY,
    ProjectIndexClient,
    problem_errors,
)
from dev_docs.shared.api_model import ApiModel
from dev_docs.shared.errors import (
    DevDocsError,
    DocumentNotFoundError,
    ProjectIndexResponseError,
    ProjectIndexTimeoutError,
    ProjectIndexUnreachableError,
    RefNotFoundError,
    timeout_reason,
    timeout_setting_guide,
)
from dev_docs.shared.plain_value import PlainDict
from dev_docs.shared.yaml_io import YamlLoadError, load_yaml

__all__ = [
    "CommitRequest",
    "CommitResult",
    "ConflictReason",
    "ConflictResult",
    "ConflictScript",
    "Edit",
    "EditError",
    "EditsRejectedError",
    "check_edits",
    "commit_edits",
    "item_expected_versions",
    "to_conflict",
    "to_operations",
]

logger = logging.getLogger(__name__)

# 行の追加・削除を受ける種類
ROW_KINDS = frozenset({"terms", "rules"})
HTTP_OK = 200
HTTP_BAD_REQUEST = 400
HTTP_FORBIDDEN = 403
HTTP_NOT_FOUND = 404
HTTP_CONFLICT = 409
HTTP_UNPROCESSABLE = 422
HTTP_SERVER_ERROR = 500
HTTP_BAD_GATEWAY = 502
HTTP_GATEWAY_TIMEOUT = 504
NEXT_STEP_WRITE_API_KINDS = "project-index の端末の設定の sources[].direct_commit.write_api_kinds に種類を追加してください。"
DRY_RUN_MESSAGE = "差分確認"
# project-index が編集を始めたときのコミットを起点に使えないと断ったときの problem+json の title
BASE_COMMIT_UNUSABLE = "BaseCommitUnusableError"
# 衝突したときのスクリプトの標準出力の最後の行を PR の URL とみなす接頭辞
PR_URL_PREFIX = "https://"
# 書き込みの API がファイル全体の置き換えの結果に返却する status
REPLACED_STATUS = "replaced"
NEXT_STEP_RELOAD = "メタデータを再読み込みし、変更が反映されたかを確認してください。"

EditKind = Literal["terms", "aliases", "tags", "rules", "files", "body"]
# 文書の本文の変更の種類
BODY_KIND = "body"
# Markdown の本文のファイルの拡張子と、書き込みの API で本文を置き換えるキー
MARKDOWN_SUFFIX = ".md"
BODY_SET_KEY = "@body"
# 項目のパスの最上位のキー（`#items[i1].body` は `items`、`summary` は `summary`）
_TOP_KEY = re.compile(r"^#?([^.\[]+)")
OperationKind = Literal["write", "delete"]
# 違反の `path` の先頭の、書き込み・削除の 1 件を指す部分
_OPERATION_PATH = re.compile(r"^(writes|deletes)\[(\d+)\]\.?(.*)$")
# 変更ごとの結果の status（OpenAPI は文字列とだけ宣言している）
_RESULT_STATUS = TypeAdapter(Literal["created", "updated", "deleted"])
# 書き込みの操作の `set`・`data` に入れる値（JSON の値だけの辞書）
_YAML_OBJECT = TypeAdapter(models.YamlObject)


class Edit(ApiModel):
    """編集中の変更 1 件。"""

    key: str
    kind: EditKind
    op: Literal["update", "add", "delete"]
    doc_id: str
    # 列と文書のキーの対応を参照する種類と、403 の `kinds` を変更へ戻すのに使用する
    doc_kind: str
    # `update`・`delete` で必須（取得した文書のバージョン）
    expected_version: str | None = None
    # `update` で必須（編集を始めたときの項目ごとのバージョンを取得する文書のパス）
    doc_path: str | None = None
    # 変更後の値（`body` はキーが項目のパスか `@file`。表の項目は行ごとの列の値）
    values: dict[str, str | list[str] | list[dict[str, str]]] = Field(default_factory=dict)


class CommitRequest(ApiModel):
    """直コミットの要求の本文。"""

    edits: list[Edit] = Field(min_length=1)
    message: str | None = None
    dry_run: bool = False
    # 編集を始めたときの既定のブランチのコミット（衝突したときのブランチの起点）
    base_commit: str = Field(pattern=r"^[0-9a-f]{7,40}$")

    @model_validator(mode="after")
    def _check(self) -> CommitRequest:
        """`key` の重複・`op` と `kind`・必須・`message` を検証する。"""
        keys = [edit.key for edit in self.edits]
        if len(keys) != len(set(keys)):
            raise ValueError("edits[].key が重複しています")
        for edit in self.edits:
            # 行の追加・削除は用語集と索引だけ
            if edit.op != "update" and edit.kind not in ROW_KINDS:
                raise ValueError(f"{edit.key}: {edit.kind} は行を追加・削除できません")
            # 修正・削除は取得したバージョンと照合する
            if edit.op != "add" and not edit.expected_version:
                raise ValueError(f"{edit.key}: expectedVersion がありません")
            # 修正は編集を始めたときの項目ごとのバージョンを文書のパスで取得する
            if edit.op == "update" and not edit.doc_path:
                raise ValueError(f"{edit.key}: docPath がありません")
        if not self.dry_run and not (self.message or "").strip():
            raise ValueError("message を入力してください")
        return self


class EditResult(ApiModel):
    """変更ごとの結果。"""

    key: str
    status: Literal["created", "updated", "deleted"]
    version: str | None
    diff: str


class CommitInfo(ApiModel):
    """プッシュしたコミット。"""

    sha: str
    branch: str


class ConflictReason(ApiModel):
    """今のブランチで断られた理由 1 件（`key` が `None` は本文全体）。"""

    key: str | None
    reason: str


class ConflictScript(ApiModel):
    """衝突したときのスクリプトの結果。"""

    exit_code: int | None
    timed_out: bool
    pr_url: str | None
    stderr: str


class ConflictResult(ApiModel):
    """衝突して修正をブランチに残したとき（差分確認は残すことになるとき）の結果。"""

    branch: str | None
    base_commit: str
    reasons: list[ConflictReason]
    script: ConflictScript | None


class CommitResult(ApiModel):
    """直コミットの 200 の応答。"""

    applied: bool
    results: list[EditResult]
    commit: CommitInfo | None
    conflict: ConflictResult | None = None


@dataclass(frozen=True, slots=True, kw_only=True)
class EditError:
    """変更ごとの理由（`key` が `None` は本文全体）。"""

    key: str | None
    reason: str
    path: str | None = None


@dataclass(kw_only=True)
class EditsRejectedError(DevDocsError):
    """状態コードと変更ごとの理由つきの失敗。"""

    status: ClassVar[int] = 400
    status_code: int = HTTP_BAD_REQUEST
    errors: list[EditError] = field(default_factory=list)
    # problem+json の title をクラスの名前から変えるとき（`BaseCommitUnusableError` など）
    problem_title: str | None = None

    @property
    @override
    def name(self) -> str:
        """problem+json の title と type の末尾。"""
        return self.problem_title or type(self).__name__

    @override
    def http_status(self) -> int:
        """problem+json の状態コード。"""
        return self.status_code

    @override
    def details(self) -> PlainDict:
        """problem+json の `errors[]`（値の無い項目は除く）。"""
        return {
            "errors": [
                {
                    key: value
                    for key, value in (
                        ("key", item.key),
                        ("path", item.path),
                        ("reason", item.reason),
                    )
                    if value is not None
                }
                for item in self.errors
            ]
        }


def _checked_values(edit: Edit, metadata: Mapping[str, str] | None) -> PlainDict:
    """元のキーへ戻せる列かを確認し、列のキーと値をそのまま返却する。

    文書の実際のキーへは、project-index の書き込みの API が配信元の設定の行の `metadata` で戻す。
    """
    for column in edit.values:
        # 入れ子のパス・絞り込み: 戻せない
        if key_mapping(metadata, column) is None:
            raise EditsRejectedError(
                message="元のキーへ戻せない列を修正しています",
                status_code=HTTP_BAD_REQUEST,
                errors=[EditError(key=edit.key, path=column, reason="この列は修正できません")],
            )
    return dict(edit.values)


# 種類ごとの修正できる列（`editable` が真の列）
_EDITABLE_COLUMNS: dict[str, frozenset[str]] = {
    spec.id: frozenset(column.key for column in spec.columns if column.editable)
    for spec in KIND_SPECS
}


def check_edits(edits: list[Edit]) -> None:
    """project-index へ問い合わせる前に、種類の列・ファイル全体の変更の並び・`@file` を YAML として読み込めるかを確認する。"""
    errors: list[EditError] = []
    for edit in edits:
        if edit.kind == BODY_KIND:
            continue
        editable = _EDITABLE_COLUMNS.get(edit.kind, frozenset())
        errors.extend(
            EditError(key=edit.key, path=column, reason="この列は修正できません")
            for column in edit.values
            if column not in editable
        )
    bodies = [edit for edit in edits if edit.kind == BODY_KIND]
    # ファイル全体の変更と項目のパスの変更は、同じ文書では書き込みが重なるため並べられない
    whole = {edit.doc_id for edit in bodies if WHOLE_FILE_PATH in edit.values}
    mixed = {
        edit.doc_id
        for edit in bodies
        if edit.doc_id in whole and WHOLE_FILE_PATH not in edit.values
    }
    errors.extend(
        EditError(key=edit.key, path=path, reason="同じ文書のファイル全体の変更と並べられません")
        for edit in bodies
        if edit.doc_id in mixed
        for path in edit.values
    )
    for edit in bodies:
        whole_value = edit.values.get(WHOLE_FILE_PATH)
        if whole_value is None or str(edit.doc_path or "").lower().endswith(MARKDOWN_SUFFIX):
            continue
        try:
            load_yaml(str(whole_value), file=edit.doc_path)
        except YamlLoadError as error:
            errors.append(EditError(key=edit.key, path=WHOLE_FILE_PATH, reason=str(error)))
    if errors:
        raise EditsRejectedError(
            message="修正できない変更があります", status_code=HTTP_BAD_REQUEST, errors=errors
        )


def _is_yaml_whole_file(edit: Edit) -> bool:
    """YAML の文書（本文が Markdown のファイルでない）のファイル全体の変更か。"""
    return (
        edit.kind == BODY_KIND
        and WHOLE_FILE_PATH in edit.values
        and not str(edit.doc_path or "").lower().endswith(MARKDOWN_SUFFIX)
    )


def check_whole_file_values(edits: list[Edit], contents: Mapping[str, str | None]) -> None:
    """`content` で送信できない records の行の文書の `@file` が、書き込みの API へ送信できる JSON の値かを確認する。"""
    errors: list[EditError] = []
    for edit in edits:
        # ファイルの本文を持つ文書は文字列のまま送信するため、JSON の値にできない値を持ってよい
        if not _is_yaml_whole_file(edit) or contents.get(edit.key) is not None:
            continue
        try:
            data = load_yaml(str(edit.values[WHOLE_FILE_PATH]), file=edit.doc_path)
        except YamlLoadError as error:
            errors.append(EditError(key=edit.key, path=WHOLE_FILE_PATH, reason=str(error)))
            continue
        # 引用符の無い日付などは YAML として読み込めても、書き込みの API へ送信する JSON の値にできない
        try:
            _YAML_OBJECT.validate_python(data)
        except ValidationError as error:
            errors.append(
                EditError(key=edit.key, path=WHOLE_FILE_PATH, reason=_json_value_reason(error))
            )
    if errors:
        raise EditsRejectedError(
            message="修正できない変更があります", status_code=HTTP_BAD_REQUEST, errors=errors
        )


def _json_value_reason(error: ValidationError) -> str:
    """`YamlObject` の検証の誤りを、利用者が直すキーのパスと理由の文にする。"""
    reasons: list[str] = []
    for detail in error.errors():
        loc = detail["loc"]
        # 最上位: 空のファイル・リストなど、辞書でない
        if not loc:
            reasons.append("ファイル全体が辞書ではありません")
            continue
        # 2 段目から先は、JSON の値の型の名前（list・dict）と添字・キーが交互に並ぶ
        path = str(loc[0])
        for step in loc[2::2]:
            path += f"[{step}]" if isinstance(step, int) else f".{step}"
        value_type = type(detail["input"]).__name__
        reasons.append(f"{path}: JSON の値にできない値です（{value_type}）")
    return "、".join(reasons)


def to_operations(
    edits: list[Edit],
    mappings: Mapping[str, Mapping[str, str]],
    expected_versions: Mapping[str, Mapping[str, str] | str],
    contents: Mapping[str, str | None],
) -> tuple[
    list[models.CreateOp | models.UpdateOp | models.ReplaceOp],
    list[models.CommitDeleteTarget],
    list[tuple[OperationKind, int, str]],
]:
    """編集中の変更を、共通のキーのままの `writes`・`deletes` と、添字と変更の `key` の対応にする。"""
    writes: list[models.CreateOp | models.UpdateOp | models.ReplaceOp] = []
    deletes: list[models.CommitDeleteTarget] = []
    indexes: list[tuple[OperationKind, int, str]] = []
    for edit in edits:
        if edit.op == "delete":
            indexes.append(("delete", len(deletes), edit.key))
            deletes.append(
                models.CommitDeleteTarget(
                    id=edit.doc_id, expected_version=edit.expected_version or ""
                )
            )
            continue
        # 文書の本文の変更: 項目のパスへの set か、ファイル全体の置き換え
        if edit.kind == BODY_KIND:
            indexes.append(("write", len(writes), edit.key))
            writes.append(
                _body_operation(edit, expected_versions.get(edit.key), contents.get(edit.key))
            )
            continue
        values = _YAML_OBJECT.validate_python(_checked_values(edit, mappings.get(edit.doc_kind)))
        indexes.append(("write", len(writes), edit.key))
        if edit.op == "update":
            writes.append(
                models.UpdateOp(
                    op="update",
                    id=edit.doc_id,
                    # 修正した最上位のキーだけの項目ごとのバージョン（同じ文書の別の項目の変更とは衝突しない）か文書の全体のバージョン
                    expected_version=_expected_version(expected_versions.get(edit.key)),
                    set=values,
                )
            )
        elif edit.doc_kind == RULE_INDEX_KIND:
            # 索引の行の追加: エントリは ID のキーを持たないため、`id` を指定せず、送信の本文にも出さない
            writes.append(models.CreateOp(op="create", kind=edit.doc_kind, data=values))
        else:
            # 用語集の行の追加: 入力した ID の文書を作る
            writes.append(
                models.CreateOp(op="create", id=edit.doc_id, kind=edit.doc_kind, data=values)
            )
    return writes, deletes, indexes


def _body_operation(
    edit: Edit, expected: Mapping[str, str] | str | None, content: str | None
) -> models.UpdateOp | models.ReplaceOp:
    """文書の本文の変更を、書き込みの API の 1 件の操作にする。"""
    version = _expected_version(expected)
    whole = edit.values.get(WHOLE_FILE_PATH)
    # 項目のパスの変更: 項目のパスのキーのまま set に入れる
    if whole is None:
        return models.UpdateOp(
            op="update",
            id=edit.doc_id,
            expected_version=version,
            set=_YAML_OBJECT.validate_python(edit.values),
        )
    # Markdown の本文のファイルの文書: 本文を置き換える
    if str(edit.doc_path or "").lower().endswith(MARKDOWN_SUFFIX):
        return models.UpdateOp(
            op="update",
            id=edit.doc_id,
            expected_version=version,
            set=_YAML_OBJECT.validate_python({BODY_SET_KEY: whole}),
        )
    # ファイルの本文を持つ YAML の文書: 書き換えた YAML の文字列のままファイルを置き換える
    if content is not None:
        return models.ReplaceOp(
            op="replace", id=edit.doc_id, expected_version=version, content=str(whole)
        )
    # records の行の文書: 書き換えた YAML を読み込んだ値で文書を置き換える
    try:
        data = load_yaml(str(whole), file=edit.doc_path)
    except YamlLoadError as error:
        raise EditsRejectedError(
            message="ファイル全体の内容を YAML として読み込めません",
            status_code=HTTP_BAD_REQUEST,
            errors=[EditError(key=edit.key, path=WHOLE_FILE_PATH, reason=str(error))],
        ) from error
    return models.ReplaceOp(
        op="replace",
        id=edit.doc_id,
        expected_version=version,
        data=_YAML_OBJECT.validate_python(data),
    )


def _expected_version(value: Mapping[str, str] | str | None) -> dict[str, str] | str:
    """書き込みの操作の `expected_version`（辞書は複製し、文書の全体のバージョンはそのまま）。"""
    if isinstance(value, str):
        return value
    return dict(value or {})


async def _check_body_paths(
    client: ProjectIndexClient, source_id: str, request: CommitRequest, convert: ConvertService
) -> None:
    """本文の変更のキーが、編集を始めたときの文書で修正できる項目のパスかを確認する。"""
    bodies = [edit for edit in request.edits if edit.kind == BODY_KIND]
    targets = {(str(edit.doc_path), edit.doc_id) for edit in bodies}
    allowed = dict(
        zip(
            targets,
            await asyncio.gather(
                *(
                    body_item_paths(
                        client,
                        source_id,
                        doc_path,
                        doc_id,
                        base_commit=request.base_commit,
                        convert=convert,
                    )
                    for doc_path, doc_id in targets
                )
            ),
            strict=True,
        )
    )
    errors = [
        EditError(key=edit.key, path=path, reason="この項目は修正できません")
        for edit in bodies
        for path in edit.values
        if path not in allowed[(str(edit.doc_path), edit.doc_id)]
    ]
    if errors:
        raise EditsRejectedError(
            message="修正できない項目があります", status_code=HTTP_BAD_REQUEST, errors=errors
        )


def _key_of(
    indexes: list[tuple[OperationKind, int, str]], kind: object, index: object
) -> str | None:
    """project-index の `results[].kind`（`write`・`delete`）と添字を、変更の `key` に戻す。"""
    target: OperationKind = "delete" if kind == "delete" else "write"
    return next((key for op, position, key in indexes if op == target and position == index), None)


def _violation(
    item: models.ProblemFieldError | models.ConflictError,
    indexes: list[tuple[OperationKind, int, str]],
    detail: str,
) -> EditError:
    """`errors[]` の 1 件の `path` の先頭（`writes[{添字}]`・`deletes[{添字}]`）を変更の `key` に戻す。"""
    path = item.path
    matched = _OPERATION_PATH.match(path)
    # 書き込み・削除の 1 件を指す違反: 変更の `key` と、その中のパス
    if matched:
        kind = "delete" if matched.group(1) == "deletes" else "write"
        key = _key_of(indexes, kind, int(matched.group(2)))
        rest = matched.group(3) or None
    # 本文全体の違反
    else:
        key, rest = None, path or None
    return EditError(key=key, path=rest, reason=item.reason or detail)


class _Outcome(TypedDict):
    """例外に指定する、コミットされたかが分からないかと次の手。"""

    outcome_unknown: bool
    next_steps: list[str]


def _unknown_outcome(*, dry_run: bool, next_steps: list[str] | None = None) -> _Outcome:
    """コミットされたかが分からない失敗の、例外の指定を決める。

    差分確認はコミットしないため、分からない失敗にせず、project-index の `next_steps` を引き継ぐ。
    """
    if dry_run:
        return {"outcome_unknown": False, "next_steps": next_steps or []}
    return {"outcome_unknown": True, "next_steps": [NEXT_STEP_RELOAD]}


def _rejected(
    status: int,
    body: models.ProblemDetail | None,
    edits: list[Edit],
    indexes: list[tuple[OperationKind, int, str]],
    *,
    dry_run: bool,
) -> EditsRejectedError:
    """project-index の 4xx・5xx を、変更ごとの理由つきの失敗にする。"""
    detail = (
        body.detail if body is not None else None
    ) or f"project-index が {status} を返却しました"
    next_steps = list(body.next_steps) if body is not None else []
    # 直コミットを許可していない種類: その種類の文書を変える変更ごとに理由を出す
    if status == HTTP_FORBIDDEN and not isinstance(body, models.ReadOnlyKindErrorProblem):
        kinds = body.kinds if isinstance(body, models.DirectCommitNotPermittedErrorProblem) else []
        return EditsRejectedError(
            message=detail,
            status_code=HTTP_FORBIDDEN,
            errors=[
                EditError(key=edit.key, reason=f"{edit.doc_kind} は直コミットを許可していません")
                for edit in edits
                if edit.doc_kind in kinds
            ],
            next_steps=next_steps or [NEXT_STEP_WRITE_API_KINDS],
        )
    # 編集を始めたときのコミットが起点に使えない: 理由を detail に入れ、変更ごとの理由は持たない
    if status == HTTP_CONFLICT and isinstance(body, models.BaseCommitUnusableErrorProblem):
        return EditsRejectedError(
            message=f"{detail}（{body.reason}）",
            status_code=HTTP_CONFLICT,
            problem_title=BASE_COMMIT_UNUSABLE,
            next_steps=next_steps,
        )
    # 読み取り専用の種類・文書が無い・未コミットの変更・プッシュの拒否・検査に合格しない: 違反を変更へ戻す
    if status in (HTTP_FORBIDDEN, HTTP_NOT_FOUND, HTTP_CONFLICT, HTTP_UNPROCESSABLE):
        errors = [_violation(item, indexes, detail) for item in problem_errors(body)]
        return EditsRejectedError(
            message=detail, status_code=status, errors=errors, next_steps=next_steps
        )
    # 書き込みの期限を過ぎた: 何も書き込まれないため、project-index の次の手を引き継ぐ
    if status == HTTP_GATEWAY_TIMEOUT and body is not None:
        return EditsRejectedError(
            message=f"project-index が書き込みの期限を過ぎました。{detail}",
            status_code=HTTP_GATEWAY_TIMEOUT,
            next_steps=next_steps,
        )
    # プッシュの結果が分からないか、project-index の失敗の本文が無い 5xx: コミットされた可能性がある
    push_unknown = isinstance(body, models.PushFailedErrorProblem) and body.unknown
    if push_unknown or (body is None and status >= HTTP_SERVER_ERROR):
        outcome = _unknown_outcome(dry_run=dry_run, next_steps=next_steps)
    else:
        # コミットされていない失敗: project-index の次の手を引き継ぐ
        outcome = _Outcome(outcome_unknown=False, next_steps=next_steps)
    # リモート・生成の失敗と想定しない応答
    return EditsRejectedError(
        message=f"project-index が {status} を返却しました。{body.detail}"
        if body is not None and body.detail
        else detail,
        status_code=HTTP_BAD_GATEWAY,
        **outcome,
    )


async def item_expected_versions(
    client: ProjectIndexClient,
    source_id: str,
    request: CommitRequest,
    mappings: Mapping[str, Mapping[str, str]],
) -> dict[str, dict[str, str] | str]:
    """`update` の変更ごとに、編集を始めたときの文書の修正した最上位のキーだけのバージョンを求める。

    修正したキーのどれかが編集を始めたときの文書に無い変更は、文書の全体のバージョンにする
    （空の辞書は project-index の照合で常に一致し、ほかの変更が同じ項目を加えても衝突にならないため）。
    """
    # ファイル全体の変更は文書の全体のバージョンで照合するため、項目ごとのバージョンを取得しない
    updates = [
        edit
        for edit in request.edits
        if edit.op == "update" and not (edit.kind == BODY_KIND and WHOLE_FILE_PATH in edit.values)
    ]

    fetched = await _fetch_at_base_commit(
        request,
        updates,
        lambda edit: client.item_versions(
            source_id, str(edit.doc_path), ref=request.base_commit, document_id=edit.doc_id
        ),
    )
    result: dict[str, dict[str, str] | str] = {
        edit.key: str(edit.expected_version)
        for edit in request.edits
        if edit.kind == BODY_KIND and WHOLE_FILE_PATH in edit.values
    }
    for edit, versions in zip(updates, fetched, strict=True):
        keys = _top_keys(edit, mappings.get(edit.doc_kind))
        # 編集を始めたときの文書に無い項目を加える: 文書の全体のバージョンで照合する
        if not keys <= versions.keys():
            result[edit.key] = str(edit.expected_version)
            continue
        result[edit.key] = {key: versions[key] for key in keys}
    return result


async def whole_file_contents(
    client: ProjectIndexClient, source_id: str, request: CommitRequest
) -> dict[str, str | None]:
    """YAML の文書の `@file` の変更ごとに、編集を始めたときの文書のファイルの本文（records の行の文書は None）を求める。"""
    targets = [edit for edit in request.edits if _is_yaml_whole_file(edit)]
    details = await _fetch_at_base_commit(
        request,
        targets,
        lambda edit: client.document(
            source_id, str(edit.doc_path), ref=request.base_commit, document_id=edit.doc_id
        ),
    )
    return {edit.key: detail.content for edit, detail in zip(targets, details, strict=True)}


async def _fetch_at_base_commit[T](
    request: CommitRequest, edits: list[Edit], fetch: Callable[[Edit], Awaitable[T]]
) -> list[T]:
    """変更ごとに編集を始めたときのコミットの文書を並行して取得し、変更の並び順で返却する。

    編集を始めたときのコミットがクローンに無いときは 409、文書が無い変更があるときは 404 で断る。
    """
    found: dict[str, T] = {}

    async def fetch_one(edit: Edit) -> None:
        """1 件を取得する。文書が無ければ記録しない。"""
        try:
            found[edit.key] = await fetch(edit)
        except DocumentNotFoundError:
            return

    try:
        async with asyncio.TaskGroup() as group:
            for edit in edits:
                group.create_task(fetch_one(edit))
    except ExceptionGroup as group_error:
        first = group_error.exceptions[0]
        # 編集を始めたときのコミットがクローンに無い: 書き込みの API と同じく起点に使えないとして断る
        if isinstance(first, RefNotFoundError):
            raise EditsRejectedError(
                message=f"編集を始めたときのコミット {request.base_commit} がありません（not_found）",
                status_code=HTTP_CONFLICT,
                problem_title=BASE_COMMIT_UNUSABLE,
            ) from first
        raise first from None
    # 編集を始めたときの文書が無い: project-index へ送信せずに 404 で断る
    missing = [
        EditError(key=edit.key, reason="編集を始めたときの文書がありません")
        for edit in edits
        if edit.key not in found
    ]
    if missing:
        raise EditsRejectedError(
            message="編集を始めたときの文書が見つかりません",
            status_code=HTTP_NOT_FOUND,
            errors=missing,
        )
    return [found[edit.key] for edit in edits]


def _top_keys(edit: Edit, metadata: Mapping[str, str] | None) -> set[str]:
    """変更が修正する文書の最上位のキーを求める（本文の変更は項目のパスの先頭）。"""
    if edit.kind == BODY_KIND:
        return {matched.group(1) for path in edit.values if (matched := _TOP_KEY.match(path))}
    return {
        mapping.key
        for column in edit.values
        if (mapping := key_mapping(metadata, column)) is not None
    }


def _pr_url(stdout: str) -> str | None:
    """標準出力の空でない最後の行が `https://` で始まるとき、その行を返却する。"""
    lines = [line.strip() for line in stdout.splitlines() if line.strip()]
    if lines and lines[-1].startswith(PR_URL_PREFIX):
        return lines[-1]
    return None


def _conflict_reasons(
    item: models.ConflictError, index_keys: list[tuple[OperationKind, int, str]], edits: list[Edit]
) -> list[ConflictReason]:
    """`errors[]` の 1 件を変更の `key` と理由の組にする。"""
    violation = _violation(item, index_keys, "")
    # 文書のバージョンが合わない: `path` が文書の ID なので、その文書を変える変更ごとに 1 件にする
    if violation.key is None and violation.path is not None:
        keys = [edit.key for edit in edits if edit.doc_id == violation.path]
        if keys:
            return [ConflictReason(key=key, reason=violation.reason) for key in keys]
    return [ConflictReason(key=violation.key, reason=violation.reason)]


def to_conflict(
    conflict: models.ConflictSummary,
    index_keys: list[tuple[OperationKind, int, str]],
    edits: list[Edit],
) -> ConflictResult:
    """project-index の応答の `conflict` を、変更の `key` に戻した理由と PR の URL にする。"""
    reasons = [
        reason for item in conflict.errors for reason in _conflict_reasons(item, index_keys, edits)
    ]
    script = conflict.script
    # スクリプトの指定が無い・差分確認: スクリプトの結果は無い
    result_script = (
        ConflictScript(
            exit_code=script.exit_code,
            timed_out=script.timed_out,
            pr_url=_pr_url(script.stdout),
            stderr=script.stderr,
        )
        if script is not None
        else None
    )
    return ConflictResult(
        branch=conflict.branch,
        base_commit=conflict.base_commit,
        reasons=reasons,
        script=result_script,
    )


def _timeout_message(limit: float, *, dry_run: bool) -> str:
    """書き込みの API の時間切れの説明を、差分確認とコミットで分けて作る。"""
    if dry_run:
        return f"project-index の応答を{timeout_reason(limit, WRITE_TIMEOUT_KEY)}"
    return (
        f"project-index の応答を待つ上限の {limit:g} 秒を超えたため、"
        f"コミットされたかが分かりません。{timeout_setting_guide(WRITE_TIMEOUT_KEY)}"
    )


async def commit_edits(
    client: ProjectIndexClient,
    source_id: str,
    request: CommitRequest,
    *,
    convert: ConvertService,
) -> CommitResult:
    """変更を検証・変換して書き込みの API へ 1 回送信し、結果か変更ごとの理由を返却する。"""
    # 1. 送信の前の変更の確認と、本文の変更は修正できる項目のパスか（メタデータの列は書き込みと削除への変換でも確認する）
    check_edits(request.edits)
    await _check_body_paths(client, source_id, request, convert)
    # 2. 列と文書のキーの対応（元のキーへ戻せる列かの確認に使用する）
    config = await client.source_config(source_id)
    mappings = {row.id: dict(row.metadata) for row in config.value.documents}
    # 3. 編集を始めたときの項目ごとのバージョンと、YAML の文書のファイル全体の変更の送信の仕方を決めるファイルの本文
    expected_versions = await item_expected_versions(client, source_id, request, mappings)
    contents = await whole_file_contents(client, source_id, request)
    check_whole_file_values(request.edits, contents)
    # 4. 書き込みと削除にして送信する
    writes, deletes, indexes = to_operations(request.edits, mappings, expected_versions, contents)
    # project-index の書き込みの API は説明を必須にしているため、差分確認は固定の説明を送信する
    body = models.CommitDocumentsBody(
        writes=list(writes),
        deletes=deletes,
        message=DRY_RUN_MESSAGE if request.dry_run else request.message or "",
        dry_run=request.dry_run,
        base_commit=request.base_commit,
    )
    try:
        status, response = await client.commit_documents(source_id, body)
    except ProjectIndexTimeoutError as error:
        logger.warning(
            "直コミットを打ち切った（%s・dryRun=%s・%d 件・待ちの上限）",
            source_id,
            request.dry_run,
            len(request.edits),
        )
        raise EditsRejectedError(
            message=_timeout_message(error.limit_sec, dry_run=request.dry_run),
            status_code=HTTP_GATEWAY_TIMEOUT,
            **_unknown_outcome(dry_run=request.dry_run),
        ) from error
    except ProjectIndexUnreachableError as error:
        # コミットされていない失敗（接続の失敗・差分確認・配信元を読み込み中）: そのまま伝える
        if not error.outcome_unknown:
            raise
        logger.warning(
            "直コミットの送信後に切断した（%s・dryRun=%s・%d 件・%s）",
            source_id,
            request.dry_run,
            len(request.edits),
            error.reason,
        )
        raise ProjectIndexUnreachableError(
            message=(
                f"project-index との接続が切れたため、コミットされたかが分かりません。{error.reason}"
            ),
            address=error.address,
            reason=error.reason,
            kind=error.kind,
            **_unknown_outcome(dry_run=request.dry_run),
        ) from error
    except ProjectIndexResponseError as error:
        logger.warning("直コミットの応答が契約と違う（%s・%d）", source_id, error.status_code)
        raise EditsRejectedError(
            message=(
                f"project-index の {error.status_code} の応答が書き込みの応答の型に合いません。"
                f"{error.reason}"
            ),
            status_code=HTTP_BAD_GATEWAY,
            **_unknown_outcome(dry_run=request.dry_run),
        ) from error
    # 衝突したときは残したブランチ、コミットしたときはその SHA を記録する
    outcome = "-"
    if isinstance(response, models.CommitDocumentsResponse) and response.conflict is not None:
        outcome = f"衝突・{response.conflict.branch or '-'}"
    elif isinstance(response, models.CommitDocumentsResponse) and response.commit is not None:
        outcome = response.commit.sha
    logger.info(
        "直コミットを送信した（%s・dryRun=%s・%d 件・%d・%s）",
        source_id,
        request.dry_run,
        len(request.edits),
        status,
        outcome,
    )
    if not isinstance(response, models.CommitDocumentsResponse):
        raise _rejected(status, response, request.edits, indexes, dry_run=request.dry_run)
    parsed = response
    # 5. project-index の結果を変更の `key` に戻す
    try:
        results = [
            EditResult(
                key=_key_of(indexes, item.kind, item.index) or item.id or "",
                # ファイル全体の置き換えの結果は修正として返却する
                status=_RESULT_STATUS.validate_python(
                    "updated" if item.status == REPLACED_STATUS else item.status
                ),
                version=item.version,
                # 削除の結果などの null の差分は空の文字列として受ける
                diff=item.diff or "",
            )
            for item in parsed.results
        ]
    except ValidationError as error:
        raise EditsRejectedError(
            message=f"project-index の 200 の応答が書き込みの応答の型に合いません。{error}",
            status_code=HTTP_BAD_GATEWAY,
            **_unknown_outcome(dry_run=request.dry_run),
        ) from error
    return CommitResult(
        applied=parsed.applied,
        results=results,
        commit=CommitInfo(sha=parsed.commit.sha, branch=parsed.commit.branch)
        if parsed.commit is not None
        else None,
        conflict=to_conflict(parsed.conflict, indexes, request.edits)
        if parsed.conflict is not None
        else None,
    )
