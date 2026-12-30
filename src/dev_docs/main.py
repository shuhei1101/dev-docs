"""`dev-docs serve`・`dev-docs migrate` の処理と部品の配線。"""

from __future__ import annotations

import argparse
import asyncio
import errno
import logging
import math
import os
import socket
import sys
import threading
from collections.abc import Mapping
from contextlib import closing
from dataclasses import dataclass
from datetime import UTC, datetime
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import TYPE_CHECKING

from dev_docs.features.convert.service import ConvertService
from dev_docs.features.lifecycle.control import RestartControl
from dev_docs.features.lifecycle.types import SERVE_ARGV
from dev_docs.features.prompt_doc.runtime import PromptSet, load_prompts, prompts_dir
from dev_docs.features.prompt_doc.types import PromptInvalidError
from dev_docs.features.settings.query import (
    config_path,
    listen_port,
    load_terminal_config,
    load_terminal_defaults,
)
from dev_docs.features.settings.types import (
    ProjectIndexTimeouts,
    TerminalConfig,
    TerminalConfigInvalidError,
)
from dev_docs.features.view.columns import COLUMNS_DIR, ColumnSettings
from dev_docs.features.view.document_lists import DOCUMENT_LIST_CACHE_SIZE, DocumentListCache
from dev_docs.integrations.project_index.client import ProjectIndexClient
from dev_docs.integrations.project_index.types import SettingsSourcesView
from dev_docs.server.mcp.result import mcp_prompt_ids
from dev_docs.shared.errors import ProjectIndexUnreachableError
from dev_docs.shared.plain_value import PlainDict, PlainMapping, mapping_of, text_of

if TYPE_CHECKING:
    from dev_docs.features.migrate.types import SourcesPort

EXIT_CONFIG_INVALID = 2
EXIT_PORT_IN_USE = 3
EXIT_PROMPT_INVALID = 4
LOG_FILE = "dev-docs.log"
LOG_MAX_BYTES = 5_000_000
LOG_BACKUPS = 3
LOG_FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"
BIND_ERRORS = (errno.EADDRINUSE, errno.EACCES)
PROJECT_INDEX_PORT_ENV = "PROJECT_INDEX_PORT"
START_GUIDE = "project-index を起動してから、再読み込みしてください。"

logger = logging.getLogger(__name__)


class PortInUseError(OSError):
    """待ち受けのアドレスとポートで待ち受けられないことを表す。"""

    def __init__(self, bind: str, port: int) -> None:
        super().__init__(f"{bind}:{port} は使用中です")
        self.bind = bind
        self.port = port


@dataclass(frozen=True)
class Handlers:
    """入口（画面・MCP）が使用する部品を 1 回だけ作ってまとめたもの。"""

    terminal: TerminalConfig
    project_index: ProjectIndexClient
    converter: ConvertService
    columns: ColumnSettings
    restart: RestartControl
    prompts: PromptSet
    # 配信元と commit の組ごとの文書の一覧（プロセスのメモリーに持ち、再起動で消える）
    document_lists: DocumentListCache


def _setup_logging(log_dir: Path) -> list[logging.Handler]:
    """ログを標準エラーと `{log_dir}/dev-docs.log` に書き込む設定にし、追加したハンドラを返却する。"""
    log_dir.mkdir(parents=True, exist_ok=True)
    formatter = logging.Formatter(LOG_FORMAT)
    handlers: list[logging.Handler] = [
        logging.StreamHandler(sys.stderr),
        RotatingFileHandler(
            log_dir / LOG_FILE, maxBytes=LOG_MAX_BYTES, backupCount=LOG_BACKUPS, encoding="utf-8"
        ),
    ]
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    for handler in handlers:
        handler.setFormatter(formatter)
        root.addHandler(handler)
    return handlers


def _close_logging(log_handlers: list[logging.Handler]) -> None:
    """追加したログのハンドラを除去して閉じる。"""
    root = logging.getLogger()
    for handler in log_handlers:
        root.removeHandler(handler)
        handler.close()


def _report_invalid(error: TerminalConfigInvalidError) -> None:
    """端末の設定の違反を、標準エラーに 1 行ずつ出す。"""
    if error.violations:
        for violation in error.violations:
            print(f"{error.file}: {violation.path}: {violation.rule}", file=sys.stderr)
    else:
        print(error.message, file=sys.stderr)


def _report_port(bind: str, port: int) -> None:
    """ポートが使用中のことを、ポートを持っているプロセスの pid とともに標準エラーに出す。"""
    pid = find_port_owner(bind, port)
    owner = f"pid {pid}" if pid is not None else "pid を取れませんでした"
    print(
        f"{bind}:{port} は使用中です（{owner}）。DEV_DOCS_PORT で別のポートを指定できます",
        file=sys.stderr,
    )


def run_serve(args: argparse.Namespace) -> int:
    """端末の設定を読み込み、部品を配線して待ち受け、停止の合図まで動く。"""
    import uvicorn

    from dev_docs.server.app import build_app

    try:
        terminal = load_terminal_config(config_path(os.environ))
        port = listen_port(terminal, os.environ)
    except TerminalConfigInvalidError as error:
        _report_invalid(error)
        return EXIT_CONFIG_INVALID
    log_handlers = _setup_logging(terminal.log_dir)
    try:
        try:
            check_port(terminal.bind, port)
        except PortInUseError:
            _report_port(terminal.bind, port)
            return EXIT_PORT_IN_USE
        try:
            handlers = build_handlers(terminal)
        except PromptInvalidError as error:
            for problem in error.problems:
                print(problem.line(), file=sys.stderr, flush=True)
            return EXIT_PROMPT_INVALID
        app = build_app(handlers, mdmark_version=terminal.mdmark_version)
        print(f"http://{terminal.bind}:{port}/", flush=True)
        if terminal.leftover_sources:
            logger.warning(
                "端末の設定に前のバージョンの sources が残っている（%s）。project-index の端末の設定へ追加してください",
                "・".join(terminal.leftover_sources),
            )
        announce_sources(terminal)
        server = uvicorn.Server(
            uvicorn.Config(
                app,
                host=terminal.bind,
                port=port,
                log_config=None,
                # 処理中の要求を待つ上限（uvicorn は整数の秒数を受ける）
                timeout_graceful_shutdown=math.ceil(terminal.timeouts.shutdown.wait_sec),
            )
        )
        handlers.restart.attach(server)
        try:
            server.run()
        except SystemExit:
            # uvicorn は待ち受けの前の失敗（ポート・lifespan）で sys.exit で抜ける。
            # ポートが使用中のときだけ下で使用中を出し、それ以外の失敗はそのまま送出する
            if server.started or not _port_in_use(terminal.bind, port):
                raise
        if not server.started:
            # 確認した後に他のプロセスがポートを取った
            _report_port(terminal.bind, port)
            return EXIT_PORT_IN_USE
        # 再起動を要求されて止まったときは、同じプロセスを `serve` で置き換える
        if handlers.restart.requested:
            _close_logging(log_handlers)
            os.execv(sys.executable, [sys.executable, *SERVE_ARGV])
        return 0
    finally:
        _close_logging(log_handlers)


def announce_sources(terminal: TerminalConfig) -> threading.Thread:
    """待ち受けの後に project-index の配信元の状態を問い合わせ、配信中の配信元か、つながらないことを通知する。"""

    async def ask() -> None:
        client = ProjectIndexClient(
            terminal.project_index,
            timeout=terminal.timeouts.project_index.read_sec,
            write_timeout=terminal.timeouts.project_index.write_sec,
            close_timeout=terminal.timeouts.project_index.close_sec,
        )
        try:
            for state in await client.list_sources():
                if state.status == "serving":
                    print(state.id, flush=True)
                elif state.status == "loading":
                    print(f"{state.id}（読み込み中）", flush=True)
        finally:
            await client.aclose()

    def work() -> None:
        try:
            asyncio.run(ask())
        except ProjectIndexUnreachableError as error:
            print(f"{error.message}\n{START_GUIDE}", file=sys.stderr, flush=True)
            logger.error(  # noqa: TRY400 つながらないことだけを記録し、スタックトレースは要らない
                "project-index につながらない（%s・%s）", error.address, error.reason
            )
        except Exception:
            logger.exception("配信元の通知に失敗した")

    thread = threading.Thread(target=work, name="dev-docs-announce", daemon=True)
    thread.start()
    return thread


def _port_in_use(bind: str, port: int) -> bool:
    """待ち受けのアドレスとポートが使用中かを、ポートの確認で返却する。"""
    try:
        check_port(bind, port)
    except PortInUseError:
        return True
    return False


def check_port(bind: str, port: int) -> None:
    """待ち受けのアドレスとポートで待ち受けられるかを、一度 bind して確認する。"""
    with closing(socket.socket(socket.AF_INET, socket.SOCK_STREAM)) as sock:
        # uvicorn と同じく SO_REUSEADDR を付け、閉じたばかりの接続が残るポートは使用中にしない
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind((bind, port))
        except OSError as error:
            if error.errno in BIND_ERRORS:
                raise PortInUseError(bind, port) from error
            raise


# `/proc/net/tcp` の 1 行のうち、inode の列の位置（0 始まり）
TCP_INODE_FIELD = 9


def _ipv4_addresses(bind: str) -> set[str] | None:
    """全てのアドレスと待ち受けのアドレスを、/proc の表記（ホストのバイト順の 16 進）で返却する。"""
    try:
        packed = socket.inet_aton(bind)
    except OSError:
        # IPv4 のアドレスでない（ホスト名の）ときは、アドレスで絞らずポートだけで探す
        return None
    return {"00000000", packed[::-1].hex().upper()}


def _listen_inode(bind: str, port: int, proc: Path) -> str | None:
    """`/proc/net/tcp`（IPv6 は `tcp6`）から、待ち受けのアドレスとポートで LISTEN している行の inode を返却する。"""
    ipv6 = ":" in bind
    table = proc / "net" / ("tcp6" if ipv6 else "tcp")
    try:
        lines = table.read_text(encoding="ascii").splitlines()[1:]
    except OSError:
        return None
    addresses = None if ipv6 else _ipv4_addresses(bind)
    for line in lines:
        fields = line.split()
        if len(fields) <= TCP_INODE_FIELD:
            continue
        address, _, port_hex = fields[1].partition(":")
        # LISTEN（0A）で、ポートと待ち受けのアドレスが合う行だけ
        if fields[3] != "0A" or int(port_hex, 16) != port:
            continue
        if addresses is not None and address not in addresses:
            continue
        return fields[TCP_INODE_FIELD]
    return None


def find_port_owner(bind: str, port: int, *, proc: Path = Path("/proc")) -> int | None:
    """待ち受けのアドレスとポートで LISTEN しているプロセスの pid を `/proc` から探す（取れなければ `None`）。"""
    inode = _listen_inode(bind, port, proc)
    if inode is None:
        return None
    target = f"socket:[{inode}]"
    try:
        entries = list(proc.iterdir())
    except OSError:
        return None
    for entry in entries:
        if not entry.name.isdigit():
            continue
        try:
            fds = list((entry / "fd").iterdir())
        except OSError:
            # 権限が無い・終わったプロセスは飛ばす
            continue
        for fd in fds:
            try:
                if os.readlink(fd) == target:
                    return int(entry.name)
            except OSError:
                continue
    return None


def build_handlers(terminal: TerminalConfig) -> Handlers:
    """端末の設定から部品を 1 回だけ作り、配線済みの関数にする（project-index にはまだ問い合わせない）。"""
    # プロンプトの YAML が違反するときは、state_dir を作る前に止める
    prompts = load_prompts(prompts_dir(os.environ), required=mcp_prompt_ids())
    state_dir = terminal.state_dir
    state_dir.mkdir(parents=True, exist_ok=True)
    return Handlers(
        terminal=terminal,
        project_index=ProjectIndexClient(
            terminal.project_index,
            timeout=terminal.timeouts.project_index.read_sec,
            write_timeout=terminal.timeouts.project_index.write_sec,
            close_timeout=terminal.timeouts.project_index.close_sec,
        ),
        converter=ConvertService(),
        columns=ColumnSettings(state_dir / COLUMNS_DIR),
        restart=RestartControl(),
        prompts=prompts,
        document_lists=DocumentListCache(max_entries=DOCUMENT_LIST_CACHE_SIZE),
    )


def _project_index_address(given: str | None, env: Mapping[str, str], *, default: str) -> str:
    """`--project-index`、`PROJECT_INDEX_PORT`、既定値のファイルの順に、始めにあるものから接続先を決める。"""
    if given:
        return given
    port = text_of(env, PROJECT_INDEX_PORT_ENV)
    return f"http://127.0.0.1:{port}" if port else default


def _read_timeout_of(data: PlainMapping, *, default: float) -> float:
    """移し替えの対象の設定から、project-index の応答を待つ上限を決める（数値でなければ既定値）。"""
    value = mapping_of(mapping_of(data.get("timeouts")).get("project_index")).get("read_sec")
    # 移し替えの対象は検証の前の設定のため、数値でない値は使用しない（真偽値も数値として扱わない）
    if isinstance(value, int | float) and not isinstance(value, bool):
        return float(value)
    return default


def _sources_port(address: str, *, timeouts: ProjectIndexTimeouts) -> SourcesPort:
    """取得・保存を呼ぶたびに 1 回の `asyncio.run` で project-index の呼び出しを作って閉じる API を返却する。"""
    # 移し替えの型は起動の定数を参照するため、呼ぶときに読み込む
    from dev_docs.features.migrate.types import SourcesPort

    def fetch() -> SettingsSourcesView:
        async def run() -> SettingsSourcesView:
            client = ProjectIndexClient(
                address,
                timeout=timeouts.read_sec,
                write_timeout=timeouts.write_sec,
                close_timeout=timeouts.close_sec,
            )
            try:
                return await client.settings_sources()
            finally:
                await client.aclose()

        return asyncio.run(run())

    def save(rows: list[PlainDict], expected_version: str | None) -> None:
        async def run() -> None:
            client = ProjectIndexClient(
                address,
                timeout=timeouts.read_sec,
                write_timeout=timeouts.write_sec,
                close_timeout=timeouts.close_sec,
            )
            try:
                await client.save_settings_sources(rows, expected_version=expected_version)
            finally:
                await client.aclose()

        asyncio.run(run())

    return SourcesPort(fetch=fetch, save=save)


def run_migrate(args: argparse.Namespace) -> int:
    """`dev-docs migrate` の解析結果で対象を決め、適用する手順を表示するか適用する。"""
    from dev_docs.features.migrate.service import apply_migration, plan_migration, resolve_target
    from dev_docs.features.migrate.types import MigrationError

    try:
        defaults = load_terminal_defaults()
    except TerminalConfigInvalidError as error:
        _report_invalid(error)
        return EXIT_CONFIG_INVALID
    address = _project_index_address(args.project_index, os.environ, default=defaults.project_index)
    try:
        target = resolve_target(env=os.environ)
        data, steps = plan_migration(target)
        # 手順を表示するだけで、書き換えない
        if args.plan:
            for step in steps:
                suffix = " [destructive]" if step.destructive else ""
                print(f"{step.version}: {step.description}{suffix}")
            return 0
        # `--record` は手順を当てず、バージョンだけを書き換える
        if args.record:
            outcome = apply_migration(
                target,
                data,
                [],
                allow_destructive=False,
                sources_port=None,
                project_index=address,
                defaults=defaults.timeouts,
                now=datetime.now(UTC),
            )
            print(
                f"{target.file} の version を {target.current} にしました（バックアップ: {outcome.backup}）"
            )
            return 0
        if not steps:
            print(f"移し替えは要りません（version {target.current}）")
            return 0
        exports = any(step.op == "export_sources" for step in steps)
        index_timeouts = defaults.timeouts.project_index
        timeouts = ProjectIndexTimeouts(
            read_sec=_read_timeout_of(data, default=index_timeouts.read_sec),
            write_sec=index_timeouts.write_sec,
            close_sec=index_timeouts.close_sec,
        )
        outcome = apply_migration(
            target,
            data,
            steps,
            allow_destructive=args.allow_destructive,
            sources_port=_sources_port(address, timeouts=timeouts) if exports else None,
            project_index=address,
            defaults=defaults.timeouts,
            now=datetime.now(UTC),
        )
        print(
            f"{target.file} を version {target.current} に移し替えました（バックアップ: {outcome.backup}）"
        )
        for kept in outcome.kept:
            print(f"{kept}: project-index に同じ id の別の行があるため移しませんでした")
        for config in outcome.unresolved:
            print(f"{config}: 配信元の ID を求められないため移しませんでした")
        return 0
    except MigrationError as error:
        print(str(error), file=sys.stderr)
        return error.exit_code
