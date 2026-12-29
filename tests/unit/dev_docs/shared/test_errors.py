from __future__ import annotations

import pytest

from dev_docs.shared.errors import (
    CrossOriginError,
    FileTooLargeError,
    ProjectIndexUnreachableError,
    SourceNotServedError,
    Violation,
    timeout_reason,
    timeout_setting_guide,
)


def test_dev_docs_error_details() -> None:
    """追加のプロパティを辞書にする（正常系）。"""
    # 準備
    error = SourceNotServedError(
        violations=[Violation(path="documents[0].paths", rule="必須のキーが無い")],
        disabled=False,
    )
    # 実行
    result = error.details()
    # 検証
    assert result == {
        "violations": [
            {
                "path": "documents[0].paths",
                "rule": "必須のキーが無い",
                "fix": "",
                "index": None,
                "doc": None,
            }
        ],
        "disabled": False,
    }


def test_dev_docs_error_details_when_no_extra() -> None:
    """追加のプロパティが無い（正常系）。"""
    # 準備
    error = CrossOriginError(message="…")
    # 実行
    result = error.details()
    # 検証
    assert result == {}


def test_project_index_unreachable_error() -> None:
    """つながらないときの本文と詳細（正常系）。"""
    # 準備
    error = ProjectIndexUnreachableError(
        address="http://127.0.0.1:8786", reason="接続を拒否されました（Connection refused）"
    )
    # 実行
    details = error.details()
    # 検証
    assert error.message == (
        "project-index（http://127.0.0.1:8786）に接続できませんでした。"
        "接続を拒否されました（Connection refused）"
    )
    assert details == {
        "address": "http://127.0.0.1:8786",
        "reason": "接続を拒否されました（Connection refused）",
        "kind": "unreachable",
    }
    assert error.status == 503


def test_project_index_unreachable_error_when_unsupported() -> None:
    """経路を持たない project-index（正常系）。"""
    # 準備
    error = ProjectIndexUnreachableError(
        address="http://127.0.0.1:8786",
        reason="GET /sources/sample/files/a.png",
        kind="unsupported",
    )
    # 実行
    status = error.status
    # 検証
    assert error.message == (
        "project-index（http://127.0.0.1:8786）がこの要求の経路を持ちません。"
        "GET /sources/sample/files/a.png"
    )
    assert error.next_steps == ["project-index を更新してから、再読み込みしてください。"]
    assert status == 503


def test_project_index_unreachable_error_when_loading() -> None:
    """配信元を読み込み中の本文（正常系）。"""
    # 準備
    reason = "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）"
    error = ProjectIndexUnreachableError(
        address="http://127.0.0.1:8786", reason=reason, kind="loading", outcome_unknown=True
    )
    # 実行
    details = error.details()
    # 検証
    assert error.message == (
        "project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。"
    )
    assert error.next_steps == []
    assert error.status == 503
    assert details == {"address": "http://127.0.0.1:8786", "reason": reason, "kind": "loading"}


def test_file_too_large_error() -> None:
    """大きさの上限を超えるファイル（正常系）。"""
    # 準備
    error = FileTooLargeError(message="大きすぎます", limit_bytes=1024, size_bytes=2048)
    # 実行
    details = error.details()
    # 検証
    assert details == {"limit_bytes": 1024, "size_bytes": 2048}
    assert error.status == 422


@pytest.mark.parametrize(
    ("limit", "expected"),
    [
        pytest.param(
            60.0,
            "待つ上限の 60 秒を超えました。"
            "上限は、端末の設定の timeouts.document.fetch_sec で変更できます。",
            id="integer",
        ),
        pytest.param(
            0.2,
            "待つ上限の 0.2 秒を超えました。"
            "上限は、端末の設定の timeouts.document.fetch_sec で変更できます。",
            id="decimal",
        ),
    ],
)
def test_timeout_reason(limit: float, expected: str) -> None:
    """秒数と設定のキーを含める（正常系）。"""
    # 実行
    result = timeout_reason(limit, "timeouts.document.fetch_sec")
    # 検証
    assert result == expected


def test_timeout_setting_guide() -> None:
    """設定のキーを案内する（正常系）。"""
    # 実行
    result = timeout_setting_guide("timeouts.project_index.write_sec")
    # 検証
    assert result == "上限は、端末の設定の timeouts.project_index.write_sec で変更できます。"
