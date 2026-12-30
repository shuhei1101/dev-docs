from __future__ import annotations

import asyncio
from collections.abc import Callable, Sequence
from typing import TYPE_CHECKING, cast

import httpx
import pytest

from dev_docs.features.convert.service import ConvertService
from dev_docs.features.settings.types import resolve_timeouts
from dev_docs.features.view.edit import (
    WHOLE_FILE_PATH,
    DocumentEdit,
    PreviewNotYamlError,
    PreviewRequest,
    PreviewResponse,
    body_item_paths,
    build_document_edit,
    collect_blocks,
    dump_source,
    preview_document,
)
from dev_docs.integrations.project_index import models
from dev_docs.integrations.project_index.client import ProjectIndexClient
from dev_docs.integrations.project_index.types import (
    DocumentDetail,
    DocumentRow,
    IndexedDocument,
    IndexFailure,
    SourceView,
)
from dev_docs.shared.errors import DocumentNotFoundError, ProjectIndexUnreachableError
from dev_docs.shared.plain_value import PlainDict, PlainValue
from dev_docs.shared.yaml_io import load_yaml

from ...conftest import DEFAULT_TIMEOUTS, FakeIndex, config_json, doc_json

if TYPE_CHECKING:
    from dev_docs.features.settings.types import TerminalConfig
    from dev_docs.main import Handlers


BASE_COMMIT = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567"
NOTE_SCHEMA: PlainDict = {
    "type": "object",
    "properties": {
        "id": {"type": "string", "title": "ID", "x-hidden": True},
        "title": {"type": "string", "title": "タイトル"},
        "status": {"type": "string", "title": "状態", "enum": ["draft", "current"]},
        "summary": {"type": "string", "title": "概要"},
        "items": {
            "type": "array",
            "title": "項目",
            "x-heading": "項目",
            "x-shape": "sections",
            "x-key": "id",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string", "title": "ID", "x-hidden": True},
                    "body": {
                        "type": "string",
                        "title": "本文",
                        "contentMediaType": "text/markdown",
                    },
                },
            },
        },
        "rows": {
            "type": "array",
            "title": "置き換え",
            "x-shape": "table",
            "items": {
                "type": "object",
                "properties": {
                    "word": {"type": "string", "title": "語"},
                    "replacement": {"type": "string", "title": "置き換え先"},
                },
            },
        },
    },
}
N1_VALUE: PlainDict = {
    "id": "n1",
    "title": "n1",
    "status": "draft",
    "summary": "概要",
    "items": [{"id": "i1", "body": "**本文**"}],
    "rows": [{"word": "a", "replacement": "b"}, {"word": "c", "replacement": "d"}],
}
N1_RANGES = [
    ("title", "# n1"),
    ("status", "**状態**: draft"),
    ("summary", "**概要**: 概要"),
    ("#items[i1].body", "**本文**"),
    ("rows", "| 語 | 置き換え先 |"),
]


def _note_view(**row: object) -> SourceView:
    """種類 note の行だけを持つ配信元の表示の設定を作る。"""
    return SourceView(
        id="sample",
        git=True,
        default_ref="develop",
        documents=[
            cast("Callable[..., DocumentRow]", DocumentRow)(
                id="note", paths=["notes/*.yaml"], schema=NOTE_SCHEMA, **row
            )
        ],
        diff_ignore_keys=["updated"],
    )


def _n1(make_document: Callable[..., IndexedDocument]) -> IndexedDocument:
    """種類 note の文書 n1 を作る。"""
    return make_document(
        id="n1",
        kind="note",
        path="notes/n1.yaml",
        data=N1_VALUE,
        metadata={"id": "n1", "name": "n1"},
    )


def _config(**extra: PlainValue) -> models.SourceConfigResponse:
    """配信元の設定の取得の `value`（種類 note・files・log の行）を作る。"""
    return models.SourceConfigResponse.model_validate(
        {
            "nav": None,
            "documents": [
                {"id": "note", "paths": ["notes/*.yaml"]},
                {"id": "files", "paths": ["docs/files.yml"], "records": "files"},
                {
                    "id": "log",
                    "paths": [],
                    "sqlite": {
                        "file": "log.db",
                        "table": "log",
                        "columns": [{"name": "message", "description": "内容"}],
                    },
                },
            ],
            "decisions": {"folders": []},
            "github": None,
            "diff": {"ignore_keys": ["updated"]},
            "directCommit": {},
            **extra,
        }
    )


def _build(
    view: SourceView,
    detail: DocumentDetail,
    *,
    config: models.SourceConfigResponse | None = None,
    item_ranges: Sequence[tuple[str, str]] = N1_RANGES,
) -> DocumentEdit | None:
    """本文の編集の情報の組み立てを既定の引数で呼ぶ。"""
    return build_document_edit(
        view,
        _config() if config is None else config,
        detail,
        write_api_kinds=["note", "files", "log"],
        base_commit=BASE_COMMIT,
        version="v-n1",
        item_ranges=item_ranges,
    )


def test_build_document_edit(make_document: Callable[..., IndexedDocument]) -> None:
    """YAML の文書（正常系）。"""
    # 準備
    content = "# n1 の文書\nid: n1\ntitle: n1\nstatus: 'draft'\n"
    detail = DocumentDetail(document=_n1(make_document), content=content)
    # 実行
    edit = _build(_note_view(), detail)
    # 検証
    assert edit is not None
    assert edit.language == "yaml"
    assert edit.source == content
    assert [block.path for block in edit.blocks] == [
        "status",
        "summary",
        "#items[i1].body",
        "rows",
    ]
    assert [block.type for block in edit.blocks] == ["enum", "string", "markdown", "table"]
    assert edit.title_block is not None
    assert edit.title_block.path == "title"
    assert (edit.doc_id, edit.kind, edit.file_path) == ("n1", "note", "notes/n1.yaml")
    assert (edit.version, edit.base_commit) == ("v-n1", BASE_COMMIT)


def test_build_document_edit_when_record(make_document: Callable[..., IndexedDocument]) -> None:
    """records の行の YAML の文書（正常系）。"""
    # 準備
    document = _n1(make_document)
    detail = DocumentDetail(document=document, content=None)
    # 実行
    edit = _build(_note_view(), detail)
    # 検証
    assert edit is not None
    assert edit.language == "yaml"
    assert edit.source == dump_source(document.data)


def test_build_document_edit_when_markdown(make_document: Callable[..., IndexedDocument]) -> None:
    """Markdown の本文（正常系）。"""
    # 準備
    view = SourceView(
        id="sample",
        git=True,
        default_ref="develop",
        documents=[DocumentRow(id="files", paths=["docs/files.yml"], schema={}, records="files")],
        diff_ignore_keys=["updated"],
    )
    document = make_document(
        id="guide",
        kind="files",
        path="docs/files.yml",
        data={"path": "guide.md", "summary": "ガイド"},
        body="# ガイド\n\n本文\n",
        body_path="guide.md",
    )
    # 実行
    edit = _build(view, DocumentDetail(document=document), item_ranges=[])
    # 検証
    assert edit is not None
    assert edit.language == "markdown"
    assert edit.source == "# ガイド\n\n本文\n"
    assert edit.blocks == []
    assert edit.title_block is None
    assert edit.file_path == "guide.md"


@pytest.mark.parametrize(
    ("kind", "body_path", "config"),
    [
        pytest.param("memo", None, _config(), id="not-write-api-kind"),
        pytest.param("log", None, _config(), id="sqlite"),
        pytest.param(
            "files",
            "guide.md",
            _config(directCommit={"metadataOnlyKinds": ["files"]}),
            id="metadata-only",
        ),
        pytest.param("files", "tool.py", _config(), id="not-markdown-body"),
    ],
)
def test_build_document_edit_when_not_editable(
    make_document: Callable[..., IndexedDocument],
    kind: str,
    body_path: str | None,
    config: models.SourceConfigResponse,
) -> None:
    """編集できない文書（正常系）。"""
    # 準備
    document = make_document(id="d1", kind=kind, path="docs/d1.yaml", body_path=body_path)
    # 実行
    edit = _build(_note_view(), DocumentDetail(document=document), config=config)
    # 検証
    assert edit is None


def test_build_document_edit_when_converter(make_document: Callable[..., IndexedDocument]) -> None:
    """変換のスクリプトを指す種類（正常系）。"""
    # 準備
    detail = DocumentDetail(document=_n1(make_document), markdown="# 変換した\n")
    # 実行
    edit = _build(_note_view(converter="python conv.py"), detail)
    # 検証
    assert edit is not None
    assert edit.language == "yaml"
    assert edit.blocks == []
    assert edit.title_block is None


def test_build_document_edit_when_failure(make_document: Callable[..., IndexedDocument]) -> None:
    """変換に失敗した文書は編集の情報を返却しない（正常系）。"""
    # 準備
    detail = DocumentDetail(
        document=_n1(make_document),
        failure=IndexFailure(reason="timeout", kind="note", detail="制限時間を超えました"),
    )
    # 実行
    edit = _build(_note_view(), detail)
    # 検証
    assert edit is None


def test_dump_source() -> None:
    """キーの順と複数行（正常系）。"""
    # 準備
    value = {"title": "A", "items": [{"id": "i1", "body": "1 行目\n2 行目\n"}], "summary": "B"}
    # 実行
    text = dump_source(value)
    # 検証
    assert [line.split(":")[0] for line in text.splitlines() if not line.startswith(" ")] == [
        "title",
        "items",
        "summary",
    ]
    assert "body: |" in text
    assert load_yaml(text) == value


def test_collect_blocks() -> None:
    """型ごとの部品の種類（正常系）。"""
    # 準備
    schema = {
        "type": "object",
        "properties": {
            "status": {"type": "string", "title": "状態", "enum": ["draft", "current"]},
            "body": {"type": "string", "title": "本文", "contentMediaType": "text/markdown"},
            "summary": {"type": "string", "title": "概要"},
            "rows": {
                "type": "array",
                "title": "置き換え",
                "items": {
                    "type": "object",
                    "properties": {"word": {"type": "string"}, "replacement": {"type": "string"}},
                },
            },
            "order": {"type": "integer", "title": "順番"},
        },
    }
    value = {
        "status": "draft",
        "body": "**本文**",
        "summary": "概要",
        "rows": [{"word": "a"}],
        "order": 3,
    }
    # 実行
    blocks, title = collect_blocks(value, schema, None)
    # 検証
    assert [(block.path, block.type) for block in blocks] == [
        ("status", "enum"),
        ("body", "markdown"),
        ("summary", "string"),
        ("rows", "table"),
    ]
    assert blocks[0].options == ["draft", "current"]
    assert blocks[3].columns == ["word", "replacement"]
    assert blocks[3].value == [{"word": "a", "replacement": ""}]
    assert title is None


def test_collect_blocks_when_keyed_array() -> None:
    """x-key を持つ配列の要素の中の項目（正常系）。"""
    # 準備
    schema = {
        "type": "object",
        "properties": {
            "items": {
                "type": "array",
                "title": "項目",
                "x-key": "id",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "title": "ID"},
                        "body": {"type": "string", "title": "本文"},
                        "order": {"type": "integer", "title": "順番"},
                    },
                },
            }
        },
    }
    value = {
        "items": [{"id": "i1", "body": "1", "order": 1}, {"id": "i2", "body": "2", "order": 2}]
    }
    # 実行
    blocks, _ = collect_blocks(value, schema, None)
    # 検証
    assert [block.path for block in blocks] == [
        "#items[i1].id",
        "#items[i1].body",
        "#items[i2].id",
        "#items[i2].body",
    ]
    assert blocks[1].label == "i1 の 本文"


def test_collect_blocks_when_sections() -> None:
    """セクションで描く x-key の配列（正常系）。"""
    # 準備
    schema = {
        "type": "object",
        "properties": {
            "items": {
                "type": "array",
                "title": "項目",
                "x-key": "id",
                "x-shape": "sections",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "title": "ID"},
                        "body": {"type": "string", "title": "本文"},
                    },
                },
            }
        },
    }
    value = {"items": [{"id": "i1", "body": "1"}, {"id": "i2", "body": "2"}]}
    # 実行
    blocks, _ = collect_blocks(value, schema, None)
    # 検証
    assert all(block.type != "table" for block in blocks)
    assert [block.path for block in blocks] == [
        "#items[i1].id",
        "#items[i1].body",
        "#items[i2].id",
        "#items[i2].body",
    ]


def test_collect_blocks_when_hidden() -> None:
    """除く項目（正常系）。"""
    # 準備
    schema: PlainDict = {
        "type": "object",
        "properties": {
            "secret": {"type": "string", "title": "内部", "x-hidden": True},
            "nodes": {
                "type": "array",
                "title": "図",
                "x-shape": "diagram",
                "items": {"type": "object", "properties": {"id": {"type": "string"}}},
            },
            "meta": {"type": "object", "title": "入れ子", "properties": {"a": {"type": "string"}}},
            "steps": {
                "type": "array",
                "title": "手順",
                "items": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string"},
                        "detail": {"type": "object", "properties": {}},
                    },
                },
            },
        },
    }
    value: PlainDict = {
        "secret": "s",
        "nodes": [{"id": "n"}],
        "meta": {"a": "b"},
        "steps": [{"name": "s1", "detail": {}}],
    }
    # 実行
    blocks, _ = collect_blocks(value, schema, None)
    # 検証
    assert blocks == []


def test_collect_blocks_when_ranges_missing() -> None:
    """描いていない項目（正常系）。"""
    # 準備
    ranges = [("title", "# n1"), ("#items[i1].body", "**本文**"), ("status", "**状態**: draft")]
    # 実行
    blocks, title = collect_blocks(N1_VALUE, NOTE_SCHEMA, ranges)
    # 検証
    assert [block.path for block in blocks] == ["#items[i1].body", "status"]
    assert [block.markdown for block in blocks] == ["**本文**", "**状態**: draft"]
    assert title is not None
    assert title.markdown == "# n1"


def _serve_note(fake_index: FakeIndex, docs: list[PlainDict], **config: PlainValue) -> None:
    """配信元 sample に種類の行と、既定のブランチと編集を始めたときのコミットの文書を配置する。"""
    cfg = config_json(
        "sample",
        documents=[
            {"id": "note", "paths": ["notes/*.yaml"], "schema": NOTE_SCHEMA},
            {"id": "files", "paths": ["docs/files.yml"], "records": "files", "schema": {}},
            {"id": "memo", "paths": ["memo/*.yaml"], "schema": {}},
        ],
    )
    cfg.update(config)
    fake_index.configs["sample"] = cfg
    fake_index.docs["sample"] = {None: docs, BASE_COMMIT: docs}
    fake_index.settings = {
        "settingsPath": "/pi/settings.yaml",
        "version": "v1",
        "sources": [
            {
                "id": "sample",
                "config": ["/repo/project-index.yaml"],
                "enabled": True,
                "scope": {"read": [], "write": None},
                "outsideRead": True,
                "status": "serving",
                "errors": [],
                "configVersion": None,
                "directCommit": {
                    "scope": [],
                    "kinds": {},
                    "writeApiKinds": ["note", "files"],
                    "writeApiConfig": False,
                },
            }
        ],
    }


def _paths(
    make_client: Callable[..., ProjectIndexClient], doc_path: str, doc_id: str
) -> frozenset[str]:
    """修正できる項目のパスの取得を実行する。"""
    return asyncio.run(
        body_item_paths(
            make_client(),
            "sample",
            doc_path,
            doc_id,
            base_commit=BASE_COMMIT,
            convert=ConvertService(),
        )
    )


def test_body_item_paths(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """YAML の文書の項目のパス（正常系）。"""
    # 準備
    _serve_note(fake_index, [doc_json("n1", "notes/n1.yaml", kind="note", data=N1_VALUE)])
    # 実行
    paths = _paths(make_client, "notes/n1.yaml", "n1")
    # 検証
    assert {"summary", "#items[i1].body", "title", WHOLE_FILE_PATH} <= paths
    detail = next(item for item in fake_index.requests if item.url.path.endswith("n1.yaml"))
    assert detail.url.params.get("ref") == BASE_COMMIT


def test_body_item_paths_when_markdown(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """Markdown の文書（正常系）。"""
    # 準備
    guide = doc_json(
        "guide",
        "docs/files.yml",
        kind="files",
        data={"path": "guide.md"},
        body_path="guide.md",
        body="# ガイド\n",
    )
    _serve_note(fake_index, [guide])
    # 実行
    paths = _paths(make_client, "guide.md", "guide")
    # 検証
    assert paths == frozenset({WHOLE_FILE_PATH})


@pytest.mark.parametrize(
    ("document", "config"),
    [
        pytest.param(
            doc_json("tool", "docs/files.yml", kind="files", body_path="tool.py", body="x = 1\n"),
            {},
            id="not-markdown-body",
        ),
        pytest.param(
            doc_json("guide", "docs/files.yml", kind="files", body_path="guide.md", body="# G\n"),
            {"directCommit": {"metadataOnlyKinds": ["files"]}},
            id="metadata-only",
        ),
        pytest.param(
            doc_json("m1", "memo/m1.yaml", kind="memo", data={"id": "m1", "name": "M"}),
            {},
            id="not-write-api-kind",
        ),
    ],
)
def test_body_item_paths_when_not_editable(
    fake_index: FakeIndex,
    make_client: Callable[..., ProjectIndexClient],
    document: PlainDict,
    config: PlainDict,
) -> None:
    """本文を編集できない文書（正常系）。"""
    # 準備
    _serve_note(fake_index, [document], **config)
    # 実行
    paths = _paths(make_client, str(document["bodyPath"] or document["path"]), str(document["id"]))
    # 検証
    assert paths == frozenset()


def test_body_item_paths_when_not_rendered(
    fake_index: FakeIndex, make_client: Callable[..., ProjectIndexClient]
) -> None:
    """描いていない項目（正常系）。"""
    # 準備
    _serve_note(fake_index, [doc_json("n1", "notes/n1.yaml", kind="note", data=N1_VALUE)])
    # 実行
    paths = _paths(make_client, "notes/n1.yaml", "n1")
    # 検証
    assert paths == frozenset(
        {"status", "summary", "#items[i1].body", "rows", "title", WHOLE_FILE_PATH}
    )


def _preview(handlers: Handlers, path: str, content: str) -> PreviewResponse:
    """本文のプレビューを実行する。"""
    request = PreviewRequest(path=path, content=content)
    return asyncio.run(preview_document("sample", request, handlers=handlers))


def test_preview_document(fake_index: FakeIndex, make_handlers: Callable[..., Handlers]) -> None:
    """書き換えた値で変換する（正常系）。"""
    # 準備
    _serve_note(fake_index, [doc_json("n1", "notes/n1.yaml", kind="note", data=N1_VALUE)])
    content = dump_source({**N1_VALUE, "summary": "修正後の概要"})
    # 実行
    response = _preview(make_handlers(), "notes/n1", content)
    # 検証
    assert response.markdown is not None
    assert "修正後の概要" in response.markdown
    assert response.conversion_error is None
    assert response.fallback is False


def test_preview_document_when_foreign_link_and_image(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """配信元をまたぐリンクと本文の画像（正常系）。"""
    # 準備
    _serve_note(fake_index, [doc_json("n1", "notes/n1.yaml", kind="note", data=N1_VALUE)])
    fake_index.sources = [
        {"id": "sample", "status": "serving"},
        {"id": "plain", "status": "serving"},
    ]
    fake_index.configs["plain"] = config_json("plain")
    fake_index.docs["plain"] = {None: [doc_json("p1", "docs/p1.yaml")]}
    content = dump_source({**N1_VALUE, "summary": "[P](id:plain/p1) と ![x](./x.png)"})
    # 実行
    response = _preview(make_handlers(), "notes/n1", content)
    # 検証
    assert response.markdown is not None
    assert "[P](/plain/docs/p1.yaml)" in response.markdown
    assert "![x](/_api/sources/sample/files/notes/x.png)" in response.markdown


def test_preview_document_when_embedded_link(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """埋め込みの値のリンクと画像（正常系）。"""
    # 準備
    _serve_note(fake_index, [doc_json("n1", "notes/n1.yaml", kind="note", data=N1_VALUE)])
    fake_index.sources = [
        {"id": "sample", "status": "serving"},
        {"id": "plain", "status": "serving"},
    ]
    fake_index.configs["plain"] = config_json("plain")
    fake_index.docs["plain"] = {None: [doc_json("p1", "docs/p1.yaml")]}
    fake_index.details["sample", "data/rows.yaml"] = {
        "document": doc_json(
            "rows",
            "data/rows.yaml",
            data={"rows": [{"link": "[P](id:plain/p1)", "image": "![x](./x.png)"}]},
        )
    }
    items: list[PlainValue] = [{"id": "i1", "body": "<!-- embed: data/rows.yaml#rows -->"}]
    content = dump_source({**N1_VALUE, "items": items})
    # 実行
    response = _preview(make_handlers(), "notes/n1", content)
    # 検証
    assert response.markdown is not None
    assert (
        "| [P](/plain/docs/p1.yaml) | ![x](/_api/sources/sample/files/data/x.png) |"
        in response.markdown
    )


def test_preview_document_when_yaml_invalid(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """YAML として読み込めない（正常系）。"""
    # 準備
    _serve_note(fake_index, [doc_json("n1", "notes/n1.yaml", kind="note", data=N1_VALUE)])
    content = "title: n1\nsummary: 概要\n\tstatus: draft\n"
    # 実行
    response = _preview(make_handlers(), "notes/n1", content)
    # 検証
    assert response.markdown is None
    assert response.conversion_error is not None
    assert response.conversion_error.reason == "invalid_yaml"
    assert response.conversion_error.line == 3


def test_preview_document_when_position_unknown(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """位置が分からない読み込みの失敗（正常系）。"""
    # 準備
    _serve_note(fake_index, [doc_json("n1", "notes/n1.yaml", kind="note", data=N1_VALUE)])
    # 実行
    response = _preview(make_handlers(), "notes/n1", "title: n1\nsummary: 2026-13-45\n")
    # 検証
    assert response.markdown is None
    assert response.conversion_error is not None
    assert response.conversion_error.reason == "invalid_yaml"
    assert response.conversion_error.line is None
    assert response.conversion_error.column is None


def test_preview_document_when_config_defaults(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """設定の設計書の既定値（正常系）。"""
    # 準備
    schema: PlainDict = {
        "x-kind": "config",
        "properties": {
            "settings": {
                "x-shape": "table",
                "items": {"properties": {"key": {"title": "キー"}, "file": {"title": "ファイル"}}},
            }
        },
    }
    _serve_note(
        fake_index,
        [doc_json("n1", "notes/n1.yaml", kind="note", data={"id": "n1", "settings": []})],
        documents=[{"id": "note", "paths": ["notes/*.yaml"], "schema": schema}],
    )
    fake_index.files["sample", "config/a.yaml", None] = (b"port: 48080\n", "text/plain")
    content = "id: n1\nsettings:\n  - key: port\n    file: config/a.yaml\n"
    # 実行
    response = _preview(make_handlers(), "notes/n1", content)
    # 検証
    assert response.markdown is not None
    assert "| port | config/a.yaml | 48080 |" in response.markdown
    file = next(item for item in fake_index.requests if item.url.path.endswith("config/a.yaml"))
    assert "ref" not in file.url.params


def test_preview_document_when_converter(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """変換のスクリプトを指す種類（正常系）。"""
    # 準備
    _serve_note(fake_index, [doc_json("n1", "notes/n1.yaml", kind="note", data=N1_VALUE)])
    fake_index.details[("sample", "notes/n1.yaml")] = {"markdown": "# 変換した\n"}
    # 実行
    response = _preview(make_handlers(), "notes/n1", dump_source(N1_VALUE))
    # 検証
    assert response.fallback is True
    assert response.markdown is not None
    assert "## 項目" in response.markdown


def test_preview_document_when_markdown(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """Markdown の文書（異常系）。"""
    # 準備
    guide = doc_json(
        "guide", "docs/files.yml", kind="files", body_path="guide.md", body="# ガイド\n"
    )
    _serve_note(fake_index, [guide])
    # 実行・検証
    with pytest.raises(PreviewNotYamlError, match=r"guide\.md"):
        _preview(make_handlers(), "guide.md", "# 書き換え\n")


def test_preview_document_when_missing(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """無い文書（異常系）。"""
    # 準備
    _serve_note(fake_index, [])
    # 実行・検証
    with pytest.raises(DocumentNotFoundError, match="no-such-doc"):
        _preview(make_handlers(), "no-such-doc", "title: x\n")


def test_preview_document_when_total_timeout(
    fake_index: FakeIndex,
    make_handlers: Callable[..., Handlers],
    make_terminal_config: Callable[..., TerminalConfig],
) -> None:
    """制限時間を超える（異常系）。"""

    # 準備
    async def hang(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(5)
        return fake_index.handle(request)

    client = ProjectIndexClient(
        "http://127.0.0.1:8786",
        timeout=60,
        write_timeout=90,
        close_timeout=10,
        transport=httpx.MockTransport(hang),
    )
    terminal = make_terminal_config(
        timeouts=resolve_timeouts({"document": {"fetch_sec": 0.1}}, defaults=DEFAULT_TIMEOUTS)
    )
    handlers = make_handlers(project_index=client, terminal=terminal)
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        _preview(handlers, "notes/n1", "")
    # 検証
    assert caught.value.kind == "timeout"
    assert "timeouts.document.fetch_sec" in caught.value.reason
