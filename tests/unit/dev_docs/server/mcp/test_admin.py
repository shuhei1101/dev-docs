from __future__ import annotations

import asyncio
from collections.abc import Callable
from types import SimpleNamespace
from typing import TYPE_CHECKING, cast

import pytest
from mcp.types import CallToolResult, TextContent
from starlette.testclient import TestClient

from dev_docs.features.lifecycle.control import RestartControl
from dev_docs.features.lifecycle.types import UpdateResult
from dev_docs.features.settings.types import resolve_timeouts
from dev_docs.server.mcp.admin import build_admin_mcp
from dev_docs.server.mcp.result import tool_prompt_id

from ...conftest import DEFAULT_TIMEOUTS, FakeIndex

if TYPE_CHECKING:
    from pathlib import Path

    import uvicorn

    from dev_docs.features.prompt_doc.runtime import PromptSet
    from dev_docs.features.settings.types import TerminalConfig
    from dev_docs.main import Handlers


TOOL_NAMES = {"status", "restart", "update"}


def test_build_admin_mcp(make_mcp_handlers: Callable[..., Handlers]) -> None:
    """ツールと注釈（正常系）。"""
    # 準備
    mcp = build_admin_mcp(make_mcp_handlers())
    # 実行
    tools = asyncio.run(mcp.list_tools())
    # 検証
    by_name = {tool.name: tool for tool in tools}
    assert set(by_name) == TOOL_NAMES
    assert {
        name: by_name[name].annotations.destructive_hint  # pyright: ignore[reportOptionalMemberAccess]
        for name in ("restart", "update")
    } == {"restart": True, "update": True}
    assert by_name["status"].annotations.read_only_hint is True  # pyright: ignore[reportOptionalMemberAccess]


def test_build_admin_mcp_when_status(
    fake_index: FakeIndex, make_mcp_handlers: Callable[..., Handlers]
) -> None:
    """状態を JSON で返却する（正常系）。"""
    # 準備
    fake_index.sources = [{"id": "sample", "status": "serving", "errors": []}]
    mcp = build_admin_mcp(make_mcp_handlers())
    # 実行
    result = asyncio.run(mcp.call_tool("status", {"format": "json"}))
    # 検証
    assert isinstance(result, CallToolResult)
    assert result.is_error is False
    assert result.structured_content is not None
    assert {"project_index", "sources"} <= set(result.structured_content)


def test_build_admin_mcp_when_restart_in_progress(
    make_mcp_handlers: Callable[..., Handlers],
) -> None:
    """再起動の途中をエラーにする（正常系）。"""
    # 準備
    control = RestartControl()
    control.attach(cast("uvicorn.Server", SimpleNamespace(should_exit=False)))
    mcp = build_admin_mcp(make_mcp_handlers(restart=control))
    # 実行
    first = asyncio.run(mcp.call_tool("restart", {}))
    second = asyncio.run(mcp.call_tool("restart", {}))
    # 検証
    assert isinstance(first, CallToolResult)
    assert isinstance(second, CallToolResult)
    assert first.structured_content is not None
    assert first.structured_content["restarting"] is True
    assert second.is_error is True
    assert isinstance(second.content[0], TextContent)
    assert second.content[0].text.startswith("RestartInProgressError")


def test_build_admin_mcp_when_descriptions(
    make_mcp_handlers: Callable[..., Handlers], bundled_prompts: PromptSet
) -> None:
    """ツールの説明をプロンプトの YAML から描画する（正常系）。"""
    from mcp import Client

    # 準備
    mcp = build_admin_mcp(make_mcp_handlers())

    async def _initialize() -> str | None:
        async with Client(mcp) as client:
            return client.instructions

    # 実行
    tools = asyncio.run(mcp.list_tools())
    instructions = asyncio.run(_initialize())
    # 検証
    assert {tool.name: tool.description for tool in tools} == {
        name: bundled_prompts.render(tool_prompt_id("admin", name)) for name in TOOL_NAMES
    }
    assert instructions is None


def test_build_admin_mcp_when_subscribed(make_mcp_handlers: Callable[..., Handlers]) -> None:
    """変更の通知の購読を断る（異常系）。"""
    # 準備
    mcp = build_admin_mcp(make_mcp_handlers())
    app = mcp.streamable_http_app(streamable_http_path="/", stateless_http=True, json_response=True)
    version = "2026-07-28"
    meta = {
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientInfo": {"name": "test", "version": "1"},
        "io.modelcontextprotocol/clientCapabilities": {},
    }
    # 実行（応答が閉じなければ、本文の読み込みが終わらない）
    with TestClient(app, base_url="http://127.0.0.1:8781") as client:
        response = client.post(
            "/",
            headers={
                "Accept": "application/json, text/event-stream",
                "MCP-Protocol-Version": version,
                "Mcp-Method": "subscriptions/listen",
            },
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "subscriptions/listen",
                "params": {"notifications": {"toolsListChanged": True}, "_meta": meta},
            },
        )
    # 検証
    assert response.json()["error"]["message"] == "Method not found"


def test_build_admin_mcp_when_update(
    make_mcp_handlers: Callable[..., Handlers],
    make_terminal_config: Callable[..., TerminalConfig],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """更新のコマンドの上限の受け渡し（正常系）。"""
    # 準備
    timeouts: list[float] = []

    def fake_update(clone: Path, *, control: RestartControl, timeout: float) -> UpdateResult:
        timeouts.append(timeout)
        return UpdateResult(
            previous_version="0.3.0",
            version="0.3.0",
            updated=False,
            migration_needed=False,
            restarting=False,
        )

    monkeypatch.setattr("dev_docs.server.mcp.admin.update_clone", fake_update)
    terminal = make_terminal_config(
        timeouts=resolve_timeouts({"update": {"command_sec": 30}}, defaults=DEFAULT_TIMEOUTS)
    )
    mcp = build_admin_mcp(make_mcp_handlers(terminal=terminal))
    # 実行
    asyncio.run(mcp.call_tool("update", {}))
    # 検証
    assert timeouts == [30]
