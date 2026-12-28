from __future__ import annotations

import json
import re
import subprocess
from collections.abc import Callable
from typing import cast

from dev_docs.shared.plain_value import PlainDict, as_mapping

from .conftest import (
    COMMAND_WAIT_SEC,
    IndexSource,
    RealIndex,
    ServerEnv,
    body_source,
    config_source,
    doc,
    note_value,
    row,
    sample_docs,
    table_rows,
)

URL = "/_api/sources/{source}/preview"
# 書き換えた概要（本文の画像と、配信元をまたぐ id のリンクを持つ）
REWRITTEN_SUMMARY = "修正後の概要 ![図](./assets/n1/fig.png) [plain の文書](id:plain/doc-1)"
CUSTOM_SCHEMA = {
    "type": "object",
    "properties": {
        "id": {"type": "string", "title": "ID"},
        "name": {"type": "string", "title": "名前"},
        "steps": {
            "type": "array",
            "title": "手順",
            "x-heading": "手順",
            "items": {"type": "object", "properties": {"text": {"type": "string"}}},
        },
    },
}


def _status(source_repo: object) -> str:
    """配信元のフォルダの git status。"""
    return subprocess.run(
        ["git", "status", "--porcelain"],
        cwd=str(source_repo),
        check=True,
        capture_output=True,
        text=True,
        timeout=COMMAND_WAIT_SEC,
    ).stdout


def test_normal(write_index: RealIndex, make_server: Callable[..., ServerEnv]) -> None:
    """書き換えた YAML を、文書の取得と同じ変換で Markdown にして返却する（正常系）。"""
    # 準備
    source = body_source(write_index)
    write_index.serve("plain", IndexSource(docs={None: sample_docs()}))
    env = make_server(write_index)
    edit = env.client.get("/_api/sources/sample/docs/notes/n1").json()["edit"]
    content = edit["source"].replace(
        "summary: 概要", f"summary: {json.dumps(REWRITTEN_SUMMARY, ensure_ascii=False)}"
    )
    before = (_status(source.repo), _status(source.develop))
    # 実行
    response = env.client.post(
        URL.format(source="sample"), json={"path": "notes/n1", "content": content}
    )
    # 検証
    data = response.json()
    assert response.status_code == 200, data
    assert "修正後の概要" in data["markdown"]
    assert (data["conversionError"], data["fallback"]) == (None, False)
    assert (_status(source.repo), _status(source.develop)) == before
    assert "![図](/_api/sources/sample/files/notes/assets/n1/fig.png)" in data["markdown"]
    assert "?ref=" not in data["markdown"]
    assert "[plain の文書](/plain/docs/doc-1.yaml)" in data["markdown"]
    # 同じ値の文書を既定のブランチへ入れ、文書の取得の Markdown と比べる
    (source.develop / "notes" / "n1.yaml").write_text(
        json.dumps(note_value("n1", summary=REWRITTEN_SUMMARY), ensure_ascii=False),
        encoding="utf-8",
    )
    for args in (["commit", "-qam", "概要"], ["push", "-q"]):
        subprocess.run(
            ["git", *args],
            cwd=source.develop,
            check=True,
            capture_output=True,
            timeout=COMMAND_WAIT_SEC,
        )
    fetched = env.client.get("/_api/sources/sample/docs/notes/n1").json()
    assert data["markdown"] == re.sub(r"\?ref=[0-9a-f]{7,40}", "", fetched["markdown"])


def test_normal_when_yaml_invalid(
    write_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """読み込めない content は、行と列を conversionError に入れて返却する（正常系）。"""
    # 準備
    body_source(write_index)
    env = make_server(write_index)
    content = "id: n1\ntitle: メモ\n\tsummary: 概要\n"
    # 実行
    response = env.client.post(
        URL.format(source="sample"), json={"path": "notes/n1", "content": content}
    )
    # 検証
    data = response.json()
    assert response.status_code == 200, data
    assert data["markdown"] is None
    error = data["conversionError"]
    assert error["line"] == 3
    assert error["column"] is not None
    assert error["reason"]


def test_normal_when_custom_converter(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """converters[] を指す種類は、スキーマ駆動の変換で描いて fallback を返却する（正常系）。"""
    # 準備
    rows = [row("custom", ["custom/*.yaml"], CUSTOM_SCHEMA, converter="md")]
    value = {"id": "c-1", "name": "カスタム 1", "steps": [{"text": "1 つ目"}]}
    documents = [doc("c-1", "custom/c-1.yaml", kind="custom", data=value)]
    real_index.serve("custom", IndexSource(documents=rows, docs={None: documents}))
    env = make_server(real_index)
    content = "id: c-1\nname: カスタム 1\nsteps:\n  - text: 修正後\n"
    # 実行
    response = env.client.post(
        URL.format(source="custom"), json={"path": "custom/c-1", "content": content}
    )
    # 検証
    data = response.json()
    assert response.status_code == 200, data
    assert data["fallback"] is True
    assert "## 手順" in data["markdown"]
    assert "カスタム変換" not in data["markdown"]


def test_normal_when_config_defaults_added(
    write_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """書き換えた設定の設計書のキーから、既定のブランチの設定ファイルの値を加えて返却する（正常系）。"""
    # 準備
    document = {
        "id": "c1",
        "title": "設定 c1",
        "settings": [
            {"key": "server.port", "file": "config/defaults.yaml", "description": "元のキー"}
        ],
    }
    config_source(write_index, {"c1": document})
    env = make_server(write_index)
    fetched = cast("PlainDict", env.client.get("/_api/sources/sample/docs/configs/c1").json())
    original = as_mapping(fetched["edit"])["source"]
    added = [
        *document["settings"],
        {"key": "server.timeout", "file": "config/defaults.yaml", "description": "追加したキー"},
        {
            "key": "auth.preview_token",
            "file": "config/defaults.yaml",
            "description": "追加した秘密",
            "secret": True,
        },
    ]
    rewritten = json.dumps({**document, "settings": added}, ensure_ascii=False)
    url = URL.format(source="sample")
    # 実行
    response = env.client.post(url, json={"path": "configs/c1", "content": rewritten})
    unchanged = env.client.post(url, json={"path": "configs/c1", "content": original})
    # 検証
    assert response.status_code == 200, response.json()
    rows = table_rows(cast("str", response.json()["markdown"]), "キー一覧")
    assert [cells[:4] for cells in rows] == [
        ["キー", "ファイル", "既定値", "説明"],
        ["server.port", "config/defaults.yaml", "8080", "元のキー"],
        ["server.timeout", "config/defaults.yaml", "45", "追加したキー"],
        [r"auth.preview\_token", "config/defaults.yaml", "", "追加した秘密"],
    ]
    assert "dummy-preview-secret" not in response.text
    assert unchanged.status_code == 200, unchanged.json()
    assert unchanged.json()["markdown"] == fetched["markdown"]


def test_error_when_not_found(
    write_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """無い文書を指すと 404 で何が無いかを返却する（異常系）。"""
    # 準備
    body_source(write_index)
    env = make_server(write_index)
    # 実行
    response = env.client.post(
        URL.format(source="sample"), json={"path": "no-such-doc", "content": "id: x\n"}
    )
    # 検証
    data = response.json()
    assert response.status_code == 404, data
    assert data["missing"] == "doc"
    assert data["value"] == "no-such-doc"
