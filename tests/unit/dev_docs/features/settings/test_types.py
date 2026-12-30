from __future__ import annotations

import pytest

from dev_docs.features.settings.types import resolve_timeouts
from dev_docs.shared.plain_value import PlainDict

from ...conftest import DEFAULT_TIMEOUTS


def test_resolve_timeouts() -> None:
    """指定が無ければ既定値にする（正常系）。"""
    # 実行
    result = resolve_timeouts({}, defaults=DEFAULT_TIMEOUTS)
    # 検証
    assert result.model_dump() == {
        "project_index": {"read_sec": 60.0, "write_sec": 90.0, "close_sec": 10.0},
        "document": {"fetch_sec": 60.0},
        "update": {"command_sec": 600.0},
        "shutdown": {"wait_sec": 150.0},
        "screen": {"api_sec": 150.0, "mdmark_sec": 15.0},
    }


@pytest.mark.parametrize(
    ("value", "inner", "outer"),
    [
        pytest.param({"document": {"fetch_sec": 100}}, (60, 90, 100), 160, id="document"),
        pytest.param({"project_index": {"write_sec": 200}}, (60, 200, 60), 260, id="write"),
    ],
)
def test_resolve_timeouts_when_inner_changed(
    value: PlainDict, inner: tuple[float, float, float], outer: float
) -> None:
    """内側の値から外側の値を計算する（正常系）。"""
    # 実行
    result = resolve_timeouts(value, defaults=DEFAULT_TIMEOUTS)
    # 検証
    index = result.project_index
    assert (index.read_sec, index.write_sec, result.document.fetch_sec) == inner
    assert result.shutdown.wait_sec == outer
    assert result.screen.api_sec == outer


def test_resolve_timeouts_when_outer_given() -> None:
    """指定した外側の値を使用する（正常系）。"""
    # 実行
    result = resolve_timeouts({"shutdown": {"wait_sec": 90}}, defaults=DEFAULT_TIMEOUTS)
    # 検証
    assert result.shutdown.wait_sec == 90
    assert result.screen.api_sec == 150


def test_resolve_timeouts_when_update_changed() -> None:
    """更新のコマンドの上限を外側の値に含めない（正常系）。"""
    # 実行
    result = resolve_timeouts({"update": {"command_sec": 780}}, defaults=DEFAULT_TIMEOUTS)
    # 検証
    assert result.update.command_sec == 780
    assert result.shutdown.wait_sec == 150
    assert result.screen.api_sec == 150


def test_resolve_timeouts_when_close_changed() -> None:
    """終了時に残る通信の上限を外側の値に含めない（正常系）。"""
    # 実行
    result = resolve_timeouts({"project_index": {"close_sec": 30}}, defaults=DEFAULT_TIMEOUTS)
    # 検証
    assert result.project_index.close_sec == 30
    assert result.shutdown.wait_sec == 150
    assert result.screen.api_sec == 150
