from __future__ import annotations

import contextlib
import os
import signal
import time
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from contextlib import AbstractContextManager

    from .conftest import ContextServer, HookRun


HOOKS_DIR = Path(__file__).parents[3] / "plugins" / "dev-docs" / "hooks"
EVENT = {"session_id": "s1", "cwd": "/repo/sample", "source": "startup"}
UNIT = "dev-docs-test.service"


def _clone_with_recorder(tmp_path: Path) -> tuple[Path, Path, Path]:
    """起動の引数と PID を記録して待ち続ける偽の Python を持つクローンを作る。"""
    clone = tmp_path / "clone"
    python = clone / ".venv" / "bin" / "python"
    python.parent.mkdir(parents=True)
    args_file = tmp_path / "args.txt"
    pid_file = tmp_path / "pid.txt"
    python.write_text(
        f'#!/bin/sh\necho "$@" > "{args_file}"\necho $$ > "{pid_file}"\nexec sleep 30\n',
        encoding="utf-8",
    )
    python.chmod(0o755)
    return clone, args_file, pid_file


def _fake_systemctl(tmp_path: Path, body: str) -> tuple[Path, Path]:
    """受けた引数を 1 行ずつ追記してから本文を実行する偽物の `systemctl` を作り、置いたフォルダと記録のファイルを返却する。"""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    record = tmp_path / "systemctl.txt"
    script = bin_dir / "systemctl"
    script.write_text(f'#!/bin/sh\necho "$@" >> "{record}"\n{body}\n', encoding="utf-8")
    script.chmod(0o755)
    return bin_dir, record


def _unit_env(tmp_path: Path, bin_dir: Path, port: int) -> tuple[dict[str, str], Path, Path]:
    """unit がある端末の環境変数と、切り離した起動の記録のファイルを返却する。"""
    clone, args_file, pid_file = _clone_with_recorder(tmp_path)
    settings = tmp_path / "settings.yaml"
    settings.write_text(f'version: "1"\nclone: {clone}\n', encoding="utf-8")
    env = {
        "DEV_DOCS_PORT": str(port),
        "DEV_DOCS_CONFIG": str(settings),
        "DEV_DOCS_UNIT": UNIT,
        "PATH": f"{bin_dir}:{os.environ.get('PATH', '')}",
    }
    return env, args_file, pid_file


def _wait_for(path: Path, timeout_sec: float = 10) -> str:
    """ファイルができるまで待ち、中身を返却する。"""
    deadline = time.monotonic() + timeout_sec
    while not path.exists() and time.monotonic() < deadline:
        time.sleep(0.05)
    return path.read_text(encoding="utf-8").strip()


def test_normal_when_server_listening(
    tmp_path: Path,
    run_hook: Callable[..., HookRun],
    context_server: Callable[..., AbstractContextManager[ContextServer]],
) -> None:
    """つながったサーバーには何も依頼せず、文脈を入れずに戻る（正常系）。"""
    # 準備・実行
    with context_server() as server:
        result = run_hook(
            "session_start",
            EVENT,
            {
                "DEV_DOCS_PORT": str(server.port),
                "DEV_DOCS_CONFIG": str(tmp_path / "missing.yaml"),
            },
        )
    # 検証
    assert result.code == 0
    assert result.stdout == ""
    assert server.bodies == []


def test_normal_when_server_down(
    tmp_path: Path, run_hook: Callable[..., HookRun], free_port: Callable[[], int]
) -> None:
    """つながらなければ `dev-docs serve` を切り離して起動し、再接続を案内する（正常系）。"""
    # 準備
    clone, args_file, pid_file = _clone_with_recorder(tmp_path)
    settings = tmp_path / "settings.yaml"
    settings.write_text(f'version: "1"\nclone: {clone}\n', encoding="utf-8")
    started = time.monotonic()
    # 実行
    result = run_hook(
        "session_start",
        EVENT,
        {"DEV_DOCS_PORT": str(free_port()), "DEV_DOCS_CONFIG": str(settings)},
    )
    elapsed = time.monotonic() - started
    # 検証
    try:
        recorded = _wait_for(args_file)
        context = result.context
        assert result.code == 0
        assert recorded == "-m dev_docs serve"
        assert "/mcp" in context
        assert "再接続して" in context
        # 起動したプロセスは 30 秒動き続けるので、待たずに戻っている
        assert elapsed < 10
    finally:
        with contextlib.suppress(OSError, ValueError):
            os.kill(int(_wait_for(pid_file)), signal.SIGTERM)


def test_normal_when_xdg_config_home_set(
    tmp_path: Path, run_hook: Callable[..., HookRun], free_port: Callable[[], int]
) -> None:
    """DEV_DOCS_CONFIG が無ければ XDG_CONFIG_HOME の下の端末の設定の clone で起動する（正常系）。"""
    # 準備
    xdg = tmp_path / "xdg"
    xdg_clone, xdg_args, xdg_pid = _clone_with_recorder(xdg)
    (xdg / "dev-docs").mkdir()
    (xdg / "dev-docs" / "settings.yaml").write_text(
        f'version: "1"\nclone: {xdg_clone}\n', encoding="utf-8"
    )
    home = tmp_path / "home"
    home_clone, home_args, home_pid = _clone_with_recorder(home)
    (home / ".config" / "dev-docs").mkdir(parents=True)
    (home / ".config" / "dev-docs" / "settings.yaml").write_text(
        f'version: "1"\nclone: {home_clone}\n', encoding="utf-8"
    )
    base = {"DEV_DOCS_PORT": str(free_port()), "DEV_DOCS_CONFIG": "", "HOME": str(home)}
    # 実行
    first = run_hook("session_start", EVENT, {**base, "XDG_CONFIG_HOME": str(xdg)})
    second = run_hook("session_start", EVENT, {**base, "XDG_CONFIG_HOME": "rel"})
    # 検証
    try:
        assert first.code == 0
        assert _wait_for(xdg_args) == "-m dev_docs serve"
        assert second.code == 0
        assert _wait_for(home_args) == "-m dev_docs serve"
    finally:
        for pid_file in (xdg_pid, home_pid):
            with contextlib.suppress(OSError, ValueError):
                os.kill(int(_wait_for(pid_file)), signal.SIGTERM)


def test_normal_when_terminal_config_missing(
    tmp_path: Path, run_hook: Callable[..., HookRun], free_port: Callable[[], int]
) -> None:
    """端末の設定が無ければ、理由と global-setup の案内を入れる（正常系）。"""
    # 準備
    config = tmp_path / "missing.yaml"
    # 実行
    result = run_hook(
        "session_start",
        EVENT,
        {"DEV_DOCS_PORT": str(free_port()), "DEV_DOCS_CONFIG": str(config)},
    )
    # 検証
    context = result.context
    assert result.code == 0
    assert str(config) in context
    assert "/dev-docs:global-setup" in context


def test_normal_when_unit_exists(
    tmp_path: Path, run_hook: Callable[..., HookRun], free_port: Callable[[], int]
) -> None:
    """つながらなければ unit を起動し、切り離しては起動しない（正常系）。"""
    # 準備
    bin_dir, record = _fake_systemctl(tmp_path, "exit 0")
    env, args_file, _ = _unit_env(tmp_path, bin_dir, free_port())
    # 実行
    result = run_hook("session_start", EVENT, env)
    # 検証
    context = result.context
    assert result.code == 0
    assert record.read_text(encoding="utf-8").splitlines() == [
        f"--user cat {UNIT}",
        f"--user start --no-block {UNIT}",
    ]
    assert not args_file.exists()
    assert "/mcp" in context
    assert "再接続して" in context


def test_normal_when_unit_start_fails(
    tmp_path: Path, run_hook: Callable[..., HookRun], free_port: Callable[[], int]
) -> None:
    """unit の起動が失敗したら、理由を文脈に入れ、切り離しては起動しない（正常系）。"""
    # 準備
    bin_dir, _ = _fake_systemctl(
        tmp_path, '[ "$2" = "start" ] && { echo "Failed to start" >&2; exit 1; }\nexit 0'
    )
    env, args_file, _ = _unit_env(tmp_path, bin_dir, free_port())
    # 実行
    result = run_hook("session_start", EVENT, env)
    # 検証
    context = result.context
    assert result.code == 0
    assert UNIT in context
    assert "Failed to start" in context
    assert not args_file.exists()


def test_normal_when_unit_check_times_out(
    tmp_path: Path, run_hook: Callable[..., HookRun], free_port: Callable[[], int]
) -> None:
    """`systemctl --user cat` が打ち切られたら、理由を文脈に入れ、切り離しては起動しない（正常系）。"""
    # 準備（30 秒は打ち切りの既定値の 10 秒を超える値）
    bin_dir, record = _fake_systemctl(tmp_path, "exec sleep 30")
    env, args_file, _ = _unit_env(tmp_path, bin_dir, free_port())
    # 実行
    result = run_hook("session_start", EVENT, env)
    # 検証
    context = result.context
    assert result.code == 0
    assert UNIT in context
    assert "systemctl --user cat" in context
    assert "上限の 10 秒" in context
    assert "DEV_DOCS_HOOK_SYSTEMCTL_TIMEOUT_SEC" in context
    assert not any("start" in line for line in record.read_text(encoding="utf-8").splitlines())
    assert not args_file.exists()


def test_normal_when_timeout_env_out_of_range(
    tmp_path: Path,
    run_hook: Callable[..., HookRun],
    context_server: Callable[..., AbstractContextManager[ContextServer]],
    free_port: Callable[[], int],
) -> None:
    """範囲の外の環境変数は既定値で動作し、名前と範囲を文脈に入れる（正常系）。"""
    # 準備
    clone, args_file, pid_file = _clone_with_recorder(tmp_path)
    settings = tmp_path / "settings.yaml"
    settings.write_text(f'version: "1"\nclone: {clone}\n', encoding="utf-8")
    env = {
        "DEV_DOCS_CONFIG": str(settings),
        "DEV_DOCS_HOOK_CONNECT_TIMEOUT_SEC": "5",
        "DEV_DOCS_HOOK_SYSTEMCTL_TIMEOUT_SEC": "abc",
    }
    # 実行（1 回目は落ちているサーバー、2 回目は待ち受けているサーバー）
    down = run_hook("session_start", EVENT, {**env, "DEV_DOCS_PORT": str(free_port())})
    try:
        recorded = _wait_for(args_file)
    finally:
        with contextlib.suppress(OSError, ValueError):
            os.kill(int(_wait_for(pid_file)), signal.SIGTERM)
    args_file.unlink()
    with context_server() as server:
        listening = run_hook("session_start", EVENT, {**env, "DEV_DOCS_PORT": str(server.port)})
    # 検証
    guides = [
        "環境変数 DEV_DOCS_HOOK_CONNECT_TIMEOUT_SEC は、10〜30 の秒数で",
        "環境変数 DEV_DOCS_HOOK_SYSTEMCTL_TIMEOUT_SEC は、10〜30 の秒数で",
    ]
    assert down.code == 0
    assert recorded == "-m dev_docs serve"
    assert "再接続して" in down.context
    assert [guide for guide in guides if guide in down.context] == guides
    assert listening.code == 0
    assert [guide for guide in guides if guide in listening.context] == guides
    assert "再接続して" not in listening.context
    assert not args_file.exists()
