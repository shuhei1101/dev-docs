from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import threading
from collections.abc import Callable, Generator
from contextlib import AbstractContextManager, contextmanager
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import override

import pytest

from dev_docs.shared.plain_value import PlainDict, as_mapping

# フックの終了を待つ上限（3 つの待ちが既定値の 10 秒の場合の 30 秒 + 余裕の 30 秒）
HOOK_WAIT_SEC = 60
# 偽のサーバーのスレッドの終了を待つ上限
THREAD_WAIT_SEC = 10
HOOKS_DIR = Path(__file__).parents[3] / "plugins" / "dev-docs" / "hooks"


@dataclass
class HookRun:
    """フックを子プロセスで実行した結果。"""

    code: int
    stdout: str
    stderr: str

    @property
    def output(self) -> PlainDict:
        """標準出力を JSON として読み込んだ値を返却する。"""
        value: PlainDict = json.loads(self.stdout)
        return value

    @property
    def context(self) -> str:
        """標準出力の `hookSpecificOutput.additionalContext` を返却する。"""
        return str(as_mapping(self.output["hookSpecificOutput"])["additionalContext"])


@pytest.fixture
def run_hook() -> Callable[..., HookRun]:
    """プラグインのフックを、標準入力に JSON を指定して子プロセスで実行する関数を返却する。

    `hooks_dir` は、定数を差し替えたフックのコピーを配置したフォルダを指定するときに使用する。
    """

    def _run(
        name: str,
        event: PlainDict | str,
        env: dict[str, str],
        *,
        hooks_dir: Path = HOOKS_DIR,
    ) -> HookRun:
        text = event if isinstance(event, str) else json.dumps(event)
        result = subprocess.run(
            [sys.executable, str(hooks_dir / f"{name}.py")],
            input=text,
            capture_output=True,
            text=True,
            # 既定では unit を使用しない（端末の systemd --user の unit を起動しない）。unit のテストは上書きする
            env={**os.environ, "DEV_DOCS_UNIT": "", **env},
            timeout=HOOK_WAIT_SEC,
            check=False,
        )
        return HookRun(result.returncode, result.stdout, result.stderr)

    return _run


@pytest.fixture
def free_port() -> Callable[[], int]:
    """今は空いている 127.0.0.1 のポートを返却する関数を返却する。"""

    def _find() -> int:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind(("127.0.0.1", 0))
            return int(sock.getsockname()[1])

    return _find


@dataclass
class ContextServer:
    """`POST /_admin/session-start` を真似る HTTP サーバーのポートと、受けた本文・パス。"""

    port: int
    bodies: list[PlainDict] = field(default_factory=list)
    paths: list[str] = field(default_factory=list)


@pytest.fixture
def context_server() -> Callable[..., AbstractContextManager[ContextServer]]:
    """決めた応答を返却する HTTP サーバーを一時のポートで起動する関数を返却する。"""

    @contextmanager
    def _serve(*, hold_sec: float = 0.0) -> Generator[ContextServer]:
        released = threading.Event()
        holder: list[ContextServer] = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                holder[0].bodies.append(json.loads(self.rfile.read(length)))
                holder[0].paths.append(self.path)
                # 応答しない設定のときは、テストが終わるまで待つ
                if hold_sec:
                    released.wait(hold_sec)
                payload = json.dumps({"forgotten": True}).encode("utf-8")
                try:
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                except OSError:
                    # フックが打ち切って閉じた接続への書き込み
                    return

            @override
            def log_message(self, format: str, *args: object) -> None:
                return

        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        httpd.daemon_threads = True
        holder.append(ContextServer(int(httpd.server_address[1])))
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            yield holder[0]
        finally:
            released.set()
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=THREAD_WAIT_SEC)

    return _serve
