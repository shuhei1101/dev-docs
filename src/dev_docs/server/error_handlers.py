"""例外から RFC 9457 の problem+json への変換。"""

from __future__ import annotations

import logging
from collections.abc import Mapping

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse, Response
from pydantic.alias_generators import to_camel
from starlette.exceptions import HTTPException as StarletteHTTPException

from dev_docs.shared.errors import (
    DevDocsError,
    InvalidArgumentError,
    ProjectIndexResponseError,
    ProjectIndexUnreachableError,
)
from dev_docs.shared.plain_value import PlainDict, PlainMapping, PlainValue
from dev_docs.shared.schema_check import format_path

logger = logging.getLogger(__name__)

PROBLEM_TYPE_BASE = "urn:dev-docs:error:"
PROBLEM_JSON = "application/problem+json"
BAD_REQUEST = 400
NOT_PARSEABLE_PARTS = ("body", "query", "path")


def _camelize(value: PlainValue) -> PlainValue:
    """入れ子のキーを camelCase にする（値が全て配列の辞書は文書の ID などの索引なのでキーを保つ）。"""
    if isinstance(value, dict):
        keep = bool(value) and all(isinstance(item, list) for item in value.values())
        return {(key if keep else to_camel(key)): _camelize(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_camelize(item) for item in value]
    return value


def _problem(
    name: str,
    status: int,
    detail: str,
    extra: PlainDict,
    headers: Mapping[str, str] | None = None,
) -> JSONResponse:
    """problem+json の応答を作る。"""
    body = {
        "type": f"{PROBLEM_TYPE_BASE}{name}",
        "title": name,
        "status": status,
        "detail": detail,
        **extra,
    }
    return JSONResponse(body, status_code=status, media_type=PROBLEM_JSON, headers=headers)


def problem_of(error: DevDocsError, fields: PlainMapping | None = None) -> JSONResponse:
    """`DevDocsError` を problem+json の応答にする（`fields` は本文に追加する値）。"""
    details = error.details()
    detail = error.message
    if isinstance(error, ProjectIndexUnreachableError):
        # つながらなかった接続先と理由は 1 階層目に配置せず `projectIndex` にまとめる
        details = {
            "project_index": {
                "address": error.address,
                "reason": error.reason,
                "kind": error.kind,
            }
        }
        logger.error(
            "project-index につながらない（%s・%s・%s）", error.address, error.reason, error.kind
        )
    elif isinstance(error, ProjectIndexResponseError) and error.address:
        # project-index が処理に失敗したときも、接続先と理由を `projectIndex` にまとめる
        details = {
            "status_code": error.status_code,
            "summary": error.summary,
            "project_index": {"address": error.address, "reason": error.reason, "kind": "failed"},
        }
        detail = f"project-index（{error.address}）が要求を処理できませんでした。{error.reason}"
        logger.error(
            "project-index が処理に失敗した（%s・%s・%s）", error.address, error.reason, "failed"
        )
    elif isinstance(error, ProjectIndexResponseError):
        # 接続先を持たない想定しない応答は、今までどおり状態コードと本文の先頭だけを返す
        details = {"status_code": error.status_code, "summary": error.summary}
    extra: PlainDict = {
        "nextSteps": error.next_steps,
        **{to_camel(key): _camelize(value) for key, value in details.items()},
    }
    violations = getattr(error, "violations", None)
    if violations:
        extra["errors"] = [
            {"path": item.path, "reason": item.rule, **({"fix": item.fix} if item.fix else {})}
            for item in violations
        ]
    # 書き込まれたかが分からない失敗のみ、画面が「失敗した」場合と区別できるようにする
    if error.outcome_unknown:
        extra["outcomeUnknown"] = True
    return _problem(error.name, error.http_status(), detail, {**extra, **(fields or {})})


def register_error_handlers(app: FastAPI) -> None:
    """画面の API・画面の配信の例外を RFC 9457 の problem+json にするハンドラを登録する。"""

    @app.exception_handler(DevDocsError)
    async def dev_docs_error(request: Request, error: Exception) -> Response:
        assert isinstance(error, DevDocsError)  # noqa: S101
        return problem_of(error)

    @app.exception_handler(RequestValidationError)
    async def request_invalid(request: Request, error: Exception) -> Response:
        assert isinstance(error, RequestValidationError)  # noqa: S101
        errors = [
            {
                "path": format_path(
                    part
                    for index, part in enumerate(item["loc"])
                    if not (index == 0 and part in NOT_PARSEABLE_PARTS)
                ),
                "reason": item["msg"],
            }
            for item in error.errors()
        ]
        return _problem(
            InvalidArgumentError.__name__,
            BAD_REQUEST,
            f"引数が正しくありません: {len(errors)} 件",
            {"nextSteps": [], "errors": errors},
        )

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, error: Exception) -> Response:
        assert isinstance(error, StarletteHTTPException)  # noqa: S101
        # 例外のヘッダー（405 の `Allow` など）は応答に含める
        return _problem(
            "HttpError",
            error.status_code,
            str(error.detail),
            {"nextSteps": []},
            headers=error.headers,
        )

    @app.exception_handler(Exception)
    async def unexpected(request: Request, error: Exception) -> Response:
        logger.error(
            "要求の処理に失敗した（%s・%s・%s）",
            request.method,
            request.url.path,
            error,
            exc_info=error,
        )
        return PlainTextResponse("Internal Server Error", status_code=500)
