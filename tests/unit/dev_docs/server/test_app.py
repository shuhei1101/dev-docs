from __future__ import annotations

import asyncio
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import PlainTextResponse
from starlette.routing import Route
from starlette.types import Message, Receive, Scope, Send

from dev_docs.server import app as app_module
from dev_docs.server.app import build_app, route_operation_id
from dev_docs.shared.plain_value import PlainDict

from ..conftest import FakeIndex

if TYPE_CHECKING:
    from dev_docs.main import Handlers


LOCAL_BASE_URL = "http://127.0.0.1:8781"
MCP_HEADERS = {
    "Accept": "application/json, text/event-stream",
    "Content-Type": "application/json",
}
INITIALIZE = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "unit-test", "version": "0"},
    },
}


def _endpoint() -> None:
    """ルートの例に使用する何もしない関数。"""


def _screen_dir(tmp_path: Path) -> Path:
    """index.html だけを配置した画面のビルドのフォルダを返却する。"""
    screen_dir = tmp_path / "screen"
    screen_dir.mkdir()
    (screen_dir / "index.html").write_text("<html>screen</html>", encoding="utf-8")
    return screen_dir


async def _noop_receive() -> Message:
    """何も届かない ASGI の receive。"""
    return {"type": "http.request"}


async def _noop_send(message: Message) -> None:
    """何も送信しない ASGI の send。"""


def _pass_through(scope: Scope) -> list[Scope]:
    """スラッシュを補うミドルウェアに scope を指定し、次のアプリが受け取った scope を返却する。"""
    received: list[Scope] = []

    async def next_app(scope: Scope, receive: Receive, send: Send) -> None:
        received.append(scope)

    middleware = app_module.SlashlessMcpPathMiddleware(next_app, paths=("/_admin/mcp",))
    asyncio.run(middleware(scope, _noop_receive, _noop_send))
    return received


def test_build_app(make_mcp_handlers: Callable[..., Handlers]) -> None:
    """管理の MCP と画面の API を持つ（正常系）。"""
    # 準備
    app = build_app(make_mcp_handlers(), mdmark_version="v0.16.0")
    client = TestClient(app)
    # 実行
    response = client.get("/_api/openapi.json")
    # 検証
    mounted = [getattr(route, "path", "") for route in app.routes]
    assert response.status_code == 200
    assert "/_api/sources/{source}/docs" in response.json()["paths"]
    assert "/_api/settings/sources" in response.json()["paths"]
    assert "/_admin/mcp" in mounted
    assert "/mcp" not in mounted
    assert "/_admin/session-start" not in mounted


def test_build_app_when_openapi(make_mcp_handlers: Callable[..., Handlers], tmp_path: Path) -> None:
    """OpenAPI の画面を出さない（正常系）。"""
    # 準備
    app = build_app(make_mcp_handlers(), screen_dir=_screen_dir(tmp_path), mdmark_version="v0.16.0")
    client = TestClient(app)
    # 実行
    docs = client.get("/docs")
    schema = client.get("/_api/openapi.json")
    # 検証
    paths = schema.json()["paths"]
    operation_ids = [
        operation["operationId"] for item in paths.values() for operation in item.values()
    ]
    assert docs.status_code == 200
    assert docs.text == "<html>screen</html>"
    assert all(path.startswith("/_api/") for path in paths)
    assert sorted(operation_ids) == sorted(
        [
            "view-get_document_default",
            "view-get_document",
            "view-post_preview",
            "view-get_file",
            "view-search_page",
            "view-list_refs",
            "view-put_columns",
            "settings-get_settings_sources",
            "settings-put_settings_sources",
            "metadata-get_metadata",
            "metadata-post_commits",
        ]
    )
    assert len(operation_ids) == len(set(operation_ids))


def test_build_app_when_screen(
    fake_index: FakeIndex, make_mcp_handlers: Callable[..., Handlers], tmp_path: Path
) -> None:
    """API を画面の配信より先に適用する（正常系）。"""
    # 準備
    app = build_app(make_mcp_handlers(), screen_dir=_screen_dir(tmp_path), mdmark_version="v0.16.0")
    client = TestClient(app)
    # 実行
    screen = client.get("/default/a.md")
    api = client.get("/_api/sources/none/docs")
    # 検証
    assert screen.status_code == 200
    assert screen.text == "<html>screen</html>"
    assert api.status_code == 404
    assert api.headers["content-type"].startswith("application/problem+json")


def test_build_app_when_mcp_without_slash(
    make_mcp_handlers: Callable[..., Handlers], tmp_path: Path
) -> None:
    """スラッシュ無しの管理の MCP のパスへの POST を MCP が受ける（正常系）。"""
    # 準備
    app = build_app(make_mcp_handlers(), screen_dir=_screen_dir(tmp_path), mdmark_version="v0.16.0")
    with TestClient(app, base_url=LOCAL_BASE_URL, follow_redirects=False) as client:
        # 実行
        admin = client.post("/_admin/mcp", headers=MCP_HEADERS, json=INITIALIZE)
        docs = client.post("/mcp", headers=MCP_HEADERS, json=INITIALIZE)
        other = client.get("/_admin/mcpx")
    # 検証
    assert admin.status_code == 200
    assert "serverInfo" in admin.json()["result"]
    assert docs.status_code == 404
    assert docs.headers["content-type"].startswith("application/problem+json")
    assert other.status_code == 404


def test_slashless_mcp_path_middleware() -> None:
    """スラッシュ無しの MCP のパスにスラッシュを補う（正常系）。"""
    # 準備
    admin_scope = {"type": "http", "path": "/_admin/mcp", "raw_path": b"/_admin/mcp"}
    # 実行
    admin = _pass_through(admin_scope)
    # 検証
    assert admin[0]["path"] == "/_admin/mcp/"
    assert admin[0]["raw_path"] == b"/_admin/mcp/"
    assert admin_scope["path"] == "/_admin/mcp"


@pytest.mark.parametrize(
    "scope",
    [
        pytest.param(
            {"type": "http", "path": "/_admin/mcp/", "raw_path": b"/_admin/mcp/"}, id="with_slash"
        ),
        pytest.param(
            {"type": "http", "path": "/_admin/mcpx", "raw_path": b"/_admin/mcpx"}, id="prefix"
        ),
        pytest.param({"type": "http", "path": "/mcp", "raw_path": b"/mcp"}, id="removed"),
        pytest.param({"type": "lifespan"}, id="lifespan"),
    ],
)
def test_slashless_mcp_path_middleware_when_other_path(scope: PlainDict) -> None:
    """他のパスと HTTP でない要求はそのまま次のアプリへ転送する（正常系）。"""
    # 実行
    received = _pass_through(scope)
    # 検証
    assert received[0] is scope


LARGE_BODY = "x" * (app_module.GZIP_MINIMUM_SIZE + 100)


def _gzip_client() -> TestClient:
    """固定の本文を返却するアプリに画面のAPIの応答の圧縮を取り付けたクライアントを作る。"""

    async def endpoint(request: Request) -> PlainTextResponse:
        return PlainTextResponse(LARGE_BODY)

    paths = ["/_api/x", "/_admin/mcp/", "/", "/_apix"]
    inner = Starlette(routes=[Route(path, endpoint) for path in paths])
    return TestClient(app_module.ApiGZipMiddleware(inner))


def test_api_gzip_middleware() -> None:
    """画面の API の応答を圧縮する（正常系）。"""
    # 準備
    client = _gzip_client()
    # 実行
    gzipped = client.get("/_api/x", headers={"Accept-Encoding": "gzip"})
    identity = client.get("/_api/x", headers={"Accept-Encoding": "identity"})
    # 検証
    assert gzipped.headers["content-encoding"] == "gzip"
    assert gzipped.text == LARGE_BODY
    assert "content-encoding" not in identity.headers
    assert identity.text == LARGE_BODY


@pytest.mark.parametrize("path", ["/_admin/mcp/", "/", "/_apix"])
def test_api_gzip_middleware_when_other_path(path: str) -> None:
    """画面の API でない応答は圧縮しない（正常系）。"""
    # 準備
    client = _gzip_client()
    # 実行
    response = client.get(path, headers={"Accept-Encoding": "gzip"})
    # 検証
    assert "content-encoding" not in response.headers


def test_build_app_when_gzip(make_mcp_handlers: Callable[..., Handlers]) -> None:
    """画面の API の応答を圧縮し、管理の MCP は圧縮しない（正常系）。"""
    # 準備
    app = build_app(make_mcp_handlers(), mdmark_version="v0.16.0")
    headers = {**MCP_HEADERS, "Accept-Encoding": "gzip"}
    # 実行
    with TestClient(app, base_url=LOCAL_BASE_URL, follow_redirects=False) as client:
        api = client.get("/_api/openapi.json", headers={"Accept-Encoding": "gzip"})
        admin = client.post("/_admin/mcp", headers=headers, json=INITIALIZE)
    # 検証
    assert api.headers["content-encoding"] == "gzip"
    assert admin.status_code == 200
    assert "content-encoding" not in admin.headers


def test_route_operation_id() -> None:
    """タグと名前を結ぶ（正常系）。"""
    # 準備
    route = APIRoute("/x", _endpoint, tags=["view"], name="get_document")
    # 実行
    result = route_operation_id(route)
    # 検証
    assert result == "view-get_document"


def test_route_operation_id_when_no_tag() -> None:
    """タグが無いと名前だけ（正常系）。"""
    # 準備
    route = APIRoute("/x", _endpoint, tags=[], name="x")
    # 実行
    result = route_operation_id(route)
    # 検証
    assert result == "x"
