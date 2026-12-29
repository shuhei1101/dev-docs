from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import ClassVar, cast

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import BaseModel

from dev_docs.server.error_handlers import register_error_handlers
from dev_docs.shared.errors import (
    DevDocsError,
    ProjectIndexRejectedError,
    ProjectIndexResponseError,
    ProjectIndexUnreachableError,
    Violation,
    timeout_reason,
)
from dev_docs.shared.plain_value import PlainDict


class HiddenBody(BaseModel):
    """列の設定の本文の例。"""

    hidden: list[str]


@dataclass(kw_only=True)
class _SnakeError(DevDocsError):
    """snake_case のキーを持つ詳細を返却する例外。"""

    status: ClassVar[int] = 400
    settings_path: str = "x"
    missing: dict[str, str] = field(default_factory=lambda: {"source_id": "a"})
    candidates: dict[str, list[str]] = field(
        default_factory=lambda: {"tests/test_main": ["rule-auth"]}
    )


def test_register_error_handlers() -> None:
    """DevDocsError を problem+json にする（正常系）。"""
    # 準備
    app = FastAPI()
    register_error_handlers(app)

    @app.post("/boom")
    def boom() -> None:
        raise ProjectIndexRejectedError(
            message="検証に失敗", violations=[Violation(path="sources[0].config", rule="必須")]
        )

    client = TestClient(app)
    # 実行
    response = client.post("/boom")
    # 検証
    body = response.json()
    assert response.status_code == 422
    assert response.headers["content-type"].startswith("application/problem+json")
    assert body["type"] == "urn:dev-docs:error:ProjectIndexRejectedError"
    assert body["errors"] == [{"path": "sources[0].config", "reason": "必須"}]


def test_register_error_handlers_when_request_invalid() -> None:
    """本文の型の誤りを 400 にする（正常系）。"""
    # 準備
    app = FastAPI()
    register_error_handlers(app)

    @app.put("/columns")
    def columns(body: HiddenBody) -> None:
        return None

    client = TestClient(app)
    # 実行
    response = client.put("/columns", json={"hidden": "x"})
    # 検証
    assert response.status_code == 400
    assert response.json()["errors"][0]["path"] == "hidden"


def test_register_error_handlers_when_http_error() -> None:
    """ルートの無いパスを problem+json の 404 にする（正常系）。"""
    # 準備
    app = FastAPI()
    register_error_handlers(app)
    client = TestClient(app)
    # 実行
    response = client.get("/_api/none")
    # 検証
    assert response.status_code == 404
    assert response.headers["content-type"].startswith("application/problem+json")
    assert response.json()["type"] == "urn:dev-docs:error:HttpError"


def test_register_error_handlers_when_http_error_headers() -> None:
    """HTTPException のヘッダーを応答に追加する（正常系）。"""
    # 準備
    app = FastAPI()
    register_error_handlers(app)

    @app.post("/boom")
    def boom() -> None:
        raise HTTPException(status_code=405, headers={"Allow": "GET"})

    client = TestClient(app)
    # 実行
    response = client.post("/boom")
    # 検証
    assert response.status_code == 405
    assert response.headers["content-type"].startswith("application/problem+json")
    assert response.headers["allow"] == "GET"


def test_register_error_handlers_when_details_snake() -> None:
    """詳細のキーを camelCase にする（正常系）。"""
    # 準備
    app = FastAPI()
    register_error_handlers(app)

    @app.get("/boom")
    def boom() -> None:
        raise _SnakeError(message="失敗")

    client = TestClient(app)
    # 実行
    response = client.get("/boom")
    # 検証
    body = response.json()
    assert body["settingsPath"] == "x"
    assert body["missing"] == {"sourceId": "a"}
    assert body["candidates"] == {"tests/test_main": ["rule-auth"]}
    assert "nextSteps" in body
    assert not any("_" in key for key in body)


def test_register_error_handlers_when_project_index_unreachable(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """project-index につながらないことを 503 にする（正常系）。"""
    # 準備
    app = FastAPI()
    register_error_handlers(app)
    reason = "接続を拒否されました（Connection refused）"

    @app.get("/boom")
    def boom() -> None:
        raise ProjectIndexUnreachableError(address="http://127.0.0.1:8786", reason=reason)

    client = TestClient(app)
    # 実行
    with caplog.at_level(logging.ERROR):
        response = client.get("/boom")
    # 検証
    body = response.json()
    assert response.status_code == 503
    assert (
        body["detail"] == f"project-index（http://127.0.0.1:8786）に接続できませんでした。{reason}"
    )
    assert body["projectIndex"] == {
        "address": "http://127.0.0.1:8786",
        "reason": reason,
        "kind": "unreachable",
    }
    assert "address" not in body
    assert len([r for r in caplog.records if r.levelno == logging.ERROR]) == 1


def test_register_error_handlers_when_project_index_failed(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """project-index が処理に失敗したときの problem+json（正常系）。"""
    # 準備
    app = FastAPI()
    register_error_handlers(app)
    reason = "git archive --format=tar 006a490: 20 秒を超えたため止めました"

    @app.get("/boom")
    def boom() -> None:
        raise ProjectIndexResponseError(
            message="project-index が 500 を返却しました: ...",
            address="http://127.0.0.1:8786",
            status_code=500,
            summary="...",
            reason=reason,
        )

    client = TestClient(app)
    # 実行
    with caplog.at_level(logging.ERROR):
        response = client.get("/boom")
    # 検証
    body = response.json()
    assert response.status_code == 502
    assert body["projectIndex"] == {
        "address": "http://127.0.0.1:8786",
        "reason": reason,
        "kind": "failed",
    }
    assert body["detail"] == (
        f"project-index（http://127.0.0.1:8786）が要求を処理できませんでした。{reason}"
    )
    assert len([r for r in caplog.records if r.levelno == logging.ERROR]) == 1


def test_register_error_handlers_when_project_index_timed_out() -> None:
    """応答が無かったときの problem+json（正常系）。"""
    # 準備
    app = FastAPI()
    register_error_handlers(app)
    reason = timeout_reason(60, "timeouts.document.fetch_sec")

    @app.get("/boom")
    def boom() -> None:
        raise ProjectIndexUnreachableError(
            address="http://127.0.0.1:8786", reason=reason, kind="timeout"
        )

    client = TestClient(app)
    # 実行
    response = client.get("/boom")
    # 検証
    body = response.json()
    assert response.status_code == 503
    assert body["projectIndex"]["kind"] == "timeout"
    assert body["detail"] == (
        f"project-index（http://127.0.0.1:8786）から応答がありませんでした。{reason}"
    )


def test_register_error_handlers_when_source_loading(caplog: pytest.LogCaptureFixture) -> None:
    """配信元を読み込み中の problem+json（正常系）。"""
    # 準備
    app = FastAPI()
    register_error_handlers(app)
    reason = "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）"

    @app.get("/boom")
    def boom() -> None:
        raise ProjectIndexUnreachableError(
            address="http://127.0.0.1:8786", reason=reason, kind="loading"
        )

    client = TestClient(app)
    # 実行
    with caplog.at_level(logging.ERROR):
        response = client.get("/boom")
    # 検証
    body = cast("PlainDict", response.json())
    assert response.status_code == 503
    assert body["projectIndex"] == {
        "address": "http://127.0.0.1:8786",
        "reason": reason,
        "kind": "loading",
    }
    assert body["detail"] == (
        "project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。"
    )
    assert body["nextSteps"] == []
    assert "outcomeUnknown" not in body
    assert reason in caplog.text


@pytest.mark.parametrize(
    ("error", "status"),
    [
        pytest.param(
            ProjectIndexUnreachableError(
                address="http://127.0.0.1:8786",
                reason="通信に失敗しました（ReadError）",
                outcome_unknown=True,
            ),
            503,
            id="unreachable",
        ),
        pytest.param(
            ProjectIndexResponseError(
                message="project-index が 500 を返却しました: ...",
                address="http://127.0.0.1:8786",
                status_code=500,
                summary="...",
                reason="...",
                outcome_unknown=True,
            ),
            502,
            id="failed",
        ),
    ],
)
def test_register_error_handlers_when_outcome_unknown(error: DevDocsError, status: int) -> None:
    """書き込みの結果が分からない失敗（正常系）。"""
    # 準備
    app = FastAPI()
    register_error_handlers(app)

    @app.get("/boom")
    def boom() -> None:
        raise error

    client = TestClient(app)
    # 実行
    response = client.get("/boom")
    # 検証
    assert response.status_code == status
    body = cast("PlainDict", response.json())
    assert body["outcomeUnknown"] is True
