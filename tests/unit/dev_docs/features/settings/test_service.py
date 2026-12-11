from __future__ import annotations

import asyncio
import json
from collections.abc import Callable

import pytest

from dev_docs.features.settings.service import save_sources
from dev_docs.features.settings.types import SourceEntry
from dev_docs.integrations.project_index.client import ProjectIndexClient
from dev_docs.integrations.project_index.types import SettingsSourcesView
from dev_docs.shared.errors import ProjectIndexRejectedError, SettingsVersionConflictError
from dev_docs.shared.plain_value import PlainMapping, as_mapping, as_sequence

from ...conftest import FakeIndex, problem_json


def _save(
    fake_index: FakeIndex,
    make_client: Callable[..., ProjectIndexClient],
    entries: list[SourceEntry],
    expected_version: str | None = None,
) -> tuple[SettingsSourcesView, PlainMapping]:
    """保存を依頼し、返却された端末の設定と project-index へ送信した本文を返却する。"""
    view = asyncio.run(save_sources(make_client(), entries, expected_version=expected_version))
    put = next(request for request in fake_index.requests if request.method == "PUT")
    return view, as_mapping(json.loads(put.content))


def test_save_sources(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """行を送信し、状態を返却する（正常系）。"""
    # 準備
    # 保存した後の端末の設定の取得で返る行と状態
    fake_index.responses[("GET", "/settings/sources")] = (
        200,
        {
            "settingsPath": "/pi/settings.yaml",
            "sources": [
                {
                    "id": "a",
                    "config": ["/a/project-index.yaml"],
                    "enabled": True,
                    "scope": {"read": [], "write": None},
                    "outsideRead": True,
                    "status": "serving",
                    "errors": [],
                },
                {
                    "id": "b",
                    "config": ["/b/project-index.yaml"],
                    "enabled": False,
                    "scope": {"read": ["/b"], "write": None},
                    "outsideRead": True,
                    "status": "disabled",
                    "errors": [],
                },
            ],
            "version": "v2",
        },
    )
    entries = [
        SourceEntry.model_validate({"id": "a", "config": "/a/project-index.yaml"}),
        SourceEntry.model_validate(
            {"id": "b", "config": ["/b/project-index.yaml"], "scope": {"read": ["/b"]}}
        ),
    ]
    # 実行
    view, body = _save(fake_index, make_client, entries)
    # 検証
    sent = [as_mapping(row) for row in as_sequence(body["sources"])]
    assert len(sent) == 2
    assert sent[0]["config"] == ["/a/project-index.yaml"]
    assert sent[1]["scope"] == {"read": ["/b"]}
    assert [(state.id, state.status) for state in view.states] == [
        ("a", "serving"),
        ("b", "disabled"),
    ]


def test_save_sources_when_defaults(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """既定値と同じキーを送信しない（正常系）。"""
    # 準備
    entry = SourceEntry.model_validate(
        {
            "id": "a",
            "config": ["/a"],
            "enabled": True,
            "outside_read": True,
            "scope": {"read": []},
        }
    )
    # 実行
    _, body = _save(fake_index, make_client, [entry])
    # 検証
    assert body["sources"] == [{"id": "a", "config": ["/a"]}]


def test_save_sources_when_outside_read_false(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """outside_read: false を送信する（正常系）。"""
    # 準備
    entry = SourceEntry.model_validate({"id": "a", "config": ["/a"], "outside_read": False})
    # 実行
    _, body = _save(fake_index, make_client, [entry])
    # 検証
    assert as_mapping(as_sequence(body["sources"])[0])["outside_read"] is False


def test_save_sources_when_rejected(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """project-index が受け付けない（異常系）。"""
    # 準備
    fake_index.responses[("PUT", "/settings/sources")] = (
        422,
        {"errors": [{"path": "sources[0].config", "reason": "無い"}]},
    )
    entry = SourceEntry.model_validate({"id": "a", "config": ["/a"]})
    # 実行・検証
    with pytest.raises(ProjectIndexRejectedError):
        asyncio.run(save_sources(make_client(), [entry]))


def test_save_sources_when_expected_version(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """内容のバージョンを渡し、保存した後のバージョンを返す（正常系）。"""
    # 準備
    fake_index.responses[("GET", "/settings/sources")] = (
        200,
        {"settingsPath": "/pi/settings.yaml", "sources": [], "version": "v2"},
    )
    entry = SourceEntry.model_validate({"id": "a", "config": ["/a"]})
    # 実行
    view, body = _save(fake_index, make_client, [entry], expected_version="v1")
    # 検証
    assert body["expectedVersion"] == "v1"
    assert view.version == "v2"


def test_save_sources_when_version_conflict(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """内容のバージョンが違う（異常系）。"""
    # 準備
    fake_index.responses[("PUT", "/settings/sources")] = (
        409,
        problem_json(409, "SettingsVersionMismatchError", current="v2"),
    )
    entry = SourceEntry.model_validate({"id": "a", "config": ["/a"]})
    # 実行・検証
    with pytest.raises(
        SettingsVersionConflictError, match="端末の設定は他の書き換えで変わっています"
    ):
        asyncio.run(save_sources(make_client(), [entry], expected_version="v1"))


def test_save_sources_when_storage(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """読み書きの方法を送信する（正常系）。"""
    # 準備
    sample = SourceEntry.model_validate({"id": "sample", "config": ["/s"]})
    local = SourceEntry.model_validate(
        {"id": "local", "config": ["/l"], "storage": {"type": "disk"}}
    )
    # 実行
    _, body = _save(fake_index, make_client, [sample, local])
    # 検証
    sent = [as_mapping(row) for row in as_sequence(body["sources"])]
    assert "storage" not in sent[0]
    assert sent[1]["storage"] == {"type": "disk"}
