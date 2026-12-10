from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING

from fastapi import FastAPI
from fastapi.testclient import TestClient

from dev_docs.features.metadata.route import build_metadata_router
from dev_docs.server.error_handlers import register_error_handlers
from dev_docs.shared.plain_value import PlainDict

from ...conftest import FakeIndex, config_json

if TYPE_CHECKING:
    from dev_docs.main import Handlers


COMMIT_BODY = {
    "edits": [
        {
            "key": "tags:n1:update",
            "kind": "tags",
            "op": "update",
            "docId": "n1",
            "docKind": "note",
            "expectedVersion": "c3d4e5",
            "docPath": "notes/n1.yaml",
            "values": {"tags": ["topic:a"]},
        }
    ],
    "message": "タグを修正する",
    "baseCommit": "0a1b2c3",
}
REFS: PlainDict = {
    "git": True,
    "defaultRef": "develop",
    "branches": [{"name": "develop", "commit": "0a1b2c3"}],
    "tags": [],
    "commits": [],
}


def _client(make_handlers: Callable[..., Handlers]) -> TestClient:
    """メタデータのルートと例外のハンドラを持つアプリの TestClient を作る。"""
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(build_metadata_router(make_handlers()))
    return TestClient(app)


def test_build_metadata_router_when_metadata(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """メタデータの取得（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json(
        documents=[{"id": "note", "paths": ["notes/*.yaml"], "alias_type": "doc"}]
    )
    fake_index.refs_results = REFS
    fake_index.docs["sample"] = {"0a1b2c3": []}
    # 実行
    response = _client(make_handlers).get("/_api/sources/sample/metadata")
    # 検証
    body = response.json()
    assert response.status_code == 200
    assert [kind["id"] for kind in body["kinds"]] == [
        "terms",
        "aliases",
        "tags",
        "rules",
        "config",
        "files",
    ]
    assert {"canAdd", "canDelete", "createKind"} <= set(body["kinds"][0])


def test_build_metadata_router_when_cross_origin(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """別のオリジン（異常系）。"""
    # 準備
    client = _client(make_handlers)
    # 実行
    response = client.post(
        "/_api/sources/sample/commits",
        json=COMMIT_BODY,
        headers={"Origin": "http://127.0.0.1:9999"},
    )
    # 検証
    assert response.status_code == 403
    assert fake_index.requests == []


def test_build_metadata_router_when_ref(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """リビジョンを指定した取得（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json(
        documents=[{"id": "note", "paths": ["notes/*.yaml"], "alias_type": "doc"}]
    )
    fake_index.refs_results = REFS
    fake_index.docs["sample"] = {"0a1b2c3": []}
    # 実行
    response = _client(make_handlers).get("/_api/sources/sample/metadata?ref=0a1b2c3")
    # 検証
    assert response.status_code == 200
    assert response.json()["baseCommit"] == "0a1b2c3"
    docs_request = next(
        item for item in fake_index.requests if item.url.path == "/sources/sample/docs"
    )
    assert docs_request.url.params.get("ref") == "0a1b2c3"
