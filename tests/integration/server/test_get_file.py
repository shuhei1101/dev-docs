from __future__ import annotations

import subprocess
from collections.abc import Callable

from .conftest import (
    COMMAND_WAIT_SEC,
    IndexSource,
    MockIndex,
    RealIndex,
    ServerEnv,
    doc,
    sample_docs,
)

URL = "/_api/sources/{source}/files/{path}"
WIDE = "docs/assets/doc-1/wide.png"
FIGURE = "docs/assets/doc-1/figure.svg"
# PNG の先頭の署名に、commit ごとに違う中身を続けたもの
WIDE_MAIN = b"\x89PNG\r\n\x1a\n" + b"main" * 64
WIDE_OLD = b"\x89PNG\r\n\x1a\n" + b"old" * 64
FIGURE_SVG = b'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'
IMMUTABLE = "public, max-age=31536000, immutable"
OUTSIDE = "/_api/sources/sample/files/docs/..%2F..%2Foutside.txt"


def _commit(index: RealIndex, source_id: str, ref: str) -> str:
    """本物の project-index へ配置した配信元のリポジトリで、ref の commit の SHA を返却する。"""
    repo = index.root / "sources" / source_id
    return subprocess.run(
        ["git", "rev-parse", ref],
        cwd=repo,
        check=True,
        capture_output=True,
        text=True,
        timeout=COMMAND_WAIT_SEC,
    ).stdout.strip()


def _image_source() -> IndexSource:
    """`main` の commit に `wide.png`・`figure.svg` を、`old` の commit に中身の違う `wide.png` を配置した配信元。"""
    return IndexSource(
        default_ref="main",
        docs={None: sample_docs(), "old": [doc("doc-1", "docs/doc-1.yaml")]},
        files={None: {WIDE: WIDE_MAIN, FIGURE: FIGURE_SVG}, "old": {WIDE: WIDE_OLD}},
    )


def test_normal(real_index: RealIndex, make_server: Callable[..., ServerEnv]) -> None:
    """配信元・リビジョン・パスの画像の中身と Content-Type をそのまま返却する（正常系）。"""
    # 準備
    real_index.serve("sample", _image_source())
    env = make_server(real_index)
    main_commit = _commit(real_index, "sample", "main")
    old_commit = _commit(real_index, "sample", "old")
    # 実行
    at_main = env.client.get(URL.format(source="sample", path=WIDE), params={"ref": main_commit})
    at_old = env.client.get(URL.format(source="sample", path=WIDE), params={"ref": old_commit})
    figure = env.client.get(URL.format(source="sample", path=FIGURE), params={"ref": "main"})
    # 検証
    assert at_main.status_code == 200
    assert at_main.content == WIDE_MAIN
    assert at_main.headers["content-type"] == "image/png"
    assert at_old.status_code == 200
    assert at_old.content == WIDE_OLD
    assert figure.status_code == 200
    assert figure.headers["content-type"] == "image/svg+xml"
    assert [
        at_main.headers["x-content-type-options"],
        at_old.headers["x-content-type-options"],
    ] == [
        "nosniff",
        "nosniff",
    ]
    assert figure.headers["x-content-type-options"] == "nosniff"
    assert [
        at_main.headers["content-security-policy"],
        at_old.headers["content-security-policy"],
        figure.headers["content-security-policy"],
    ] == ["sandbox", "sandbox", "sandbox"]
    assert at_main.headers["cache-control"] == IMMUTABLE
    assert at_old.headers["cache-control"] == IMMUTABLE
    assert figure.headers["cache-control"] == "no-cache"


def test_error_when_not_found(
    real_index: RealIndex, mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """無い配信元・リビジョン・ファイルと、配信元のフォルダの外を指すパスを 404 で断る（異常系）。"""
    # 準備
    real_index.serve("sample", _image_source())
    env = make_server(real_index)
    mock_env = make_server(mock_index)
    # 実行
    source = env.client.get(URL.format(source="unknown", path="a.png"))
    ref = env.client.get(URL.format(source="sample", path=WIDE), params={"ref": "no-such-branch"})
    file = env.client.get(URL.format(source="sample", path="docs/assets/doc-1/no-such.png"))
    dot = env.client.get(OUTSIDE)
    dot_on_mock = mock_env.client.get(OUTSIDE)
    # 検証
    responses = [source, ref, file, dot]
    assert [response.status_code for response in responses] == [404, 404, 404, 404]
    assert [response.json()["missing"] for response in responses] == [
        "source",
        "ref",
        "file",
        "file",
    ]
    assert [response.headers["content-type"].split(";")[0] for response in responses] == [
        "application/problem+json"
    ] * 4
    assert dot_on_mock.status_code == 404
    assert [path for _, path, _ in mock_index.received if "/files/" in path] == []


def test_error_when_too_large(mock_index: MockIndex, make_server: Callable[..., ServerEnv]) -> None:
    """project-index が大きさの上限で断ったファイルを 422 で返却する（異常系）。"""
    # 準備
    path = "docs/assets/doc-1/large.png"
    mock_index.queued[("GET", f"/sources/sample/files/{path}")] = [
        (
            422,
            {
                "error": "FileTooLargeError",
                "detail": f"ファイルが大きさの上限を超えています: {path}",
                "path": path,
                "limitBytes": 1024,
                "sizeBytes": 2048,
            },
        )
    ]
    env = make_server(mock_index)
    # 実行
    response = env.client.get(URL.format(source="sample", path=path))
    # 検証
    body = response.json()
    assert response.status_code == 422
    assert response.headers["content-type"].startswith("application/problem+json")
    assert (body["limitBytes"], body["sizeBytes"]) == (1024, 2048)
    assert path in body["detail"]


def test_error_when_project_index_unavailable(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """経路を持たない project-index と、つながらない project-index に 503 と理由を返却する（異常系）。"""
    # 準備
    mock_index.queued[("GET", f"/sources/sample/files/{WIDE}")] = [(404, {"detail": "Not Found"})]
    env = make_server(mock_index)
    refusing = MockIndex()
    refusing.start()
    refused_env = make_server(refusing)
    refusing.stop()
    # 実行
    unsupported = env.client.get(URL.format(source="sample", path=WIDE))
    refused = refused_env.client.get(URL.format(source="sample", path=WIDE))
    # 検証
    assert unsupported.status_code == 503
    assert unsupported.json()["projectIndex"]["kind"] == "unsupported"
    assert (
        "project-index を更新してから、再読み込みしてください。" in unsupported.json()["nextSteps"]
    )
    assert refused.status_code == 503
    assert refused.json()["projectIndex"]["kind"] == "unreachable"
    assert refused.json()["projectIndex"]["address"] == refusing.address


def test_normal_when_source_not_git(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """Git 管理外として扱う配信元（storage が disk）は、40 桁の ref でも no-cache で返却する（正常系）。"""
    # 準備
    figure = b"\x89PNG\r\n\x1a\n" + b"company" * 32
    source = IndexSource(
        default_ref="main", docs={None: sample_docs()}, files={None: {"assets/figure.png": figure}}
    )
    real_index.serve("company", source, storage={"type": "disk"})
    env = make_server(real_index)
    commit = _commit(real_index, "company", "main")
    # 実行
    response = env.client.get(
        URL.format(source="company", path="assets/figure.png"), params={"ref": commit}
    )
    # 検証
    assert response.status_code == 200
    assert response.content == figure
    assert response.headers["cache-control"] == "no-cache"
