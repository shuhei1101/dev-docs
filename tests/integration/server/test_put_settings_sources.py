from __future__ import annotations

from collections.abc import Callable
from typing import cast

from dev_docs.shared.plain_value import PlainDict, PlainValue, as_mapping, as_sequence

from .conftest import (
    SOURCE_LOADING_ANSWER,
    IndexSource,
    MockIndex,
    RealIndex,
    ServerEnv,
    materialize,
    sample_docs,
)

ORIGIN = {"Origin": "http://127.0.0.1:8781"}
SAMPLE_ROW: PlainDict = {
    "id": "sample",
    "config": ["/repo/sample/project-index.yaml"],
    "scope": {"read": ["/repo/**"]},
}
EXTRA_ROW: PlainDict = {"id": "extra", "config": ["/repo/extra/project-index.yaml"]}


def _two_sources(index: RealIndex) -> tuple[PlainDict, PlainDict]:
    """sample を端末の設定の行に並べ、extra は配信元の設定だけを用意して、2 つの行を返却する。"""
    index.serve("sample", IndexSource(docs={None: sample_docs()}))
    extra = materialize(index.root / "sources", "extra", IndexSource(docs={None: sample_docs()}))
    sample_row = dict(index.rows[0])
    return sample_row, {"id": "extra", "config": [str(extra)], "scope": sample_row["scope"]}


def _version(env: ServerEnv) -> str:
    """画面の API の端末の設定の取得が返却する、今の内容のバージョン。"""
    version: str = env.client.get("/_api/settings/sources").json()["version"]
    return version


def _ids(index: RealIndex) -> list[PlainValue]:
    """project-index の端末の設定のファイルの行の ID の並び。"""
    return [item.get("id") for item in index.file_rows()]


def test_normal(real_index: RealIndex, make_server: Callable[..., ServerEnv]) -> None:
    """配信元を追加して保存し、再起動せずに配信する（正常系）。"""
    # 準備
    sample_row, extra_row = _two_sources(real_index)
    env = make_server(real_index)
    # 実行
    response = env.client.put(
        "/_api/settings/sources",
        json={
            "expectedVersion": _version(env),
            "sources": [sample_row, {**extra_row, "config": as_sequence(extra_row["config"])[0]}],
        },
        headers=ORIGIN,
    )
    docs = env.client.get("/_api/sources/extra/docs")
    current = env.client.get("/_api/settings/sources")
    # 検証
    saved = real_index.file_rows()
    assert response.status_code == 200
    assert [(item["id"], item["status"]) for item in response.json()["sources"]] == [
        ("sample", "serving"),
        ("extra", "serving"),
    ]
    assert [item["id"] for item in saved] == ["sample", "extra"]
    assert saved[0]["config"] == sample_row["config"]
    assert saved[1]["config"] == extra_row["config"]
    assert docs.status_code == 200
    assert response.json()["version"] == current.json()["version"]


def test_normal_when_source_disabled(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """enabled: false で保存し、配信を止める（正常系）。"""
    # 準備
    sample_row, extra_row = _two_sources(real_index)
    real_index.rows.append(dict(extra_row))
    env = make_server(real_index)
    # 実行
    response = env.client.put(
        "/_api/settings/sources",
        json={
            "expectedVersion": _version(env),
            "sources": [sample_row, {**extra_row, "enabled": False}],
        },
        headers=ORIGIN,
    )
    extra = env.client.get("/_api/sources/extra/docs")
    sample = env.client.get("/_api/sources/sample/docs")
    # 検証
    saved = real_index.file_rows()
    statuses = {item["id"]: item["status"] for item in response.json()["sources"]}
    assert statuses["extra"] == "disabled"
    assert saved[1]["enabled"] is False
    assert extra.status_code == 404
    assert sample.status_code == 200


def test_normal_when_source_deleted(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """行を除いて保存し、配信元のフォルダは残す（正常系）。"""
    # 準備
    sample_row, extra_row = _two_sources(real_index)
    real_index.rows.append(dict(extra_row))
    folder = real_index.root / "sources" / "extra"
    before = (folder / "project-index.yaml").read_text(encoding="utf-8")
    env = make_server(real_index)
    # 実行
    response = env.client.put(
        "/_api/settings/sources",
        json={"expectedVersion": _version(env), "sources": [sample_row]},
        headers=ORIGIN,
    )
    extra = env.client.get("/_api/sources/extra/docs")
    # 検証
    assert response.status_code == 200
    assert _ids(real_index) == ["sample"]
    assert (folder / "project-index.yaml").read_text(encoding="utf-8") == before
    assert extra.status_code == 404


def test_normal_when_added_source_invalid(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """端末の設定は保存し、再読み込みの検証で除外した配信元を not_served で返却する（正常系）。"""
    # 準備
    sample_row, _ = _two_sources(real_index)
    broken = materialize(
        real_index.root / "sources",
        "broken",
        IndexSource(errors=[{"path": "documents[0].paths", "reason": "必須のキーが無い"}]),
    )
    broken_row = {"id": "broken", "config": [str(broken)], "scope": sample_row["scope"]}
    env = make_server(real_index)
    # 実行
    response = env.client.put(
        "/_api/settings/sources",
        json={"expectedVersion": _version(env), "sources": [sample_row, broken_row]},
        headers=ORIGIN,
    )
    broken_docs = env.client.get("/_api/sources/broken/docs")
    sample = env.client.get("/_api/sources/sample/docs")
    # 検証
    statuses = {item["id"]: item for item in response.json()["sources"]}
    assert response.status_code == 200
    assert statuses["broken"]["status"] == "not_served"
    assert [error["path"] for error in statuses["broken"]["errors"]] == ["documents[0].paths"]
    assert _ids(real_index) == ["sample", "broken"]
    assert broken_docs.status_code == 404
    assert sample.status_code == 200


def test_error_when_cross_origin(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """画面と別のオリジンからの保存を断る（異常系）。"""
    # 準備
    sample_row, _ = _two_sources(real_index)
    env = make_server(real_index)
    before = real_index.file_rows()
    body = {"sources": [sample_row]}
    # 実行
    other = env.client.put(
        "/_api/settings/sources", json=body, headers={"Origin": "http://127.0.0.1:9999"}
    )
    cross_site = env.client.put(
        "/_api/settings/sources", json=body, headers={"Sec-Fetch-Site": "cross-site"}
    )
    sample = env.client.get("/_api/sources/sample/docs")
    # 検証
    assert other.status_code == 403
    assert cross_site.status_code == 403
    assert real_index.file_rows() == before
    assert sample.status_code == 200


def test_error_when_body_invalid(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """型の合わない本文を project-index へ送信せずに断り、違反を全て返却する（異常系）。"""
    # 準備
    sample_row, _ = _two_sources(real_index)
    env = make_server(real_index)
    before = real_index.file_rows()
    # 実行
    response = env.client.put(
        "/_api/settings/sources",
        json={"sources": [sample_row, {"id": "extra", "enabled": "maybe"}]},
        headers=ORIGIN,
    )
    sample = env.client.get("/_api/sources/sample/docs")
    # 検証
    assert response.status_code == 400
    assert {error["path"] for error in response.json()["errors"]} == {
        "sources[1].config",
        "sources[1].enabled",
    }
    assert real_index.file_rows() == before
    assert sample.status_code == 200


def test_error_when_project_index_rejects(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """project-index の 422 はそのまま 422 で、それ以外の失敗は 502 で返却する（異常系）。"""
    # 準備
    mock_index.serve(
        "sample", IndexSource(docs={None: sample_docs()}), scope={"read": ["/repo/**"]}
    )
    errors = [{"path": "sources[1].id", "reason": "英小文字・数字・- だけ"}]
    mock_index.queued[("PUT", "/settings/sources")] = [
        (422, {"error": "ValidationFailedError", "detail": "検証に失敗", "errors": errors}),
        (500, {"detail": "壊れた"}),
    ]
    env = make_server(mock_index)
    body = {"sources": [SAMPLE_ROW, EXTRA_ROW]}
    # 実行
    rejected = env.client.put("/_api/settings/sources", json=body, headers=ORIGIN)
    failed = env.client.put("/_api/settings/sources", json=body, headers=ORIGIN)
    # 検証
    assert rejected.status_code == 422
    assert rejected.json()["errors"] == errors
    assert failed.status_code == 502
    assert failed.json()["statusCode"] == 500
    assert "壊れた" in failed.json()["summary"]


def test_error_when_version_conflict(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """取得した後に端末の設定が書き換わっていたら、保存せずに 409 を返却する（異常系）。"""
    # 準備
    mock_index.serve(
        "sample", IndexSource(docs={None: sample_docs()}), scope={"read": ["/repo/**"]}
    )
    mock_index.queued[("PUT", "/settings/sources")] = [
        (
            409,
            {
                "error": "SettingsVersionMismatchError",
                "detail": "内容のバージョンが違う",
                "current": "v2",
            },
        ),
        (200, {"sources": []}),
    ]
    env = make_server(mock_index)
    body = {"sources": [SAMPLE_ROW, EXTRA_ROW]}
    # 実行
    conflict = env.client.put(
        "/_api/settings/sources", json={**body, "expectedVersion": "v1"}, headers=ORIGIN
    )
    # 再保存の後の取得は v3 を返却する（他のプロセスの書き換えの後の内容のバージョンの代わり）
    mock_index.queued[("GET", "/settings/sources")] = [
        (200, {"settingsPath": "/pi/settings.yaml", "sources": [], "version": "v3"})
    ]
    retried = env.client.put(
        "/_api/settings/sources", json={**body, "expectedVersion": "v2"}, headers=ORIGIN
    )
    # 検証
    puts = [sent for method, _, sent in mock_index.received if method == "PUT"]
    assert conflict.status_code == 409
    assert conflict.json()["current"] == "v2"
    assert as_mapping(puts[0])["expectedVersion"] == "v1"
    assert retried.status_code == 200
    assert retried.json()["version"] == "v3"
    assert as_mapping(puts[1])["expectedVersion"] == "v2"


def test_normal_when_storage_sent(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """行の storage を project-index へそのまま送信し、送信しなかった行の storage も残る（正常系）。"""
    # 準備
    real_index.serve("sample", IndexSource(docs={None: sample_docs()}))
    real_index.serve("local", IndexSource(docs={None: sample_docs()}), storage={"type": "disk"})
    scratch = materialize(
        real_index.root / "sources", "scratch", IndexSource(docs={None: sample_docs()})
    )
    sample_row, local_row = (dict(row) for row in real_index.rows)
    scratch_row = {
        "id": "scratch",
        "config": [str(scratch)],
        "scope": sample_row["scope"],
        "storage": {"type": "disk"},
    }
    env = make_server(real_index)
    # 実行
    response = env.client.put(
        "/_api/settings/sources",
        json={"expectedVersion": _version(env), "sources": [sample_row, local_row, scratch_row]},
        headers=ORIGIN,
    )
    # 検証
    saved = {item["id"]: item for item in real_index.file_rows()}
    assert response.status_code == 200
    assert [(item["id"], item["status"]) for item in response.json()["sources"]] == [
        ("sample", "serving"),
        ("local", "serving"),
        ("scratch", "serving"),
    ]
    assert saved["local"]["storage"] == {"type": "disk"}
    assert saved["scratch"]["storage"] == {"type": "disk"}
    assert "storage" not in saved["sample"]


def test_error_when_save_unconfirmed(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """保存の送信後の切断・時間切れと、保存の後の再取得の失敗は、保存されたかが分からないことを返却する（異常系）。"""
    # 準備
    mock_index.serve(
        "sample", IndexSource(docs={None: sample_docs()}), scope={"read": ["/repo/**"]}
    )
    env = make_server(mock_index, timeouts={"project_index": {"read_sec": 1}})
    body = {"sources": [SAMPLE_ROW, EXTRA_ROW]}
    # 実行（1 回目は切断、2 回目は時間切れ、3 回目は保存に成功した後の再取得の失敗）
    mock_index.resetting = {"PUT /settings/sources"}
    disconnected = env.client.put("/_api/settings/sources", json=body, headers=ORIGIN)
    mock_index.resetting = set()
    mock_index.put_delay_sec = 3
    timed_out = env.client.put("/_api/settings/sources", json=body, headers=ORIGIN)
    mock_index.put_delay_sec = 0
    mock_index.queued[("GET", "/settings/sources")] = [SOURCE_LOADING_ANSWER]
    refetch_failed = env.client.put("/_api/settings/sources", json=body, headers=ORIGIN)
    # 検証
    bodies = [
        as_mapping(cast("PlainValue", response.json()))
        for response in (disconnected, timed_out, refetch_failed)
    ]
    problems = [as_mapping(item["projectIndex"]) for item in bodies]
    assert [item["status"] for item in bodies] == [503, 503, 503]
    assert [item.get("outcomeUnknown") for item in bodies] == [True, True, True]
    assert [item["kind"] for item in problems] == ["unreachable", "timeout", "loading"]
    assert "ReadError" in str(problems[0]["reason"])


def test_error_when_save_not_applied(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """接続の拒否と、保存の要求への読み込み中の応答は、保存されたかが分からないことを返却しない（異常系）。"""
    # 準備
    mock_index.serve(
        "sample", IndexSource(docs={None: sample_docs()}), scope={"read": ["/repo/**"]}
    )
    env = make_server(mock_index)
    body = {"sources": [SAMPLE_ROW, EXTRA_ROW]}
    port = mock_index.port
    # 実行（1 回目は接続の拒否、2 回目は読み込み中）
    mock_index.stop()
    refused = env.client.put("/_api/settings/sources", json=body, headers=ORIGIN)
    mock_index.start(port)
    mock_index.queued[("PUT", "/settings/sources")] = [SOURCE_LOADING_ANSWER]
    loading = env.client.put("/_api/settings/sources", json=body, headers=ORIGIN)
    # 検証
    bodies = [as_mapping(cast("PlainValue", response.json())) for response in (refused, loading)]
    assert [item["status"] for item in bodies] == [503, 503]
    assert ["outcomeUnknown" in item for item in bodies] == [False, False]
    assert [as_mapping(item["projectIndex"])["kind"] for item in bodies] == [
        "unreachable",
        "loading",
    ]
    assert bodies[1]["detail"] == (
        "project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。"
    )
