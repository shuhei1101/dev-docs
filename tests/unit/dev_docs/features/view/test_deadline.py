from __future__ import annotations

import asyncio
import time
from types import SimpleNamespace
from typing import TYPE_CHECKING, cast

import pytest

from dev_docs.features.settings.types import resolve_timeouts
from dev_docs.features.view.deadline import fetch_deadline
from dev_docs.shared.errors import ProjectIndexUnreachableError

from ...conftest import DEFAULT_TIMEOUTS

if TYPE_CHECKING:
    from dev_docs.main import Handlers

ADDRESS = "http://127.0.0.1:8786"
READ_REASON = "待つ上限の 60 秒を超えました。timeouts.project_index.read_sec"


def _handlers(fetch_sec: float) -> Handlers:
    """文書の取得の制限時間と project-index のアドレスのみを持つ偽物を作る。"""
    timeouts = resolve_timeouts({"document": {"fetch_sec": fetch_sec}}, defaults=DEFAULT_TIMEOUTS)
    return cast(
        "Handlers",
        SimpleNamespace(
            terminal=SimpleNamespace(timeouts=timeouts),
            project_index=SimpleNamespace(address=ADDRESS),
        ),
    )


def _read_timeout() -> ProjectIndexUnreachableError:
    """問い合わせごとの制限時間を超えた例外を作る。"""
    return ProjectIndexUnreachableError(address=ADDRESS, reason=READ_REASON, kind="timeout")


def test_fetch_deadline() -> None:
    """制限時間の中で終わる（正常系）。"""
    # 準備
    finished: list[bool] = []

    async def run() -> None:
        async with fetch_deadline(_handlers(5)):
            finished.append(True)

    # 実行
    asyncio.run(run())
    # 検証
    assert finished == [True]


def test_fetch_deadline_when_expired() -> None:
    """制限時間を超える（異常系）。"""
    # 準備
    cancelled: list[bool] = []

    async def wait() -> None:
        try:
            await asyncio.sleep(5)
        except asyncio.CancelledError:
            cancelled.append(True)
            raise

    async def run() -> None:
        async with fetch_deadline(_handlers(0.1)):
            await wait()

    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(run())
    # 検証
    assert caught.value.kind == "timeout"
    assert caught.value.address == ADDRESS
    assert caught.value.reason == (
        "待つ上限の 0.1 秒を超えました。"
        "上限は、端末の設定の timeouts.document.fetch_sec で変更できます。"
    )
    assert cancelled == [True]


def test_fetch_deadline_when_inner_expires_together() -> None:
    """問い合わせの打ち切りが同時に発生する（異常系）。"""

    # 準備
    async def run() -> None:
        async with fetch_deadline(_handlers(0.1)):
            # 打ち切りの合図が届く前に、打ち切りの時刻を過ぎさせる
            time.sleep(0.15)  # noqa: ASYNC251
            raise _read_timeout()

    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(run())
    # 検証
    assert "timeouts.document.fetch_sec" in caught.value.reason
    assert "timeouts.project_index.read_sec" not in caught.value.reason


def test_fetch_deadline_when_inner_expires_first() -> None:
    """問い合わせの打ち切りが先に発生する（異常系）。"""
    # 準備
    error = _read_timeout()

    async def run() -> None:
        async with fetch_deadline(_handlers(5)):
            raise error

    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        asyncio.run(run())
    # 検証
    assert caught.value is error
