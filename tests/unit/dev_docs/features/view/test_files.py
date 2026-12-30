from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import TYPE_CHECKING

import httpx
import pytest

from dev_docs.features.settings.types import resolve_timeouts
from dev_docs.features.view.files import IMMUTABLE_CACHE, get_file
from dev_docs.integrations.project_index.client import ProjectIndexClient
from dev_docs.shared.errors import DocumentNotFoundError, ProjectIndexUnreachableError

from ...conftest import DEFAULT_TIMEOUTS, FakeIndex, config_json

if TYPE_CHECKING:
    from dev_docs.features.settings.types import TerminalConfig
    from dev_docs.main import Handlers


COMMIT = "0123456789abcdef0123456789abcdef01234567"
PNG = b"\x89PNG\r\n\x1a\nfig"


def _serve(fake_index: FakeIndex, *, git: bool = True) -> None:
    """偽物の project-index に配信元 sample と画像を配置する。"""
    fake_index.configs["sample"] = config_json("sample", git=git)
    fake_index.files[("sample", "docs/a.png", COMMIT)] = (PNG, "image/png")
    fake_index.files[("sample", "docs/a.png", "main")] = (PNG, "image/png")
    fake_index.refs_results = {
        "git": git,
        "defaultRef": "main" if git else "",
        "branches": [{"name": "main", "commit": COMMIT}] if git else [],
        "tags": [],
        "commits": [],
    }


def _refs_requests(fake_index: FakeIndex) -> list[str]:
    """偽物に届いたリビジョンの一覧の要求のパスを並べる。"""
    return [
        request.url.path for request in fake_index.requests if request.url.path.endswith("/refs")
    ]


def test_get_file_when_commit(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """40 桁の commit（正常系）。"""
    # 準備
    _serve(fake_index)
    # 実行
    image = asyncio.run(get_file(make_handlers(), "sample", "docs/a.png", ref=COMMIT))
    # 検証
    assert image.cache_control == IMMUTABLE_CACHE
    assert image.content == PNG
    assert image.media_type == "image/png"


def test_get_file_when_short_commit(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """短縮した commit（正常系）。"""
    # 準備
    _serve(fake_index)
    fake_index.files[("sample", "docs/a.png", COMMIT[:7])] = (PNG, "image/png")
    # 実行
    image = asyncio.run(get_file(make_handlers(), "sample", "docs/a.png", ref=COMMIT[:7]))
    # 検証
    assert image.cache_control == IMMUTABLE_CACHE


def test_get_file_when_hex_branch(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """16 進数の名前のブランチ（正常系）。"""
    # 準備
    _serve(fake_index)
    fake_index.refs_results = {
        "git": True,
        "defaultRef": "main",
        "branches": [{"name": "deadbee", "commit": COMMIT[:7]}],
        "tags": [],
        "commits": [],
    }
    fake_index.files[("sample", "docs/a.png", "deadbee")] = (PNG, "image/png")
    # 実行
    image = asyncio.run(get_file(make_handlers(), "sample", "docs/a.png", ref="deadbee"))
    # 検証
    assert image.cache_control == "no-cache"


def test_get_file_when_branch(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """ブランチの名前（正常系）。"""
    # 準備
    _serve(fake_index)
    # 実行
    image = asyncio.run(get_file(make_handlers(), "sample", "docs/a.png", ref="main"))
    # 検証
    assert image.cache_control == "no-cache"
    assert _refs_requests(fake_index) == []


def test_get_file_when_not_git(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """Git 管理外の配信元（正常系）。"""
    # 準備
    _serve(fake_index, git=False)
    # 実行
    image = asyncio.run(get_file(make_handlers(), "sample", "docs/a.png", ref=COMMIT))
    # 検証
    assert image.cache_control == "no-cache"


@pytest.mark.parametrize(
    "path",
    [
        pytest.param("docs/../../outside.txt", id="parent"),
        pytest.param("docs/./a.png", id="current"),
        pytest.param("docs//a.png", id="empty"),
    ],
)
def test_get_file_when_dot_segment(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers], path: str
) -> None:
    """配信元のフォルダの外を指すパス（異常系）。"""
    # 準備
    _serve(fake_index)
    handlers = make_handlers()
    # 実行・検証
    with pytest.raises(DocumentNotFoundError, match="docs/"):
        asyncio.run(get_file(handlers, "sample", path, ref=COMMIT))
    assert fake_index.requests == []


def test_get_file_when_total_timeout(
    fake_index: FakeIndex,
    make_handlers: Callable[..., Handlers],
    make_terminal_config: Callable[..., TerminalConfig],
) -> None:
    """制限時間を超える（異常系）。"""
    # 準備
    _serve(fake_index)
    terminal = make_terminal_config(
        timeouts=resolve_timeouts({"document": {"fetch_sec": 0.1}}, defaults=DEFAULT_TIMEOUTS)
    )

    async def handle(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.3)
        return fake_index.handle(request)

    client = ProjectIndexClient(
        "http://127.0.0.1:8786",
        timeout=60,
        write_timeout=90,
        close_timeout=10,
        transport=httpx.MockTransport(handle),
    )
    handlers = make_handlers(project_index=client, terminal=terminal)
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(get_file(handlers, "sample", "docs/a.png", ref="main"))
    # 検証
    assert caught.value.kind == "timeout"
