from __future__ import annotations

import contextlib
import json
import os
import socket
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import cast

import pytest

# 非機能要件の決定値（NFR-13）
LISTEN_START_LIMIT_SEC = 20
# 接続を試す間隔。計測の誤差になるため短くする
CONNECT_INTERVAL_SEC = 0.05
STOP_WAIT_SEC = 15


def _port_of(sock: socket.socket) -> int:
    """ソケットが待ち受けるポートを返却する。"""
    return cast("tuple[str, int]", sock.getsockname())[1]


class SilentIndex:
    """接続を受けて、応答を返却しない偽物の project-index。"""

    def __init__(self) -> None:
        self._server = socket.create_server(("127.0.0.1", 0))
        self._connections: list[socket.socket] = []
        self.address = f"http://127.0.0.1:{_port_of(self._server)}"
        self._thread = threading.Thread(target=self._accept, daemon=True)
        self._thread.start()

    def _accept(self) -> None:
        # 閉じると accept が OSError になり、受け付けを終える
        with contextlib.suppress(OSError):
            while True:
                self._connections.append(self._server.accept()[0])

    def close(self) -> None:
        """待ち受けと、受けた接続を閉じる。"""
        self._server.shutdown(socket.SHUT_RDWR)
        self._server.close()
        self._thread.join(timeout=STOP_WAIT_SEC)
        for connection in self._connections:
            connection.close()


@pytest.fixture
def silent_index() -> Iterator[SilentIndex]:
    """応答を返却しない偽物の project-index を起動する（終了時に止める）。"""
    server = SilentIndex()
    yield server
    server.close()


@pytest.fixture
def start_serve(tmp_path: Path) -> Iterator[Callable[[str, int], subprocess.Popen[bytes]]]:
    """`dev-docs serve` を子プロセスで起動する関数を返却する（終了時に止める）。"""
    processes: list[subprocess.Popen[bytes]] = []

    def _start(project_index: str, port: int) -> subprocess.Popen[bytes]:
        settings = tmp_path / "settings.yaml"
        values = {
            "version": "2",
            "clone": str(tmp_path / "clone"),
            "state_dir": str(tmp_path / "state"),
            "project_index": project_index,
        }
        settings.write_text(json.dumps(values), encoding="utf-8")
        env = {**os.environ, "DEV_DOCS_CONFIG": str(settings), "DEV_DOCS_PORT": str(port)}
        process = subprocess.Popen(
            [sys.executable, "-m", "dev_docs", "serve"],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        processes.append(process)
        return process

    yield _start
    for process in processes:
        process.kill()
        process.wait(timeout=STOP_WAIT_SEC)


def _free_port() -> int:
    """今は空いている 127.0.0.1 のポートを返却する。"""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return _port_of(sock)


def _wait_for_connection(process: subprocess.Popen[bytes], port: int, limit: float) -> bool:
    """`limit` 秒以内に TCP の接続が通るかを返却する。"""
    deadline = time.monotonic() + limit
    while (remaining := deadline - time.monotonic()) > 0 and process.poll() is None:
        with (
            contextlib.suppress(OSError),
            socket.create_connection(("127.0.0.1", port), timeout=remaining),
        ):
            return True
        time.sleep(CONNECT_INTERVAL_SEC)
    return False


def test_listen_start_time(
    silent_index: SilentIndex, start_serve: Callable[[str, int], subprocess.Popen[bytes]]
) -> None:
    """project-index が応答しなくても、決定値以内に接続を受け付ける（正常系）。"""
    # 準備
    port = _free_port()
    # 実行
    started = time.monotonic()
    process = start_serve(silent_index.address, port)
    is_connected = _wait_for_connection(process, port, LISTEN_START_LIMIT_SEC)
    elapsed = time.monotonic() - started
    # 検証
    assert is_connected
    assert elapsed <= LISTEN_START_LIMIT_SEC
    # 偽物は応答を返却しないため、接続が通った時点で問い合わせは終わっていない
    assert process.poll() is None
