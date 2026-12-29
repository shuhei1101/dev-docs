from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass
from pathlib import Path

import pytest

SCRIPT = Path(__file__).parents[3] / "scripts" / "dev-docs-server-wait.sh"
SINCE = "1798440000"
# SINCE の 1 秒後（UTC）に待ち受けを始めた行
LISTENING_LINE = (
    "2026-12-28 06:40:01,000 INFO uvicorn.error: "
    "Uvicorn running on http://127.0.0.1:8781 (Press CTRL+C to quit)\n"
)
# 呼ぶたびに 100 秒進む時計
CLOCK = """#!/bin/sh
now=$(cat "$STUB_DIR/clock" 2>/dev/null || echo 0)
echo $((now + 100)) > "$STUB_DIR/clock"
echo "$now"
"""


@dataclass(frozen=True)
class WaitEnv:
    """スクリプトが呼ぶコマンドのスタブと、サーバーのログのフォルダ。"""

    stub_dir: Path
    state_dir: Path

    def add_stub(self, name: str, text: str) -> None:
        """`PATH` の先頭のフォルダにコマンドを加える。"""
        stub = self.stub_dir / name
        stub.write_text(text, encoding="utf-8")
        stub.chmod(0o755)

    def run(self, *args: str, limit: str = "") -> subprocess.CompletedProcess[str]:
        """`listening` を実行する（`limit` は環境変数の上限）。"""
        env = {
            **os.environ,
            "PATH": f"{self.stub_dir}{os.pathsep}{os.environ['PATH']}",
            "TZ": "UTC",
            "STUB_DIR": str(self.stub_dir),
            "DEV_DOCS_STATE_DIR": str(self.state_dir),
            "DEV_DOCS_LISTENING_TIMEOUT_SEC": limit,
        }
        return subprocess.run(
            ["sh", str(SCRIPT), "listening", SINCE, *args],
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
        )


@pytest.fixture
def wait_env(tmp_path: Path) -> WaitEnv:
    """スタブとログのフォルダを用意する。"""
    stub_dir = tmp_path / "bin"
    stub_dir.mkdir()
    (tmp_path / "state" / "logs").mkdir(parents=True)
    return WaitEnv(stub_dir=stub_dir, state_dir=tmp_path / "state")


def test_listening(wait_env: WaitEnv) -> None:
    """時刻以後に起動したサーバーが待ち受けている（正常系）。"""
    # 準備
    wait_env.add_stub("ss", "#!/bin/sh\necho LISTEN\n")
    log = wait_env.state_dir / "logs" / "dev-docs.log"
    log.write_text(LISTENING_LINE, encoding="utf-8")
    # 実行
    result = wait_env.run()
    # 検証
    assert result.returncode == 0
    assert "ok" in result.stdout


@pytest.mark.parametrize(
    ("args", "limit", "expected"),
    [
        pytest.param([], "", "240 秒", id="default"),
        pytest.param(["210.5"], "", "211 秒", id="argument"),
        pytest.param(["300"], "20", "20 秒", id="environment"),
    ],
)
def test_listening_when_timed_out(
    wait_env: WaitEnv, args: list[str], limit: str, expected: str
) -> None:
    """上限を超える（異常系）。"""
    # 準備
    wait_env.add_stub("ss", "#!/bin/sh\n")
    wait_env.add_stub("sleep", "#!/bin/sh\n")
    wait_env.add_stub("date", CLOCK)
    # 実行
    result = wait_env.run(*args, limit=limit)
    # 検証
    assert result.returncode == 1
    assert f"上限の {expected}" in result.stdout
    assert "DEV_DOCS_LISTENING_TIMEOUT_SEC" in result.stdout


@pytest.mark.parametrize("value", ["9", "3601", "abc"])
@pytest.mark.parametrize(
    ("by_env", "name"),
    [
        pytest.param(False, "2 つ目の引数", id="argument"),
        pytest.param(True, "DEV_DOCS_LISTENING_TIMEOUT_SEC", id="environment"),
    ],
)
def test_listening_when_limit_invalid(
    wait_env: WaitEnv, *, value: str, by_env: bool, name: str
) -> None:
    """上限が範囲の外（異常系）。"""
    # 準備
    wait_env.add_stub("ss", '#!/bin/sh\ntouch "$STUB_DIR/ss-called"\n')
    # 実行
    result = wait_env.run(*([] if by_env else [value]), limit=value if by_env else "")
    # 検証
    assert result.returncode == 1
    assert name in result.stderr
    assert "10〜3600" in result.stderr
    assert not (wait_env.stub_dir / "ss-called").exists()
