"""project-index の読み取り API・書き込みの API・端末の設定の API の呼び出し。

入出力の原本は、`schemas/project-index.openapi.json`。
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from collections.abc import Collection, Mapping, Sequence
from datetime import datetime
from http import HTTPStatus
from typing import Literal, cast
from urllib.parse import quote

import httpx
from pydantic import BaseModel, TypeAdapter, ValidationError

from dev_docs.integrations.project_index import models
from dev_docs.integrations.project_index.types import (
    LISTED_METADATA_KEYS,
    CommitSummary,
    DecisionIndex,
    DocumentDetail,
    DocumentList,
    DocumentRow,
    FileContent,
    IndexedDocument,
    IndexFailure,
    NamedRef,
    RefList,
    SearchHit,
    SearchHits,
    SettingsSourcesView,
    SourceConfig,
    SourceState,
    SourceView,
    parse_document_list,
)
from dev_docs.shared.errors import (
    DevDocsError,
    DocumentNotFoundError,
    FileTooLargeError,
    InvalidArgumentError,
    ProjectIndexRejectedError,
    ProjectIndexResponseError,
    ProjectIndexTimeoutError,
    ProjectIndexUnreachableError,
    RefNotFoundError,
    SettingsVersionConflictError,
    SourceNotServedError,
    UnknownSourceError,
    Violation,
    timeout_reason,
)
from dev_docs.shared.plain_value import PlainDict, PlainValue, mapping_of

logger = logging.getLogger(__name__)

# 1 回の要求の応答を待つ上限を変更する端末の設定のキー
READ_TIMEOUT_KEY = "timeouts.project_index.read_sec"
# 直コミットの書き込みの応答を待つ上限を変更する端末の設定のキー
WRITE_TIMEOUT_KEY = "timeouts.project_index.write_sec"
# 閉じるときに残る通信を待つ上限を変更する端末の設定のキー
CLOSE_TIMEOUT_KEY = "timeouts.project_index.close_sec"
SUMMARY_CHARS = 200
REFUSED_REASON = "接続を拒否されました（Connection refused）"
HTTP_CONFLICT = 409
HTTP_BAD_REQUEST = 400
HTTP_NOT_FOUND = 404
# project-index の失敗の応答の `Content-Type`
PROBLEM_JSON = "application/problem+json"
HTTP_UNPROCESSABLE = 422
SUCCESS_MIN = 200
SUCCESS_MAX = 299
# 失敗の本文の検証の型（例外ごとのモデルを `type` で判別する）
PROBLEM_ADAPTER: TypeAdapter[models.ProblemDetail] = TypeAdapter(models.ProblemDetail)


def _seg(value: str) -> str:
    """パスの要素を URL エンコードする（`/` も含めて）。"""
    return quote(value, safe="")


def _violations(
    errors: Sequence[models.ProblemFieldError | models.SourceViolation] | None,
) -> list[Violation]:
    """problem+json・配信元の状態の `errors[]` の `{path, reason}` を `Violation` にする（`None` は空）。"""
    return [Violation(path=item.path, rule=item.reason) for item in errors or []]


def _is_refused(error: httpx.TransportError) -> bool:
    """例外の原因を順にたどり、接続を拒否されたことによる失敗かを返却する。"""
    # 接続した後の失敗は、接続の拒否にならない
    if not isinstance(error, httpx.ConnectError):
        return False
    current: BaseException | None = error
    while current is not None:
        if isinstance(current, ConnectionRefusedError):
            return True
        # 接続先のアドレスが複数ある場合は、アドレスごとの失敗がグループに入る
        if isinstance(current, BaseExceptionGroup):
            group = cast("BaseExceptionGroup[BaseException]", current)
            if group.subgroup(ConnectionRefusedError) is not None:
                return True
        # httpcore が `raise ... from None` で送出し直した例外は、元の例外を `__context__` のみに持つ。
        # それ以外の `__context__` は、呼び出し元が処理中の別の例外のことがあるため、たどらない
        context = current.__context__ if current.__suppress_context__ else None
        current = current.__cause__ or context
    return False


def _transport_reason(error: httpx.TransportError) -> str:
    """時間切れ以外の通信の失敗から、失敗の種類が分かる理由を作る。"""
    if _is_refused(error):
        return REFUSED_REASON
    name = type(error).__name__
    message = str(error)
    # 応答の途中の切断など、文が空の例外は型の名前のみにする
    return (
        f"通信に失敗しました（{name}: {message}）" if message else f"通信に失敗しました（{name}）"
    )


def _problem(response: httpx.Response) -> models.ProblemDetail | None:
    """2xx 以外の応答の本文を例外ごとのモデルにする（参照できなければ `None`）。"""
    try:
        return PROBLEM_ADAPTER.validate_json(response.content)
    except ValidationError:
        return None


def _conflict_current(response: httpx.Response) -> str:
    """409 の本文の今の内容のバージョンを返却する（参照できない・null なら空の文字列）。"""
    problem = _problem(response)
    if isinstance(problem, models.SettingsVersionMismatchErrorProblem):
        return problem.current
    return ""


def problem_errors(problem: models.ProblemDetail | None) -> list[models.ProblemFieldError]:
    """例外ごとのモデルが宣言した `errors[]`（宣言しない・null なら空）。"""
    errors: list[models.ProblemFieldError] | None = getattr(problem, "errors", None)
    return errors or []


def _failure(value: models.ConversionError | None) -> IndexFailure | None:
    """変換か読み込みの失敗を `IndexFailure` にする。"""
    if value is None:
        return None
    return IndexFailure(
        reason=value.reason.value,
        kind=value.kind,
        detail=value.detail,
        script=value.script,
        file=value.file,
        line=value.line,
        column=value.column,
    )


def _state(value: models.SettingsSourceStatus | models.SettingsSourceRow) -> SourceState:
    """配信元の状態を `SourceState` にする。"""
    version = value.config_version
    return SourceState(
        id=value.id,
        status=value.status.value,
        errors=_violations(value.errors),
        config=list(value.config) if isinstance(value, models.SettingsSourceRow) else [],
        config_version=(version.config, version.server) if version is not None else None,
    )


class ProjectIndexClient:
    """project-index の API を `httpx.AsyncClient` で呼び、応答を型にする。"""

    def __init__(
        self,
        address: str,
        *,
        timeout: float,
        write_timeout: float,
        close_timeout: float,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.address = address.rstrip("/")
        self.timeout = timeout
        self.write_timeout = write_timeout
        self.close_timeout = close_timeout
        self._client = httpx.AsyncClient(
            base_url=self.address, timeout=timeout, transport=transport
        )
        # 続いている通信。待つ側が取り消された後の通信も、終了するまで含める
        self._exchanges: set[asyncio.Task[httpx.Response]] = set()

    async def aclose(self) -> None:
        """残る通信の終了を `close_timeout` まで待ち、超えた通信を取り消してから、HTTP のクライアントを閉じる。"""
        if self._exchanges:
            _, pending = await asyncio.wait(self._exchanges, timeout=self.close_timeout)
            # 上限を超えた通信が残る: 取り消しの完了を待ってから、クライアントを閉じる
            if pending:
                logger.warning(
                    "終了時に残る project-index への通信を %d 件取り消した（%s）",
                    len(pending),
                    timeout_reason(self.close_timeout, CLOSE_TIMEOUT_KEY),
                )
                for exchange in pending:
                    exchange.cancel()
                await asyncio.wait(pending)
        await self._client.aclose()

    def _forget(self, exchange: asyncio.Task[httpx.Response]) -> None:
        """終了した通信を、続いている通信から除く。"""
        self._exchanges.discard(exchange)
        # 待つ側が取り消された後の失敗: 受け取らないと、未取得の例外として記録される
        if not exchange.cancelled():
            exchange.exception()

    async def _exchange(
        self,
        method: str,
        path: str,
        *,
        limit: float,
        params: Mapping[str, str | int] | None = None,
        body: PlainValue = None,
    ) -> httpx.Response:
        """呼び出し元の取り消しから切り離したタスクで 1 回通信し、本文まで受け取った応答を `limit` 秒まで待つ。

        接続の確立の途中で通信を取り消すと、確立した接続が閉じられずに残る。
        このため、呼び出し元の取り消しと時間切れでは通信を取り消さず、httpx の接続の制限時間も設けない。
        """

        async def communicate() -> httpx.Response:
            response = await self._client.request(
                method,
                path,
                params=params,
                json=body,
                timeout=httpx.Timeout(limit, connect=None),
            )
            await response.aread()
            return response

        exchange = asyncio.create_task(communicate())
        self._exchanges.add(exchange)
        exchange.add_done_callback(self._forget)
        # `asyncio.wait` は、待つ側が取り消されても、待っているタスクを取り消さない
        async with asyncio.timeout(limit):
            await asyncio.wait([exchange])
        return exchange.result()

    def _validate[M: BaseModel](self, model: type[M], response: httpx.Response) -> M:
        """応答の本文を生成したモデルで検証し、契約と違えば `ProjectIndexResponseError` にする。"""
        try:
            return model.model_validate_json(response.content)
        except ValidationError as error:
            raise self._contract_error(response, error) from error

    def _contract_error(
        self, response: httpx.Response, error: ValidationError
    ) -> ProjectIndexResponseError:
        """契約と違う応答の本文を `ProjectIndexResponseError` にする。"""
        summary = response.text[:SUMMARY_CHARS]
        first = error.errors()[0]
        location = ".".join(str(part) for part in first["loc"])
        reason = f"{location}: {first['msg']}"
        return ProjectIndexResponseError(
            message=f"project-index の応答が契約と違います: {reason}",
            status_code=response.status_code,
            summary=summary,
            address=self.address,
            reason=reason,
        )

    def _unreachable(
        self,
        reason: str,
        *,
        kind: Literal["unreachable", "timeout", "loading", "unsupported"] = "unreachable",
        outcome_unknown: bool = False,
    ) -> ProjectIndexUnreachableError:
        return ProjectIndexUnreachableError(
            address=self.address, reason=reason, kind=kind, outcome_unknown=outcome_unknown
        )

    async def request(
        self,
        method: str,
        path: str,
        *,
        params: Mapping[str, str | int | None] | None = None,
        body: PlainValue = None,
        unsupported_on_route_not_found: bool = False,
    ) -> httpx.Response:
        """project-index へ 1 回要求し、つながらない・打ち切った・断られたことを例外に変える。

        `unsupported_on_route_not_found` が真なら、経路の無い要求への 404（`HttpError` か
        problem+json でない本文）を、経路を持たない古い project-index として扱う。
        project-index に後から入った経路の呼び出しが指定する。
        """
        query = {key: value for key, value in (params or {}).items() if value is not None}
        # 書き込みの要求は、接続した後の失敗では書き込まれたかが分からない
        writes = method != "GET"
        try:
            response = await self._exchange(
                method, path, limit=self.timeout, params=query, body=body
            )
        except (TimeoutError, httpx.TimeoutException) as error:
            raise self._unreachable(
                timeout_reason(self.timeout, READ_TIMEOUT_KEY),
                kind="timeout",
                outcome_unknown=writes,
            ) from error
        except httpx.TransportError as error:
            raise self._unreachable(
                _transport_reason(error),
                outcome_unknown=writes and not isinstance(error, httpx.ConnectError),
            ) from error
        status = response.status_code
        if SUCCESS_MIN <= status <= SUCCESS_MAX or status == HTTP_CONFLICT:
            return response
        problem = _problem(response)
        media_type = response.headers.get("content-type", "").split(";")[0].strip()
        # 経路の無い要求への 404: project-index が返却する HttpError か、problem+json でない本文
        route_missing = isinstance(problem, models.HttpErrorProblem) or media_type != PROBLEM_JSON
        if status == HTTP_NOT_FOUND and unsupported_on_route_not_found and route_missing:
            raise self._unreachable(f"{method} {path}", kind="unsupported")
        # 本文を参照できない・キーを宣言しない・null のときは、文字列を空・`errors[]` を空として扱う
        detail = (problem.detail if problem is not None else None) or ""
        errors = problem_errors(problem)
        if status == HTTP_NOT_FOUND:
            # 404 は例外ごとのモデルで分ける
            match problem:
                case models.UnknownSourceErrorProblem():
                    value = problem.value or ""
                    raise UnknownSourceError(
                        message=detail or f"配信元がありません: {value}", source_id=value
                    )
                case models.SourceNotServedErrorProblem():
                    value = problem.value or ""
                    raise SourceNotServedError(
                        message=detail or f"{value} は配信していません",
                        violations=_violations(errors),
                        disabled=problem.disabled,
                    )
                case models.RefNotFoundErrorProblem():
                    raise RefNotFoundError(
                        message=detail or f"ref を解決できません: {problem.value}",
                        argument=problem.argument or "ref",
                        value=problem.value,
                    )
                case (
                    models.DocumentNotFoundErrorProblem()
                    | models.DecisionNotFoundErrorProblem()
                    | models.SourceFileNotFoundErrorProblem()
                ):
                    value = problem.value or ""
                case _:
                    value = ""
            raise DocumentNotFoundError(
                message=detail or f"文書がありません: {value}", missing=[value]
            )
        if status == HTTP_BAD_REQUEST:
            raise InvalidArgumentError(message=detail, violations=_violations(errors))
        if status == HTTP_UNPROCESSABLE and isinstance(problem, models.FileTooLargeErrorProblem):
            raise FileTooLargeError(
                message=detail, limit_bytes=problem.limit_bytes, size_bytes=problem.size_bytes
            )
        if status == HTTP_UNPROCESSABLE:
            raise ProjectIndexRejectedError(
                message=detail or "project-index が要求を受け付けませんでした",
                violations=_violations(errors),
            )
        # 配信元を読み込み中: 要求は処理されていないため、待ってから再試行できる失敗にする
        if isinstance(problem, models.SourceLoadingErrorProblem):
            raise self._unreachable(problem.detail, kind="loading")
        summary = response.text[:SUMMARY_CHARS]
        raise ProjectIndexResponseError(
            message=f"project-index が {status} を返却しました: {summary}",
            status_code=status,
            summary=summary,
            address=self.address,
            reason=detail or summary,
        )

    async def list_sources(self) -> list[SourceState]:
        """配信元の一覧と配信元ごとの状態を返却する。"""
        # 全ての配信元の読み込みを待たず、読み込み中の配信元は `loading` で受ける
        response = await self.request("GET", "/sources", params={"include_loading": "true"})
        value = self._validate(models.SettingsSourcesResponse, response)
        return [_state(item) for item in value.sources]

    async def source_view(self, source: str) -> SourceView:
        """配信元の設定のうち画面が使用するキーと、Git の配信元か・既定のリビジョンを返却する。"""
        try:
            async with asyncio.TaskGroup() as group:
                config_task = group.create_task(self.source_config(source))
                refs_task = group.create_task(self.refs(source, commits=0))
        except ExceptionGroup as group_error:
            # 呼び出し元へは最初の例外（UnknownSourceError など）をそのまま伝える
            raise group_error.exceptions[0] from None
        return build_source_view(source, config_task.result(), refs_task.result())

    async def source_config(self, source: str) -> SourceConfig:
        """配信元の設定の応答の本文と、その内容のハッシュを返却する。"""
        response = await self.request(
            "GET", f"/sources/{_seg(source)}/config", params={"schemas": "true"}
        )
        return SourceConfig(
            value=self._validate(models.SourceConfigResponse, response),
            config_hash=hashlib.sha256(response.content).hexdigest(),
        )

    async def fetch_document_list(
        self, source: str, *, ref: str | None = None, values: bool = True
    ) -> models.DocumentListResponse:
        """リビジョンの全ての文書の検証した応答を、行の文書の種類を知る前に返却する。"""
        response = await self.request(
            "GET",
            f"/sources/{_seg(source)}/docs",
            params={"ref": ref, "values": "true" if values else None, "common_keys": "true"},
        )
        return self._validate(models.DocumentListResponse, response)

    async def list_documents(
        self,
        source: str,
        *,
        ref: str | None = None,
        record_kinds: Collection[str] = (),
        values: bool = True,
    ) -> DocumentList:
        """リビジョンの全ての文書を返却する。"""
        value = await self.fetch_document_list(source, ref=ref, values=values)
        return parse_document_list(source, value, record_kinds=record_kinds)

    async def item_versions(
        self, source: str, path: str, *, ref: str, document_id: str
    ) -> dict[str, str]:
        """指定のリビジョンの文書の、最上位のキーごとのバージョンを返却する。"""
        encoded = "/".join(_seg(part) for part in path.split("/"))
        response = await self.request(
            "GET",
            f"/sources/{_seg(source)}/docs/{encoded}",
            params={"ref": ref, "id": document_id},
        )
        return self._validate(models.DocumentValueResponse, response).item_versions

    async def file(self, source: str, path: str, *, ref: str | None = None) -> FileContent:
        """配信元のリビジョンのファイルを、バイト列と `Content-Type` で返却する。"""
        encoded = "/".join(_seg(part) for part in path.split("/"))
        response = await self.request(
            "GET",
            f"/sources/{_seg(source)}/files/{encoded}",
            params={"ref": ref},
            unsupported_on_route_not_found=True,
        )
        return FileContent(
            content=response.content,
            media_type=response.headers.get("content-type", "application/octet-stream"),
        )

    async def document(
        self,
        source: str,
        path: str,
        *,
        ref: str | None = None,
        document_id: str | None = None,
    ) -> DocumentDetail:
        """1 件の文書の値・本文と、`converters[]` の Markdown か失敗を返却する。"""
        encoded = "/".join(_seg(part) for part in path.split("/"))
        response = await self.request(
            "GET",
            f"/sources/{_seg(source)}/docs/{encoded}",
            params={"ref": ref, "id": document_id},
        )
        value = self._validate(models.DocumentValueResponse, response)
        document: IndexedDocument | None = None
        # YAML として読み込めなかった文書は値を持たない
        if value.value is not None:
            metadata = value.metadata
            listed: PlainDict = (
                metadata.model_dump(include=set(LISTED_METADATA_KEYS))
                if metadata is not None
                else dict.fromkeys(LISTED_METADATA_KEYS)
            )
            if metadata is not None and metadata.common_keys is not None:
                listed.update(metadata.common_keys.model_dump(mode="json", exclude_none=True))
            document = IndexedDocument(
                id=metadata.id if metadata is not None else "",
                kind=metadata.kind if metadata is not None else "",
                source_id=source,
                path=value.path,
                data=dict(value.value),
                metadata=listed,
                version="",
                body=value.body or "",
                body_path=value.body_path,
                updated=value.updated_at,
            )
        return DocumentDetail(
            document=document,
            markdown=value.markdown,
            failure=_failure(value.conversion_error),
            content=value.content,
        )

    async def decisions(self, source: str) -> DecisionIndex:
        """検討事項の ID ごとの該当するフォルダの数を返却する。"""
        response = await self.request("GET", f"/sources/{_seg(source)}/decisions")
        value = self._validate(models.DecisionListResponse, response)
        return DecisionIndex(counts={item.id: item.folders for item in value.decisions})

    async def decision(self, source: str, decision_id: str) -> str:
        """ちょうど 1 つのフォルダにある検討事項の文書の本文を返却する。"""
        response = await self.request(
            "GET", f"/sources/{_seg(source)}/decisions/{_seg(decision_id)}"
        )
        return self._validate(models.DecisionResponse, response).body

    async def search(
        self,
        source: str,
        q: str,
        *,
        ref: str | None = None,
        limit: int,
        include_excluded: bool = False,
    ) -> SearchHits:
        """単語を含む文書と一致した箇所を返却する。"""
        params: dict[str, str | int | None] = {"q": q, "ref": ref, "limit": limit}
        if include_excluded:
            params["include_excluded"] = "true"
        response = await self.request("GET", f"/sources/{_seg(source)}/search", params=params)
        value = self._validate(models.SearchResult, response)
        return SearchHits(
            total_count=value.total_count,
            items=[
                SearchHit(
                    id=item.id,
                    path=item.file_path,
                    name=item.name,
                    snippets=list(item.snippets),
                    excluded=item.excluded,
                    match_count=item.match_count,
                )
                for item in value.items
            ],
            excluded_count=value.excluded_count,
        )

    async def refs(self, source: str, *, commits: int) -> RefList:
        """配信元のブランチ・タグ・最近の commit を返却する。"""
        response = await self.request(
            "GET", f"/sources/{_seg(source)}/refs", params={"commits": commits}
        )
        value = self._validate(models.RefsResponse, response)
        return RefList(
            git=value.git,
            default_ref=value.default_ref,
            branches=[NamedRef(name=b.name, commit=b.commit) for b in value.branches],
            tags=[NamedRef(name=t.name, commit=t.commit) for t in value.tags],
            commits=[
                CommitSummary(
                    commit=c.commit, date=datetime.fromisoformat(c.date), subject=c.subject
                )
                for c in value.commits
            ],
        )

    async def settings_sources(self) -> SettingsSourcesView:
        """project-index の端末の設定の `sources[]` の行と状態を返却する。"""
        response = await self.request("GET", "/settings/sources")
        value = self._validate(models.SettingsSourcesView, response)
        return SettingsSourcesView(
            settings_path=value.settings_path,
            rows=list(value.sources),
            states=[_state(item) for item in value.sources],
            version=value.version,
            # 行の直コミットの設定が無い配信元は、書き込みの API から直コミットできる種類が空
            write_api_kinds={
                item.id: list(item.direct_commit.write_api_kinds)
                if item.direct_commit is not None
                else []
                for item in value.sources
                if item.id is not None
            },
        )

    async def put_settings_sources(
        self, rows: list[PlainDict], *, expected_version: str | None = None
    ) -> SettingsSourcesView:
        """`sources[]` の全行の保存と読み直しを依頼し、保存した後の行・状態・内容のバージョンを返却する。"""
        body: PlainDict = {"sources": rows}
        if expected_version is not None:
            body["expectedVersion"] = expected_version
        response = await self.request("PUT", "/settings/sources", body=body)
        # 取得した後に端末の設定が変わった: 今の内容のバージョンを添えて例外にする
        if response.status_code == HTTP_CONFLICT:
            raise SettingsVersionConflictError(
                message="端末の設定は他の書き換えで変わっています",
                current=_conflict_current(response),
            )
        # PUT の応答は行（`config`・`scope`）を持たないため、取得し直す
        try:
            return await self.settings_sources()
        except DevDocsError as error:
            # 保存は受け付けられたが、保存した後の行を確認できない
            error.outcome_unknown = True
            raise

    async def save_settings_sources(
        self, rows: list[PlainDict], *, expected_version: str | None
    ) -> None:
        """内容のバージョンを照合して `sources[]` の全行を保存する。保存した後の行は取得しない。"""
        response = await self.request(
            "PUT",
            "/settings/sources",
            body={"sources": rows, "expectedVersion": expected_version},
        )
        # 取得した後に端末の設定が変わったときは、呼び出し側でやり直せるよう例外にする
        if response.status_code == HTTP_CONFLICT:
            summary = response.text[:SUMMARY_CHARS]
            raise ProjectIndexResponseError(
                message=f"project-index が {HTTP_CONFLICT} を返しました: {summary}",
                status_code=HTTP_CONFLICT,
                summary=summary,
            )

    async def commit_documents(
        self, source_id: str, body: models.CommitDocumentsBody
    ) -> tuple[int, models.CommitDocumentsResponse | models.ProblemDetail | None]:
        """書き込みの API へ 1 回送信し、状態コードと、生成したモデルで検証した本文を返却する。"""
        # 書き込みは検査・コミット・プッシュまで待つため、読み取りの制限時間ではなく書き込みの上限で打ち切る
        limit = self.write_timeout
        try:
            # 設定していないキー（onReferenced・branch・sourceConfig など）は送信せず、project-index の既定に任せる
            response = await self._exchange(
                "POST",
                f"/sources/{_seg(source_id)}/commits",
                limit=limit,
                body=body.model_dump(mode="json", by_alias=True, exclude_unset=True),
            )
        except (TimeoutError, httpx.TimeoutException) as error:
            raise ProjectIndexTimeoutError(
                message=f"project-index（{self.address}）が {limit:g} 秒以内に応答しませんでした",
                address=self.address,
                limit_sec=limit,
            ) from error
        except httpx.TransportError as error:
            # 接続した後の失敗は、コミットされたかが分からない（差分確認はコミットしない）
            raise self._unreachable(
                _transport_reason(error),
                outcome_unknown=body.dry_run is not True
                and not isinstance(error, httpx.ConnectError),
            ) from error
        if response.status_code == HTTPStatus.OK:
            return response.status_code, self._validate(models.CommitDocumentsResponse, response)
        # 読み込み中を除く 4xx・5xx は例外にせず、変更ごとの理由への戻しは呼び出し元に任せる
        try:
            json.loads(response.content)
        except ValueError:
            # 手前のプロキシの HTML など、JSON でない本文は状態コードだけで返却する
            return response.status_code, None
        try:
            problem = PROBLEM_ADAPTER.validate_json(response.content)
        except ValidationError as error:
            raise self._contract_error(response, error) from error
        # 配信元を読み込み中: 何も書き込まれないため、変更ごとの理由への戻しを必要としない
        if isinstance(problem, models.SourceLoadingErrorProblem):
            raise self._unreachable(problem.detail, kind="loading")
        return response.status_code, problem


def build_source_view(source: str, config: SourceConfig, refs: RefList) -> SourceView:
    """配信元の設定とリビジョンの一覧から、画面が使用する配信元の表示の設定を作る。"""
    value = config.value
    schemas = value.schemas or {}
    return SourceView(
        id=source,
        git=refs.git,
        default_ref=refs.default_ref if refs.git else None,
        nav=(
            value.nav.model_dump(mode="json", by_alias=True, exclude_unset=True)
            if value.nav is not None
            else None
        ),
        documents=[
            DocumentRow(
                id=row.id,
                paths=list(row.paths),
                schema=dict(mapping_of(schemas.get(row.id))),
                title=row.title,
                records=row.records,
                search=row.search,
                converter=row.converter,
                alias_type=row.alias_type,
                metadata=dict(row.metadata),
            )
            for row in value.documents
        ],
        decision_folders=list(value.decisions.folders),
        diff_ignore_keys=list(value.diff.ignore_keys),
        github_repository=value.github.repository if value.github is not None else None,
        github_issue_labels=list(value.github.issue_labels) if value.github is not None else [],
        config_hash=config.config_hash,
    )
