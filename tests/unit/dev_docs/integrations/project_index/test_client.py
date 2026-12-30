from __future__ import annotations

import asyncio
import json
import logging
import socket
import threading
import time
from collections.abc import AsyncIterator, Awaitable, Callable, Coroutine, Iterator
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import cast, override

import httpx
import pytest

from dev_docs.integrations.project_index import models
from dev_docs.integrations.project_index.client import (
    PROBLEM_ADAPTER,
    ProjectIndexClient,
    build_source_view,
    problem_errors,
)
from dev_docs.integrations.project_index.types import RefList, SourceConfig
from dev_docs.shared.errors import (
    DevDocsError,
    DocumentNotFoundError,
    FileTooLargeError,
    InvalidArgumentError,
    ProjectIndexRejectedError,
    ProjectIndexResponseError,
    ProjectIndexUnreachableError,
    RefNotFoundError,
    SettingsVersionConflictError,
    SourceNotServedError,
    UnknownSourceError,
)
from dev_docs.shared.plain_value import PlainDict, PlainValue

from ...conftest import FakeIndex, config_json, doc_json, problem_json, value_json


def _client(
    handler: Callable[[httpx.Request], httpx.Response]
    | Callable[[httpx.Request], Coroutine[None, None, httpx.Response]],
    *,
    timeout: float = 60,
    write_timeout: float = 60,
    close_timeout: float = 10,
) -> ProjectIndexClient:
    """受け手の関数を `httpx.MockTransport` で呼ぶ project-indexの呼び出しを作る。"""
    return ProjectIndexClient(
        "http://127.0.0.1:8786/",
        timeout=timeout,
        write_timeout=write_timeout,
        close_timeout=close_timeout,
        transport=httpx.MockTransport(handler),
    )


def _raising(error: Exception) -> Callable[[httpx.Request], httpx.Response]:
    """要求を受けると、用意した例外を送出する受け手の関数を作る。"""

    def fail(request: httpx.Request) -> httpx.Response:
        raise error

    return fail


def _connect_error(message: str, *, cause: BaseException) -> httpx.ConnectError:
    """原因を持つ `httpx.ConnectError` を作る。"""
    error = httpx.ConnectError(message)
    error.__cause__ = cause
    return error


def _context_only_refused() -> OSError:
    """`__cause__` が無く、`__context__` の `OSError` から接続の拒否に到達する例外を作る。"""
    connect = OSError("All connection attempts failed")
    connect.__cause__ = ConnectionRefusedError(111, "Connection refused")
    outer = OSError("All connection attempts failed")
    outer.__context__ = connect
    # `raise ... from None` で送出し直した例外と同じ状態にする
    outer.__suppress_context__ = True
    return outer


def _while_refused[E: BaseException](error: E) -> E:
    """`ConnectionRefusedError` の処理中に送出された例外と同じ `__context__` を持たせる。"""
    error.__context__ = ConnectionRefusedError(111, "Connection refused")
    return error


def _closed_while_refused() -> httpx.RemoteProtocolError:
    """`raise ... from None` の例外が、処理中の `ConnectionRefusedError` を `__context__` に持つ切断を作る。"""
    message = "Server disconnected without sending a response."
    inner = _while_refused(OSError(message))
    inner.__suppress_context__ = True
    error = httpx.RemoteProtocolError(message)
    error.__cause__ = inner
    return error


@pytest.mark.parametrize(
    "error",
    [
        pytest.param(
            _connect_error("refused", cause=ConnectionRefusedError(111, "Connection refused")),
            id="cause",
        ),
        pytest.param(
            _connect_error(
                "All connection attempts failed",
                cause=ExceptionGroup(
                    "multiple connection attempts failed",
                    [
                        ConnectionRefusedError(111, "Connection refused"),
                        ConnectionRefusedError(111, "Connection refused"),
                    ],
                ),
            ),
            id="exception_group",
        ),
        pytest.param(
            _connect_error("All connection attempts failed", cause=_context_only_refused()),
            id="context",
        ),
    ],
)
def test_request_when_refused(error: Exception) -> None:
    """接続を断られる（異常系）。"""
    # 準備
    client = _client(_raising(error))
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(client.request("GET", "/sources"))
    # 検証
    assert caught.value.address == "http://127.0.0.1:8786"
    assert caught.value.reason == "接続を拒否されました（Connection refused）"


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        pytest.param(httpx.ReadError(""), "通信に失敗しました（ReadError）", id="empty_message"),
        pytest.param(
            httpx.RemoteProtocolError("Server disconnected without sending a response."),
            "通信に失敗しました（RemoteProtocolError: Server disconnected without sending a response.）",
            id="disconnected",
        ),
        pytest.param(
            _connect_error(
                "[Errno -2] Name or service not known",
                cause=socket.gaierror(-2, "Name or service not known"),
            ),
            "通信に失敗しました（ConnectError: [Errno -2] Name or service not known）",
            id="name_resolution",
        ),
        pytest.param(
            _while_refused(httpx.ReadError("")),
            "通信に失敗しました（ReadError）",
            id="empty_message_while_refused",
        ),
        pytest.param(
            _closed_while_refused(),
            "通信に失敗しました（RemoteProtocolError: Server disconnected without sending a response.）",
            id="disconnected_while_refused",
        ),
        pytest.param(
            _connect_error(
                "[Errno -2] Name or service not known",
                cause=_while_refused(socket.gaierror(-2, "Name or service not known")),
            ),
            "通信に失敗しました（ConnectError: [Errno -2] Name or service not known）",
            id="name_resolution_while_refused",
        ),
    ],
)
def test_request_when_transport_failed(error: Exception, reason: str) -> None:
    """接続の拒否と時間切れ以外の通信の失敗（異常系）。"""
    # 準備
    client = _client(_raising(error))
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(client.request("GET", "/sources"))
    # 検証
    assert caught.value.kind == "unreachable"
    assert caught.value.reason == reason


def test_request_when_timeout() -> None:
    """制限時間を超える（異常系）。"""

    # 準備
    def slow(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timeout", request=request)

    client = _client(slow, timeout=60)
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(client.request("GET", "/sources"))
    # 検証
    assert caught.value.reason == (
        "待つ上限の 60 秒を超えました。"
        "上限は、端末の設定の timeouts.project_index.read_sec で変更できます。"
    )


def test_request_when_total_timeout() -> None:
    """要求全体の上限（異常系）。"""

    # 準備
    async def chunks() -> AsyncIterator[bytes]:
        for _ in range(3):
            await asyncio.sleep(0.15)
            yield b"x"

    def streaming(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=chunks())

    client = _client(streaming, timeout=0.2)
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(client.request("GET", "/sources"))
    # 検証
    assert caught.value.reason.startswith("待つ上限の 0.2 秒を超えました。")


LOADING_REASON = "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）"


def _loading(request: httpx.Request) -> httpx.Response:
    """配信元を読み込み中の 503 を返却する受け手の関数。"""
    return httpx.Response(503, json=problem_json(503, "SourceLoadingError", LOADING_REASON))


def test_request_when_source_loading() -> None:
    """配信元を読み込み中（異常系）。"""
    # 準備
    client = _client(_loading)
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(client.request("GET", "/sources/sample/docs"))
    # 検証
    assert caught.value.kind == "loading"
    assert caught.value.address == "http://127.0.0.1:8786"
    assert caught.value.reason == LOADING_REASON
    assert caught.value.outcome_unknown is False


@pytest.mark.parametrize(
    ("method", "error", "expected"),
    [
        pytest.param("PUT", httpx.ReadError(""), True, id="put_read_error"),
        pytest.param("PUT", httpx.WriteError(""), True, id="put_write_error"),
        pytest.param("PUT", httpx.ReadTimeout("timeout"), True, id="put_read_timeout"),
        pytest.param("PUT", httpx.ConnectError("refused"), False, id="put_connect_error"),
        pytest.param("GET", httpx.ReadError(""), False, id="get_read_error"),
        pytest.param("GET", httpx.WriteError(""), False, id="get_write_error"),
        pytest.param("GET", httpx.ReadTimeout("timeout"), False, id="get_read_timeout"),
        pytest.param("GET", httpx.ConnectError("refused"), False, id="get_connect_error"),
    ],
)
def test_request_when_outcome_unknown(method: str, error: Exception, *, expected: bool) -> None:
    """書き込みの結果が分からない失敗（異常系）。"""
    # 準備
    client = _client(_raising(error))
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(client.request(method, "/settings/sources"))
    # 検証
    assert caught.value.outcome_unknown is expected


def _source_id(error: Exception) -> object:
    """配信元が無い例外の配信元の ID。"""
    assert isinstance(error, UnknownSourceError)
    return error.source_id


def _violation_count(error: Exception) -> object:
    """配信していない例外の違反の数。"""
    assert isinstance(error, SourceNotServedError)
    return len(error.violations)


def _ref_argument(error: Exception) -> object:
    """リビジョンが無い例外の引数と値。"""
    assert isinstance(error, RefNotFoundError)
    return (error.argument, error.value)


def _missing(error: Exception) -> object:
    """文書が無い例外の見つからない値。"""
    assert isinstance(error, DocumentNotFoundError)
    return error.missing


@pytest.mark.parametrize(
    ("error", "keys", "expected", "field", "value"),
    [
        pytest.param(
            "UnknownSourceError", {"value": "x"}, UnknownSourceError, _source_id, "x", id="source"
        ),
        pytest.param(
            "SourceNotServedError",
            {
                "value": "x",
                "errors": [{"path": "documents[0].paths", "reason": "必須のキーが無い"}],
            },
            SourceNotServedError,
            _violation_count,
            1,
            id="not_served",
        ),
        pytest.param(
            "RefNotFoundError",
            {"value": "x"},
            RefNotFoundError,
            _ref_argument,
            ("ref", "x"),
            id="ref",
        ),
        pytest.param(
            "DocumentNotFoundError",
            {"value": "x"},
            DocumentNotFoundError,
            _missing,
            ["x"],
            id="doc",
        ),
    ],
)
def test_request_when_not_found(
    error: str,
    keys: PlainDict,
    expected: type[Exception],
    field: Callable[[Exception], object],
    value: object,
) -> None:
    """404 の例外ごとのモデルごとの例外（異常系）。"""
    # 準備
    body = problem_json(404, error, "", **keys)
    client = _client(lambda request: httpx.Response(404, json=body))
    # 実行
    with pytest.raises(expected) as caught:
        asyncio.run(client.request("GET", "/sources/x/docs"))
    # 検証
    assert field(caught.value) == value


@pytest.mark.parametrize(
    "body",
    [
        pytest.param(problem_json(404, "HttpError", "Not Found"), id="http_error"),
        pytest.param(problem_json(404, "Unknown", "見つかりません", value="x"), id="unknown_type"),
    ],
)
def test_request_when_not_found_other_problem(body: PlainDict) -> None:
    """404 で value を宣言しない例外ごとのモデルと知らない type（異常系）。"""
    # 準備
    client = _client(lambda request: httpx.Response(404, json=body))
    # 実行
    with pytest.raises(DocumentNotFoundError) as caught:
        asyncio.run(client.request("GET", "/sources/x/docs"))
    # 検証
    assert caught.value.missing == [""]


def test_request_when_unexpected_status() -> None:
    """想定しないステータス（異常系）。"""
    # 準備
    client = _client(lambda request: httpx.Response(500, text="e" * 300))
    # 実行
    with pytest.raises(ProjectIndexResponseError) as caught:
        asyncio.run(client.request("GET", "/sources"))
    # 検証
    assert caught.value.status_code == 500
    assert caught.value.summary == "e" * 200
    assert caught.value.reason == "e" * 200


def test_list_sources(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """状態の変換（正常系）。"""
    # 準備
    fake_index.sources = [
        {"id": "sample", "status": "serving"},
        {
            "id": "broken",
            "status": "not_served",
            "errors": [{"path": "documents[0].paths", "reason": "必須のキーが無い"}],
        },
    ]
    # 実行
    states = asyncio.run(make_client().list_sources())
    # 検証
    assert [state.id for state in states] == ["sample", "broken"]
    assert len(states[1].errors) == 1
    assert states[1].errors[0].rule == "必須のキーが無い"


def test_source_view(fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]) -> None:
    """画面の構成と文書の行（正常系）。"""
    # 準備
    nav = {"tabs": [{"title": "規約", "items": [{"auto": {"document": "rules"}}]}]}
    config = config_json(
        nav=nav,
        documents=[
            {"id": "rules", "paths": ["docs/*.yaml"], "schema": {"title": "rules"}},
            {
                "id": "notes",
                "paths": ["notes/files.yaml"],
                "schema": {"title": "notes"},
                "records": "files",
                "metadata": {"category": "category"},
            },
        ],
        github={"repository": "owner/sample", "issueLabels": ["docs"]},
    )
    config["diff"] = {"ignore_keys": ["updated", "rev"]}
    fake_index.configs["sample"] = config
    fake_index.refs_results = {"git": True, "defaultRef": "main"}
    # 実行
    view = asyncio.run(make_client().source_view("sample"))
    # 検証
    params = {request.url.path: request.url.params for request in fake_index.requests}
    assert params["/sources/sample/config"]["schemas"] == "true"
    assert params["/sources/sample/refs"]["commits"] == "0"
    assert view.nav == nav
    assert [row.schema for row in view.documents] == [{"title": "rules"}, {"title": "notes"}]
    assert view.documents[1].records == "files"
    assert [row.metadata for row in view.documents] == [{}, {"category": "category"}]
    assert view.diff_ignore_keys == ["updated", "rev"]
    assert view.github_issue_labels == ["docs"]
    assert (view.git, view.default_ref) == (True, "main")


def test_source_view_when_not_git(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """Git 管理外の配信元（正常系）。"""
    # 準備
    fake_index.configs["notes"] = config_json("notes", git=False)
    fake_index.refs_results = {"git": False, "defaultRef": ""}
    # 実行
    view = asyncio.run(make_client().source_view("notes"))
    # 検証
    assert (view.git, view.default_ref) == (False, None)


def test_source_view_when_source_unknown(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """タスクのグループの例外をそのまま送出する（異常系）。"""
    # 実行・検証
    with pytest.raises(UnknownSourceError):
        asyncio.run(make_client().source_view("unknown"))


def test_source_config(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """応答の本文と内容のハッシュ（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    client = make_client()
    first = asyncio.run(client.source_config("sample"))
    second = asyncio.run(client.source_config("sample"))
    fake_index.configs["sample"]["nav"] = {"tabs": [{"title": "新しいタブ", "items": []}]}
    # 実行
    changed = asyncio.run(client.source_config("sample"))
    # 検証
    params = [request.url.params for request in fake_index.requests]
    assert [item["schemas"] for item in params] == ["true", "true", "true"]
    assert first.config_hash == second.config_hash
    assert changed.config_hash != first.config_hash
    assert changed.value.nav == models.SourceNav.model_validate(
        {"tabs": [{"title": "新しいタブ", "items": []}]}
    )


def test_build_source_view_when_not_git() -> None:
    """Git 管理外の配信元と内容のハッシュ（正常系）。"""
    # 準備
    value = models.SourceConfigResponse.model_validate(
        {
            "nav": None,
            "documents": [],
            "decisions": {"folders": []},
            "github": None,
            "diff": {"ignore_keys": ["updated"]},
            "directCommit": {},
        }
    )
    config = SourceConfig(value=value, config_hash="abc")
    refs = RefList(git=False, default_ref="main")
    # 実行
    view = build_source_view("notes", config, refs)
    # 検証
    assert (view.git, view.default_ref, view.config_hash) == (False, None, "abc")


@pytest.mark.parametrize(
    ("body", "expected"),
    [
        (
            problem_json(
                422, "ValidationFailedError", errors=[{"path": "writes[0]", "reason": "違反"}]
            ),
            [("writes[0]", "違反")],
        ),
        (problem_json(422, "ValidationFailedError", errors=None), []),
        (problem_json(404, "HttpError", "Not Found"), []),
        (None, []),
    ],
    ids=["declared", "null", "not_declared", "no_body"],
)
def test_problem_errors(body: PlainDict | None, expected: list[tuple[str, str]]) -> None:
    """errors を宣言するモデル・宣言しないモデル・本文なし（正常系）。"""
    # 準備
    problem = PROBLEM_ADAPTER.validate_python(body) if body is not None else None
    # 実行
    errors = problem_errors(problem)
    # 検証
    assert [(item.path, item.reason) for item in errors] == expected


def test_list_documents(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """ref と値を求める（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    fake_index.docs["sample"] = {
        "8b1d4e0": [doc_json("a", "docs/a.yaml"), doc_json("b", "docs/b.yaml")]
    }
    # 実行
    listed = asyncio.run(make_client().list_documents("sample", ref="8b1d4e0"))
    # 検証
    params = fake_index.requests[-1].url.params
    assert params["ref"] == "8b1d4e0"
    assert params["values"] == "true"
    assert params["common_keys"] == "true"
    assert listed.ref == "8b1d4e0"
    assert [document.id for document in listed.documents] == ["a", "b"]
    assert listed.documents[0].data == {"id": "a", "name": "A"}


def test_fetch_document_list(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """応答を検証して返却する（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    fake_index.docs["sample"] = {
        "main": [doc_json("a", "docs/a.yaml"), doc_json("b", "docs/b.yaml")]
    }
    # 実行
    value = asyncio.run(make_client().fetch_document_list("sample", ref="main"))
    # 検証
    params = fake_index.requests[-1].url.params
    assert params["ref"] == "main"
    assert params["values"] == "true"
    assert params["common_keys"] == "true"
    assert isinstance(value, models.DocumentListResponse)
    assert value.ref == "main"
    assert [item.id for item in value.documents] == ["a", "b"]


def test_fetch_document_list_when_contract_violated(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """契約と違う応答（異常系）。"""
    # 準備
    fake_index.responses[("GET", "/sources/sample/docs")] = (
        200,
        {
            "ref": "main",
            "documents": [{"id": "a", "path": "docs/a.yaml", "kind": "rules", "name": "A"}],
        },
    )
    # 実行
    with pytest.raises(ProjectIndexResponseError) as caught:
        asyncio.run(make_client().fetch_document_list("sample", ref="main"))
    # 検証
    assert caught.value.status_code == 200
    assert "documents.0.version" in caught.value.reason


def test_list_documents_when_records(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """行の文書の添字（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    fake_index.docs["sample"] = {
        None: [
            doc_json("n-0", "notes/files.yaml", kind="files"),
            doc_json("a", "docs/a.yaml", kind="design"),
            doc_json("n-1", "notes/files.yaml", kind="files"),
        ]
    }
    # 実行
    listed = asyncio.run(make_client().list_documents("sample", record_kinds=["files"]))
    # 検証
    assert [(d.id, d.record_index) for d in listed.documents] == [
        ("n-0", 0),
        ("a", None),
        ("n-1", 1),
    ]


def test_document_when_failure(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """変換の失敗（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    fake_index.docs["sample"] = {None: [doc_json("a", "docs/a.yaml")]}
    fake_index.details[("sample", "docs/a.yaml")] = {
        "failure": {
            "reason": "exit",
            "kind": "rules",
            "script": "python conv.py",
            "detail": "終了コード 1",
        }
    }
    # 実行
    detail = asyncio.run(make_client().document("sample", "docs/a.yaml"))
    # 検証
    assert detail.markdown is None
    assert detail.failure is not None
    assert detail.failure.reason == "exit"
    assert detail.failure.script == "python conv.py"


def test_document_when_record(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """管理用の YAML の行の要素を選ぶ（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    fake_index.docs["sample"] = {
        None: [
            doc_json("n-0", "notes/files.yaml"),
            doc_json(
                "n-1",
                "notes/files.yaml",
                metadata={"id": "n-1", "name": "N1", "aliases": ["作業場所"]},
                body_path="notes/n-1.md",
                body="# N1\n",
                updated="2026-11-12T10:00:00+09:00",
            ),
        ]
    }
    # 実行
    detail = asyncio.run(make_client().document("sample", "notes/files.yaml", document_id="n-1"))
    # 検証
    assert fake_index.requests[-1].url.params["id"] == "n-1"
    assert detail.document is not None
    assert detail.document.id == "n-1"
    assert (detail.document.body, detail.document.body_path) == ("# N1\n", "notes/n-1.md")
    assert detail.document.updated == datetime.fromisoformat("2026-11-12T10:00:00+09:00")
    assert detail.document.updated is not None
    assert detail.document.updated.tzinfo is not None
    assert detail.document.metadata["aliases"] == ["作業場所"]


def test_document_when_content(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """ファイルの本文（正常系）。"""
    # 準備
    content = "# 確認した日\nid: a\nlast_reviewed: 2026-11-03\n"
    fake_index.configs["sample"] = config_json()
    fake_index.docs["sample"] = {None: [doc_json("a", "docs/a.yaml")]}
    fake_index.details[("sample", "docs/a.yaml")] = {"content": content}
    # 実行
    detail = asyncio.run(make_client().document("sample", "docs/a.yaml"))
    # 検証
    assert detail.content == content


def test_document_when_yaml_unreadable(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """YAML を読み込めない（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    fake_index.unreadable["sample"] = [
        {
            "reason": "invalid_yaml",
            "kind": "rules",
            "detail": "閉じていない",
            "file": "docs/a.yaml",
            "line": 2,
            "column": 5,
        }
    ]
    # 実行
    detail = asyncio.run(make_client().document("sample", "docs/a.yaml"))
    # 検証
    assert detail.document is None
    assert detail.failure is not None
    assert (detail.failure.reason, detail.failure.file) == ("invalid_yaml", "docs/a.yaml")
    assert (detail.failure.line, detail.failure.column) == (2, 5)


def test_decisions(fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]) -> None:
    """リンクにできる ID（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    fake_index.decisions["sample"] = {"D-1": 1, "D-2": 2}
    # 実行
    index = asyncio.run(make_client().decisions("sample"))
    # 検証
    assert index.linkable == {"D-1"}


def test_decision_when_ambiguous(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """2 つのフォルダにある（異常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    # 実行・検証
    with pytest.raises(DocumentNotFoundError):
        asyncio.run(make_client().decision("sample", "D-2"))


def test_search(fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]) -> None:
    """クエリを指定する（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    fake_index.search_results = {
        "totalCount": 3,
        "items": [
            {
                "path": "docs/a",
                "id": "a",
                "filePath": "docs/a.yaml",
                "name": "A",
                "snippets": ["…ページング…"],
                "matchCount": 1,
            }
        ],
    }
    # 実行
    hits = asyncio.run(make_client().search("sample", "ページング", limit=5))
    # 検証
    params = fake_index.requests[-1].url.params
    assert params["q"] == "ページング"
    assert params["limit"] == "5"
    assert hits.total_count == 3
    assert (hits.items[0].id, hits.items[0].path) == ("a", "docs/a.yaml")


def test_refs_when_not_git(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """Git 管理外（正常系）。"""
    # 準備
    fake_index.configs["notes"] = config_json("notes", git=False)
    fake_index.refs_results = {"git": False, "defaultRef": ""}
    # 実行
    refs = asyncio.run(make_client().refs("notes", commits=20))
    # 検証
    assert refs.git is False
    assert refs.branches == []
    assert refs.commits == []


def _settings_row(row_id: str, status: str, **extra: PlainValue) -> PlainDict:
    """project-index の端末の設定の取得の `sources[]` の 1 件を作る。"""
    return {
        "id": row_id,
        "config": [f"/{row_id}/project-index.yaml"],
        "enabled": True,
        "scope": {"read": [], "write": None},
        "outsideRead": True,
        "status": status,
        "errors": [],
        "configVersion": None,
        **extra,
    }


def test_settings_sources(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """行と状態（正常系）。"""
    # 準備
    fake_index.settings = {
        "settingsPath": "/pi/settings.yaml",
        "sources": [
            _settings_row("a", "serving", outsideRead=False),
            _settings_row("b", "pending_reload"),
        ],
        "version": "v1",
    }
    # 実行
    view = asyncio.run(make_client().settings_sources())
    # 検証
    assert len(view.rows) == 2
    assert isinstance(view.rows[0], models.SettingsSourceRow)
    assert view.rows[0].outside_read is False
    assert [state.status for state in view.states] == ["serving", "pending_reload"]
    assert view.settings_path == "/pi/settings.yaml"
    assert view.version == "v1"


def test_put_settings_sources(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """保存して行を再取得する（正常系）。"""
    # 準備
    rows: list[PlainDict] = [
        {"id": "a", "config": ["/a/project-index.yaml"]},
        {"id": "b", "config": ["/b/project-index.yaml"]},
    ]
    # 実行
    view = asyncio.run(make_client().put_settings_sources(rows))
    # 検証
    methods = [request.method for request in fake_index.requests]
    assert methods == ["PUT", "GET"]
    assert json.loads(fake_index.requests[0].content) == {"sources": rows}
    assert [row.id for row in view.rows] == ["a", "b"]


def test_put_settings_sources_when_rejected(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """スキーマに通らない（異常系）。"""
    # 準備
    fake_index.responses[("PUT", "/settings/sources")] = (
        422,
        problem_json(
            422,
            "ValidationFailedError",
            errors=[{"path": "sources[0].config", "reason": "必須"}],
        ),
    )
    # 実行
    with pytest.raises(ProjectIndexRejectedError) as caught:
        asyncio.run(make_client().put_settings_sources([{"id": "a"}]))
    # 検証
    assert [item.path for item in caught.value.violations] == ["sources[0].config"]
    assert [request.method for request in fake_index.requests] == ["PUT"]


def test_put_settings_sources_when_expected_version(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """内容のバージョンを添えて保存する（正常系）。"""
    # 準備
    fake_index.settings = {"settingsPath": "/pi/settings.yaml", "sources": [], "version": "v2"}
    rows: list[PlainDict] = [{"id": "a", "config": ["/a/project-index.yaml"]}]
    # 実行
    view = asyncio.run(make_client().put_settings_sources(rows, expected_version="v1"))
    # 検証
    assert json.loads(fake_index.requests[0].content) == {"sources": rows, "expectedVersion": "v1"}
    assert view.version == "v2"


def test_put_settings_sources_when_conflict(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """内容のバージョンが古い（異常系）。"""
    # 準備
    fake_index.responses[("PUT", "/settings/sources")] = (
        409,
        problem_json(409, "SettingsVersionMismatchError", current="v2"),
    )
    # 実行
    with pytest.raises(SettingsVersionConflictError) as caught:
        asyncio.run(make_client().put_settings_sources([{"id": "a"}], expected_version="v1"))
    # 検証
    assert caught.value.current == "v2"
    assert [request.method for request in fake_index.requests] == ["PUT"]


@pytest.mark.parametrize(
    ("status", "body", "expected"),
    [
        pytest.param(
            503,
            problem_json(503, "SourceLoadingError", LOADING_REASON),
            ProjectIndexUnreachableError,
            id="source_loading",
        ),
        pytest.param(
            500,
            problem_json(500, "GitCommandError", "失敗しました"),
            ProjectIndexResponseError,
            id="failed",
        ),
    ],
)
def test_put_settings_sources_when_refetch_failed(
    fake_index: FakeIndex,
    make_client: Callable[..., ProjectIndexClient],
    status: int,
    body: PlainDict,
    expected: type[DevDocsError],
) -> None:
    """保存に成功した後の再取得の失敗（異常系）。"""
    # 準備
    fake_index.responses[("GET", "/settings/sources")] = (status, body)
    rows: list[PlainDict] = [{"id": "a", "config": ["/a/project-index.yaml"]}]
    # 実行
    with pytest.raises(expected) as caught:
        asyncio.run(make_client().put_settings_sources(rows))
    # 検証
    assert caught.value.outcome_unknown is True
    assert [request.method for request in fake_index.requests] == ["PUT", "GET"]


def test_put_settings_sources_when_source_loading(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """保存の要求への読み込み中の応答（異常系）。"""
    # 準備
    fake_index.responses[("PUT", "/settings/sources")] = (
        503,
        problem_json(503, "SourceLoadingError", LOADING_REASON),
    )
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(make_client().put_settings_sources([{"id": "a"}]))
    # 検証
    assert caught.value.kind == "loading"
    assert caught.value.outcome_unknown is False
    assert [request.method for request in fake_index.requests] == ["PUT"]


def test_save_settings_sources(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """照合つきで保存する（正常系）。"""
    # 準備
    rows: list[PlainDict] = [
        {"id": "a", "config": ["/a/project-index.yaml"]},
        {"id": "b", "config": ["/b/project-index.yaml"]},
    ]
    # 実行
    asyncio.run(make_client().save_settings_sources(rows, expected_version="v1"))
    # 検証
    assert [request.method for request in fake_index.requests] == ["PUT"]
    assert json.loads(fake_index.requests[0].content) == {
        "sources": rows,
        "expectedVersion": "v1",
    }


def test_save_settings_sources_when_conflict(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """内容のバージョンが古い（異常系）。"""
    # 準備
    fake_index.responses[("PUT", "/settings/sources")] = (
        409,
        problem_json(409, "SettingsVersionMismatchError", current="v2"),
    )
    # 実行
    with pytest.raises(ProjectIndexResponseError) as caught:
        asyncio.run(make_client().save_settings_sources([{"id": "a"}], expected_version="v1"))
    # 検証
    assert caught.value.status_code == 409


def test_save_settings_sources_when_invalid(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """本文の検証に通らない（異常系）。"""
    # 準備
    fake_index.responses[("PUT", "/settings/sources")] = (
        400,
        problem_json(
            400,
            "InvalidArgumentError",
            "引数が正しくありません: 1 件",
            errors=[{"path": "sources[1].enabled", "reason": "bool ではない"}],
        ),
    )
    # 実行
    with pytest.raises(InvalidArgumentError) as caught:
        asyncio.run(make_client().save_settings_sources([{"id": "a"}], expected_version="v1"))
    # 検証
    assert caught.value.violations[0].path == "sources[1].enabled"


def test_list_sources_when_loading(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """読み込み中の配信元（正常系）。"""
    # 準備
    fake_index.sources = [
        {"id": "sample", "status": "serving"},
        {"id": "slow", "status": "loading"},
    ]
    # 実行
    states = asyncio.run(make_client().list_sources())
    # 検証
    assert fake_index.requests[-1].url.params.get("include_loading") == "true"
    assert [(state.id, state.status) for state in states] == [
        ("sample", "serving"),
        ("slow", "loading"),
    ]


def test_commit_documents() -> None:
    """状態コードと検証した本文を返却する（正常系）。"""
    # 準備
    requests: list[httpx.Request] = []
    replies = iter(
        [
            httpx.Response(
                200, json={"applied": True, "results": [], "unlinked": [], "commit": None}
            ),
            httpx.Response(
                422,
                json=problem_json(
                    422,
                    "ValidationFailedError",
                    "検査に合格しませんでした",
                    errors=[{"path": "writes[0].name", "reason": "必須のキーが無い"}],
                ),
                headers={"Content-Type": "application/problem+json"},
            ),
        ]
    )

    def record(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return next(replies)

    client = _client(record)
    body = models.CommitDocumentsBody(writes=[], deletes=[], message="m", dry_run=False)
    # 実行
    first = asyncio.run(client.commit_documents("sample", body))
    second = asyncio.run(client.commit_documents("sample", body))
    # 検証
    assert first == (
        200,
        models.CommitDocumentsResponse(applied=True, results=[], unlinked=[], commit=None),
    )
    assert second[0] == 422
    assert isinstance(second[1], models.ValidationFailedErrorProblem)
    assert second[1].errors == [
        models.ProblemFieldError(path="writes[0].name", reason="必須のキーが無い")
    ]
    assert requests[0].method == "POST"
    assert requests[0].url.path == "/sources/sample/commits"
    # 別名のキーで、設定していない onReferenced・branch・sourceConfig を持たない
    assert json.loads(requests[0].content) == {
        "writes": [],
        "deletes": [],
        "message": "m",
        "dryRun": False,
    }
    assert "origin" not in requests[0].headers


def test_commit_documents_when_timed_out() -> None:
    """待ちの上限（異常系）。"""
    # 準備
    from dev_docs.shared.errors import ProjectIndexTimeoutError

    def slow(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timeout", request=request)

    client = _client(slow, write_timeout=0.1)
    # 実行
    with pytest.raises(ProjectIndexTimeoutError) as caught:
        asyncio.run(client.commit_documents("sample", models.CommitDocumentsBody(message="m")))
    # 検証
    assert caught.value.limit_sec == 0.1


@pytest.mark.parametrize(
    ("error", "reason", "dry_run", "outcome_unknown"),
    [
        pytest.param(
            _connect_error("refused", cause=ConnectionRefusedError(111, "Connection refused")),
            "接続を拒否されました（Connection refused）",
            False,
            False,
            id="refused",
        ),
        pytest.param(
            httpx.ReadError(""),
            "通信に失敗しました（ReadError）",
            False,
            True,
            id="empty_message",
        ),
        pytest.param(
            httpx.ReadError(""),
            "通信に失敗しました（ReadError）",
            True,
            False,
            id="empty_message_dry_run",
        ),
    ],
)
def test_commit_documents_when_transport_failed(
    error: Exception, reason: str, *, dry_run: bool, outcome_unknown: bool
) -> None:
    """通信の失敗（異常系）。"""
    # 準備
    client = _client(_raising(error))
    body = models.CommitDocumentsBody(message="m", dry_run=dry_run)
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(client.commit_documents("sample", body))
    # 検証
    assert caught.value.address == "http://127.0.0.1:8786"
    assert caught.value.reason == reason
    assert caught.value.outcome_unknown is outcome_unknown


def test_commit_documents_when_source_loading() -> None:
    """配信元を読み込み中（異常系）。"""
    # 準備
    client = _client(_loading)
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(client.commit_documents("sample", models.CommitDocumentsBody(message="m")))
    # 検証
    assert caught.value.kind == "loading"
    assert caught.value.reason == LOADING_REASON
    assert caught.value.outcome_unknown is False


def test_commit_documents_when_conflict() -> None:
    """衝突の応答を検証して返却する（正常系）。"""
    # 準備
    requests: list[httpx.Request] = []
    conflict = {
        "branch": "project-index/conflict/20261123-103000-0a1b2c3",
        "commit": "1b2c3d4",
        "baseCommit": "0a1b2c3" * 5 + "0a1b2",
        "errors": [{"path": "writes[0]", "reason": "tags が変わっています"}],
        "script": None,
    }
    reply: PlainDict = {
        "applied": False,
        "results": [],
        "unlinked": [],
        "commit": None,
        "conflict": conflict,
    }

    def record(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json=reply)

    client = _client(record)
    body = models.CommitDocumentsBody(message="m", dry_run=False, base_commit="0a1b2c3")
    # 実行
    result = asyncio.run(client.commit_documents("sample", body))
    # 検証
    assert json.loads(requests[0].content)["baseCommit"] == "0a1b2c3"
    assert result[0] == 200
    assert isinstance(result[1], models.CommitDocumentsResponse)
    assert isinstance(result[1].conflict, models.ConflictSummary)
    assert result[1].conflict.branch == "project-index/conflict/20261123-103000-0a1b2c3"


def test_commit_documents_when_response_invalid() -> None:
    """契約と違う 200 の応答（異常系）。"""
    # 準備
    reply: PlainDict = {
        "applied": True,
        "results": {"kind": "write"},
        "unlinked": [],
        "commit": None,
    }
    client = _client(lambda request: httpx.Response(200, json=reply))
    # 実行
    with pytest.raises(ProjectIndexResponseError) as caught:
        asyncio.run(client.commit_documents("sample", models.CommitDocumentsBody(message="m")))
    # 検証
    assert caught.value.status_code == 200


def test_commit_documents_when_problem_unparsable() -> None:
    """problem+json でない失敗の本文（異常系）。"""
    # 準備
    html = "<html><body>502 Bad Gateway</body></html>"
    client = _client(lambda request: httpx.Response(502, text=html))
    # 実行
    result = asyncio.run(client.commit_documents("sample", models.CommitDocumentsBody(message="m")))
    # 検証
    assert result == (502, None)


def test_commit_documents_when_problem_invalid() -> None:
    """契約と違う失敗の本文（異常系）。"""
    # 準備
    reply: PlainDict = {
        "title": "ValidationFailedError",
        "status": 422,
        "detail": "検査に合格しませんでした",
        "nextSteps": None,
        "errors": [{"path": "writes[0].name", "reason": "必須のキーが無い"}],
    }
    client = _client(lambda request: httpx.Response(422, json=reply))
    # 実行
    with pytest.raises(ProjectIndexResponseError) as caught:
        asyncio.run(client.commit_documents("sample", models.CommitDocumentsBody(message="m")))
    # 検証
    assert caught.value.status_code == 422


def test_commit_documents_when_problem_unknown_type() -> None:
    """知らない type の失敗の本文（異常系）。"""
    # 準備
    reply = problem_json(409, "Unknown", "知らない失敗です")
    client = _client(lambda request: httpx.Response(409, json=reply))
    # 実行
    with pytest.raises(ProjectIndexResponseError) as caught:
        asyncio.run(client.commit_documents("sample", models.CommitDocumentsBody(message="m")))
    # 検証
    assert caught.value.status_code == 409


def test_item_versions(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """項目ごとのバージョンを返却する（正常系）。"""
    # 準備
    fake_index.responses[("GET", "/sources/sample/docs/notes/n1.yaml")] = (
        200,
        value_json("notes/n1.yaml", item_versions={"tags": "a1", "description": "b2"}),
    )
    # 実行
    versions = asyncio.run(
        make_client().item_versions("sample", "notes/n1.yaml", ref="0a1b2c3", document_id="n1")
    )
    # 検証
    params = fake_index.requests[-1].url.params
    assert (params.get("ref"), params.get("id")) == ("0a1b2c3", "n1")
    assert versions == {"tags": "a1", "description": "b2"}


def test_item_versions_when_missing(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """`itemVersions` が無い応答（正常系）。"""
    # 準備
    fake_index.responses[("GET", "/sources/sample/docs/notes/n1.yaml")] = (
        200,
        value_json("notes/n1.yaml", item_versions=None),
    )
    # 実行
    versions = asyncio.run(
        make_client().item_versions("sample", "notes/n1.yaml", ref="0a1b2c3", document_id="n1")
    )
    # 検証
    assert versions == {}


def test_search_when_excluded(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """検索から除外される文書（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    item: PlainDict = {
        "path": "docs/a",
        "id": "a",
        "filePath": "docs/a.yaml",
        "name": "A",
        "snippets": [],
        "matchCount": 0,
    }
    client = make_client()
    # 実行
    fake_index.search_results = {"totalCount": 1, "items": [item], "excludedCount": 1}
    default_hits = asyncio.run(client.search("sample", "a", limit=5))
    default_params = fake_index.requests[-1].url.params
    fake_index.search_results = {"totalCount": 1, "items": [item | {"excluded": True}]}
    included_hits = asyncio.run(client.search("sample", "a", limit=5, include_excluded=True))
    included_params = fake_index.requests[-1].url.params
    # 検証
    assert "include_excluded" not in default_params
    assert default_hits.excluded_count == 1
    assert default_hits.items[0].excluded is False
    assert included_params["include_excluded"] == "true"
    assert included_hits.excluded_count == 0
    assert included_hits.items[0].excluded is True


def test_search_when_match_count(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """一致した行の数（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json()
    item: PlainDict = {
        "path": "docs/a",
        "id": "a",
        "filePath": "docs/a.yaml",
        "name": "A",
        "snippets": [],
    }
    fake_index.search_results = {
        "totalCount": 2,
        "items": [
            item | {"matchCount": 4},
            item | {"id": "b", "filePath": "docs/b.yaml", "matchCount": 0},
        ],
    }
    # 実行
    hits = asyncio.run(make_client().search("sample", "a", limit=5))
    # 検証
    assert [hit.match_count for hit in hits.items] == [4, 0]


def test_file(fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]) -> None:
    """ファイルの中身（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json("sample")
    fake_index.files[("sample", "docs/図/a.png", "c")] = (b"png", "image/png")
    # 実行
    content = asyncio.run(make_client().file("sample", "docs/図/a.png", ref="c"))
    # 検証
    request = fake_index.requests[-1]
    assert (
        request.url.raw_path.decode().split("?")[0] == "/sources/sample/files/docs/%E5%9B%B3/a.png"
    )
    assert request.url.params.get("ref") == "c"
    assert content.content == b"png"
    assert content.media_type == "image/png"


def test_file_when_too_large(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """大きさの上限を超える（異常系）。"""
    # 準備
    fake_index.responses[("GET", "/sources/sample/files/a.png")] = (
        422,
        problem_json(
            422,
            "FileTooLargeError",
            "大きすぎます: a.png",
            path="a.png",
            limitBytes=1024,
            sizeBytes=2048,
        ),
    )
    client = make_client()
    # 実行
    with pytest.raises(FileTooLargeError) as caught:
        asyncio.run(client.file("sample", "a.png"))
    # 検証
    assert (caught.value.limit_bytes, caught.value.size_bytes) == (1024, 2048)


@pytest.mark.parametrize(
    "body",
    [
        pytest.param(problem_json(404, "HttpError", "Not Found"), id="http_error"),
        pytest.param({"detail": "Not Found"}, id="plain_json"),
    ],
)
def test_file_when_route_missing(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient], body: PlainDict
) -> None:
    """経路を持たない project-index（異常系）。"""
    # 準備
    fake_index.responses[("GET", "/sources/sample/files/a.png")] = (404, body)
    client = make_client()
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(client.file("sample", "a.png"))
    # 検証
    assert caught.value.kind == "unsupported"


def test_file_when_not_found(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """無いファイル（異常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json("sample")
    client = make_client()
    # 実行
    with pytest.raises(DocumentNotFoundError) as caught:
        asyncio.run(client.file("sample", "docs/no-such.png"))
    # 検証
    assert caught.value.missing == ["docs/no-such.png"]


COMMIT_BODY = models.CommitDocumentsBody(message="m")
type Send = Callable[[ProjectIndexClient], Awaitable[object]]


async def _send_request(client: ProjectIndexClient) -> object:
    """問い合わせを 1 回送信する。"""
    return await client.request("GET", "/sources")


async def _send_commit(client: ProjectIndexClient) -> object:
    """直コミットを 1 回送信する。"""
    return await client.commit_documents("sample", COMMIT_BODY)


SEND = [pytest.param(_send_request, id="request"), pytest.param(_send_commit, id="commit")]


class _SlowIndex:
    """要求を受けてから `release` されるまで応答を待ち、応答まで進んだ回数を数える project-index の受け手。"""

    def __init__(self, error: Exception | None = None) -> None:
        self.started = asyncio.Event()
        self.release = asyncio.Event()
        self.finished = 0
        self.error = error

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        self.started.set()
        await self.release.wait()
        self.finished += 1
        if self.error is not None:
            raise self.error
        return httpx.Response(
            200, json={"applied": True, "results": [], "unlinked": [], "commit": None}
        )


@pytest.mark.parametrize("send", SEND)
def test_exchange_when_canceled(send: Send) -> None:
    """呼び出し元が取り消されても、通信は応答まで続く（正常系）。"""

    # 準備
    async def scenario() -> int:
        index = _SlowIndex()
        client = _client(index)
        caller = asyncio.ensure_future(send(client))
        await index.started.wait()
        caller.cancel()
        await asyncio.gather(caller, return_exceptions=True)
        index.release.set()
        await client.aclose()
        return index.finished

    # 実行
    result = asyncio.run(scenario())
    # 検証
    assert result == 1


@pytest.mark.parametrize("send", SEND)
def test_exchange_when_time_limit_exceeded(send: Send) -> None:
    """制限時間を超えた後も、通信は応答まで続く（異常系）。"""

    # 準備
    async def scenario() -> tuple[object, int]:
        index = _SlowIndex()
        client = _client(index, timeout=0.05, write_timeout=0.05)
        (error,) = await asyncio.gather(send(client), return_exceptions=True)
        index.release.set()
        await client.aclose()
        return error, index.finished

    # 実行
    error, finished = asyncio.run(scenario())
    # 検証
    assert isinstance(error, DevDocsError)
    assert "0.05 秒" in error.message
    assert finished == 1


def test_exchange_when_failed_after_canceled(caplog: pytest.LogCaptureFixture) -> None:
    """取り消された後の通信の失敗を、未取得の例外として記録しない（正常系）。"""

    # 準備
    async def scenario() -> int:
        index = _SlowIndex(httpx.ReadError("reset"))
        client = _client(index)
        caller = asyncio.ensure_future(client.request("GET", "/sources"))
        await index.started.wait()
        caller.cancel()
        await asyncio.gather(caller, return_exceptions=True)
        index.release.set()
        await client.aclose()
        return index.finished

    # 実行
    result = asyncio.run(scenario())
    # 検証
    assert result == 1
    assert caplog.records == []


@pytest.mark.parametrize(
    ("send", "limit"),
    [pytest.param(_send_request, 5, id="request"), pytest.param(_send_commit, 7, id="commit")],
)
def test_exchange_when_httpx_timeout(send: Send, limit: float) -> None:
    """接続の確立には、httpx の制限時間を設けない（正常系）。"""
    # 準備
    timeouts: list[object] = []

    def record(request: httpx.Request) -> httpx.Response:
        timeouts.append(cast("object", request.extensions["timeout"]))
        return httpx.Response(
            200, json={"applied": True, "results": [], "unlinked": [], "commit": None}
        )

    client = _client(record, timeout=5, write_timeout=7)

    async def scenario() -> None:
        await send(client)

    # 実行
    asyncio.run(scenario())
    # 検証
    assert timeouts == [{"connect": None, "read": limit, "write": limit, "pool": limit}]


def test_aclose_when_gather_failed(caplog: pytest.LogCaptureFixture) -> None:
    """`gather` の 1 件の失敗で残った通信の終了を待つ（正常系）。"""

    # 準備
    async def scenario() -> list[bool]:
        index = _SlowIndex()
        client = _client(index)
        requests = [asyncio.ensure_future(client.request("GET", "/sources")) for _ in range(2)]
        await index.started.wait()
        failed = asyncio.get_running_loop().create_future()
        failed.set_exception(RuntimeError("失敗"))
        with pytest.raises(RuntimeError, match="失敗"):
            await asyncio.gather(failed, *requests)
        asyncio.get_running_loop().call_later(0.05, index.release.set)
        await client.aclose()
        await asyncio.sleep(0)
        return [request.done() for request in requests]

    # 実行
    result = asyncio.run(scenario())
    # 検証
    assert result == [True, True]
    assert caplog.records == []


def test_aclose_when_limit_exceeded(caplog: pytest.LogCaptureFixture) -> None:
    """上限を超えた通信を取り消し、警告のログに記録する（異常系）。"""

    # 準備
    async def scenario() -> tuple[bool, int]:
        index = _SlowIndex()
        client = _client(index, close_timeout=0.05)
        request = asyncio.ensure_future(client.request("GET", "/sources"))
        await index.started.wait()
        async with asyncio.timeout(5):
            await client.aclose()
        await asyncio.gather(request, return_exceptions=True)
        return request.cancelled(), index.finished

    # 実行
    result = asyncio.run(scenario())
    # 検証
    assert result == (True, 0)
    assert [(record.levelno, record.getMessage()) for record in caplog.records] == [
        (
            logging.WARNING,
            "終了時に残る project-index への通信を 1 件取り消した"
            "（待つ上限の 0.05 秒を超えました。"
            "上限は、端末の設定の timeouts.project_index.close_sec で変更できます。）",
        )
    ]


class _CountingServer(ThreadingHTTPServer):
    """開いている接続の数を数える HTTP のサーバー。"""

    daemon_threads = True
    # 接続を受け付ける行列。溢れると、接続の確立が遅れて結果が変わる
    request_queue_size = 128

    def __init__(self) -> None:
        self.opened = 0
        self._lock = threading.Lock()
        super().__init__(("127.0.0.1", 0), _SlowHandler)

    def _count(self, change: int) -> None:
        with self._lock:
            self.opened += change

    @override
    def process_request(self, request: object, client_address: object) -> None:
        self._count(1)
        super().process_request(request, client_address)  # pyright: ignore[reportArgumentType]

    @override
    def shutdown_request(self, request: object) -> None:
        super().shutdown_request(request)  # pyright: ignore[reportArgumentType]
        self._count(-1)

    @override
    def handle_error(self, request: object, client_address: object) -> None:
        """クライアントが応答の途中で閉じた接続のエラーを出力しない。"""

    def remaining(self) -> int:
        """開いている接続が 0 件になるまで最大 5 秒待ち、残った数を返却する。"""
        # クライアントが開いた接続を、サーバーが全て受け付けるまでの時間
        time.sleep(0.1)
        deadline = time.monotonic() + 5
        while self.opened and time.monotonic() < deadline:
            time.sleep(0.01)
        return self.opened


class _SlowHandler(BaseHTTPRequestHandler):
    """20 ミリ秒待ってから、空のオブジェクトを返却する。"""

    protocol_version = "HTTP/1.1"

    def do_GET(self) -> None:
        time.sleep(0.02)
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"{}")

    @override
    def log_message(self, format: str, *args: object) -> None:
        """要求のログを出力しない。"""


@pytest.fixture
def counting_server() -> Iterator[_CountingServer]:
    """開いている接続の数を数える HTTP のサーバーを起動して返却し、テストの後に止める。"""
    with _CountingServer() as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        yield server
        server.shutdown()
        thread.join()


async def _fail_after(seconds: float) -> None:
    """待ってから失敗する。"""
    await asyncio.sleep(seconds)
    raise RuntimeError("失敗")


async def _in_gather(client: ProjectIndexClient, seconds: float) -> None:
    """2 件の通信と、`seconds` 秒後の失敗を `gather` で同時に実行する。"""
    await asyncio.gather(
        _fail_after(seconds), client.request("GET", "/a"), client.request("GET", "/b")
    )


async def _in_task_group(client: ProjectIndexClient, seconds: float) -> None:
    """2 件の通信と、`seconds` 秒後の失敗を `TaskGroup` で同時に実行する。"""
    async with asyncio.TaskGroup() as group:
        group.create_task(_fail_after(seconds))
        group.create_task(client.request("GET", "/a"))
        group.create_task(client.request("GET", "/b"))


async def _in_timeout(client: ProjectIndexClient, seconds: float) -> None:
    """2 件の通信を、`seconds` 秒の制限時間で同時に実行する。"""
    async with asyncio.timeout(seconds):
        await asyncio.gather(client.request("GET", "/a"), client.request("GET", "/b"))


def _remaining_after(
    server: _CountingServer,
    run: Callable[[ProjectIndexClient, float], Awaitable[None]],
    timeout: float,
) -> int:
    """接続の確立の前後に当たる時間ごとに 25 回打ち切り、`aclose` の後に開いたままの接続の数を返却する。"""

    async def scenario() -> int:
        client = ProjectIndexClient(
            f"http://127.0.0.1:{server.server_address[1]}",
            timeout=timeout,
            write_timeout=60,
            close_timeout=10,
        )
        for seconds in (0.0005, 0.001, 0.0015, 0.002, 0.003, 0.004, 0.006, 0.01):
            for _ in range(25):
                await asyncio.gather(run(client, seconds), return_exceptions=True)
        await client.aclose()
        # イベントループを終了すると、残った接続も閉じられるため、終了の前に数える
        return await asyncio.to_thread(server.remaining)

    return asyncio.run(scenario())


@pytest.mark.parametrize(
    ("run", "timeout"),
    [
        pytest.param(_in_gather, 60, id="gather"),
        pytest.param(_in_task_group, 60, id="task_group"),
        pytest.param(_in_timeout, 60, id="caller_timeout"),
        pytest.param(_in_gather, 0.002, id="request_timeout"),
    ],
)
def test_aclose_when_stopped_while_connecting(
    counting_server: _CountingServer,
    run: Callable[[ProjectIndexClient, float], Awaitable[None]],
    timeout: float,
) -> None:
    """接続の確立の途中で打ち切っても、接続を残さない（正常系）。"""
    # 実行
    result = _remaining_after(counting_server, run, timeout)
    # 検証
    assert result == 0
