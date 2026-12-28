from __future__ import annotations

import re
import subprocess
import threading
import time
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

import httpx

from dev_docs.shared.plain_value import PlainDict, PlainMapping, as_mapping, as_sequence

from .conftest import HTTP_WAIT_SEC, MCP_HEADERS, THREAD_WAIT_SEC, MockIndex

INITIALIZE = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "integration-test", "version": "0"},
    },
}
# 保留した要求がモックへ届くのを待つ上限
REQUEST_WAIT_SEC = 30
SUBSCRIBE_VERSION = "2026-07-28"
SUBSCRIBE_META = {
    "io.modelcontextprotocol/protocolVersion": SUBSCRIBE_VERSION,
    "io.modelcontextprotocol/clientInfo": {"name": "integration-test", "version": "0"},
    "io.modelcontextprotocol/clientCapabilities": {},
}
LOG_TIME_FORMAT = "%Y-%m-%d %H:%M:%S,%f"


def _wait_for_docs_request(mock: MockIndex) -> None:
    """文書の取得が sample の配信元へ送信した最初の要求（配信元の設定・リビジョン）がモックへ届くまで待つ。"""
    deadline = time.monotonic() + REQUEST_WAIT_SEC
    while not any(path.startswith("/sources/sample/") for _, path, _ in mock.received):
        assert time.monotonic() < deadline, "文書の取得がモックへ届かなかった"
        time.sleep(0.05)


def _post_modern(
    client: httpx.Client, port: int, method: str, params: PlainMapping
) -> PlainMapping:
    """購読を持つプロトコルのバージョンで、管理の MCP へ JSON-RPC を 1 つ送信する。"""
    response = client.post(
        f"http://127.0.0.1:{port}/_admin/mcp/",
        headers={**MCP_HEADERS, "MCP-Protocol-Version": SUBSCRIBE_VERSION, "Mcp-Method": method},
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": method,
            "params": {**params, "_meta": SUBSCRIBE_META},
        },
    )
    result: PlainDict = response.json()
    return result


def _logged_at(log: str, text: str) -> datetime:
    """`text` を含む最初のログの行の時刻を返却する。"""
    found = re.search(rf"^(\S+ \S+) .*{re.escape(text)}", log, re.MULTILINE)
    assert found is not None, f"ログに {text} がありません"
    return datetime.strptime(found.group(1), LOG_TIME_FORMAT).astimezone()


def test_normal(
    sample_index: MockIndex,
    write_settings: Callable[..., Path],
    free_port: Callable[[], int],
    start_serve: Callable[..., subprocess.Popen[str]],
    wait_until_serving: Callable[..., None],
    call_tool: Callable[..., PlainDict],
    started_count: Callable[[Path], int],
    wait_for_restart: Callable[..., None],
) -> None:
    """応答を返却した後に再起動し、同じプロセス ID で待ち受ける（正常系）。"""
    # 準備
    settings = write_settings(sample_index.address)
    state_dir = settings.parent / "state"
    port = free_port()
    process = start_serve(settings, port)
    wait_until_serving(process, port)
    started = started_count(state_dir)
    # 実行（/_admin/mcp の接続を張ったまま restart を呼ぶ）
    with httpx.Client(timeout=HTTP_WAIT_SEC) as client:
        client.post(f"http://127.0.0.1:{port}/_admin/mcp/", headers=MCP_HEADERS, json=INITIALIZE)
        restarted = call_tool(client, port, "/_admin/mcp/", "restart")
    wait_for_restart(state_dir, port, started)
    with httpx.Client(timeout=HTTP_WAIT_SEC) as client:
        status = call_tool(client, port, "/_admin/mcp/", "status", format="json")
        reopened = client.post(
            f"http://127.0.0.1:{port}/_admin/mcp/", headers=MCP_HEADERS, json=INITIALIZE
        )
    # 検証
    structured = as_mapping(status["structuredContent"])
    sources = {
        str(item["id"]): item for item in map(as_mapping, as_sequence(structured["sources"]))
    }
    assert process.poll() is None
    assert restarted["structuredContent"] == {"pid": process.pid, "restarting": True}
    assert structured["pid"] == process.pid
    assert sources["sample"]["status"] == "serving"
    assert started_count(state_dir) == started + 1
    assert reopened.status_code == 200


def test_error_when_restart_in_progress(
    sample_index: MockIndex,
    write_settings: Callable[..., Path],
    free_port: Callable[[], int],
    start_serve: Callable[..., subprocess.Popen[str]],
    wait_until_serving: Callable[..., None],
    call_tool: Callable[..., PlainDict],
    started_count: Callable[[Path], int],
    wait_for_restart: Callable[..., None],
) -> None:
    """停止を待っている間に 2 回目の restart を呼ぶと断る（異常系）。"""
    # 準備
    settings = write_settings(sample_index.address)
    state_dir = settings.parent / "state"
    port = free_port()
    process = start_serve(settings, port)
    wait_until_serving(process, port)
    started = started_count(state_dir)
    sample_index.received.clear()
    sample_index.hold.clear()
    results: dict[str, PlainDict] = {}

    def fetch() -> None:
        httpx.get(f"http://127.0.0.1:{port}/_api/sources/sample/docs", timeout=HTTP_WAIT_SEC)

    def restart(label: str) -> None:
        with httpx.Client(timeout=HTTP_WAIT_SEC) as client:
            results[label] = call_tool(client, port, "/_admin/mcp/", "restart")

    # 実行（project-index が応答しない文書の取得の途中で、restart を 2 つ同時に呼ぶ）
    pending = threading.Thread(target=fetch)
    pending.start()
    _wait_for_docs_request(sample_index)
    restarts = [threading.Thread(target=restart, args=(label,)) for label in ("first", "second")]
    for thread in restarts:
        thread.start()
    for thread in restarts:
        thread.join(timeout=THREAD_WAIT_SEC)
    sample_index.hold.set()
    pending.join(timeout=THREAD_WAIT_SEC)
    wait_for_restart(state_dir, port, started)
    # 検証
    outcomes = sorted(
        (
            bool(results[label].get("isError")),
            str(as_mapping(as_sequence(results[label]["content"])[0])["text"]),
        )
        for label in ("first", "second")
    )
    assert outcomes[0][0] is False
    assert outcomes[1][0] is True
    assert outcomes[1][1].startswith("RestartInProgressError")
    assert started_count(state_dir) == started + 1
    assert process.poll() is None


def test_normal_when_client_subscribes(
    sample_index: MockIndex,
    write_settings: Callable[..., Path],
    free_port: Callable[[], int],
    start_serve: Callable[..., subprocess.Popen[str]],
    wait_until_serving: Callable[..., None],
    call_tool: Callable[..., PlainDict],
    started_count: Callable[[Path], int],
    wait_for_restart: Callable[..., None],
) -> None:
    """変更の通知の購読を断り、停止の待ちの上限まで待たずに再起動する（正常系）。"""
    # 準備
    settings = write_settings(sample_index.address)
    state_dir = settings.parent / "state"
    port = free_port()
    process = start_serve(settings, port)
    wait_until_serving(process, port)
    started = started_count(state_dir)
    # 実行（購読を要求した接続を開いたまま、別の接続で restart を呼ぶ）
    with (
        httpx.Client(timeout=HTTP_WAIT_SEC) as subscriber,
        httpx.Client(timeout=HTTP_WAIT_SEC) as client,
    ):
        discovered = _post_modern(subscriber, port, "server/discover", {})
        subscribed = _post_modern(
            subscriber,
            port,
            "subscriptions/listen",
            {"notifications": {"toolsListChanged": True}},
        )
        restarted = call_tool(client, port, "/_admin/mcp/", "restart")
        wait_for_restart(state_dir, port, started)
    # 検証
    log = (state_dir / "logs" / "dev-docs.log").read_text(encoding="utf-8")
    stopping = _logged_at(log, "Finished server process") - _logged_at(log, "Shutting down")
    capabilities = as_mapping(as_mapping(discovered["result"])["capabilities"])
    assert as_mapping(subscribed["error"])["message"] == "Method not found"
    assert as_mapping(capabilities["tools"])["listChanged"] is False
    assert restarted["structuredContent"] == {"pid": process.pid, "restarting": True}
    assert stopping.total_seconds() <= 10
