from __future__ import annotations

from dev_docs.integrations.project_index import models
from dev_docs.integrations.project_index.types import parse_document, parse_document_list

from ...conftest import doc_json, list_entry


def test_parse_document() -> None:
    """文書の一覧の 1 件（正常系）。"""
    # 準備
    value = models.DocumentListEntry.model_validate(
        list_entry(
            doc_json(
                "n-1",
                "notes/files.yaml",
                kind="files",
                data={"path": "a.md"},
                metadata={
                    "id": "n-1",
                    "name": "N1",
                    "tags": ["topic:a"],
                    "visibility": "public",
                    "aliases": ["作業場所"],
                    "alias_type": "term",
                },
                body_path="notes/a.md",
                body="# A\n",
            ),
            values=True,
            common_keys=True,
        )
    )
    # 実行
    document = parse_document("sample", value, record_index=1)
    # 検証
    assert document.data == {"path": "a.md"}
    assert document.metadata == {
        "id": "n-1",
        "kind": "files",
        "name": "N1",
        "description": None,
        "tags": ["topic:a"],
        "visibility": "public",
        "aliases": ["作業場所"],
        "alias_type": "term",
    }
    assert document.body_path == "notes/a.md"
    assert document.record_index == 1
    assert document.body == ""
    assert document.updated is None
    assert document.source_id == "sample"


def test_parse_document_when_value_null() -> None:
    """値を求めなかった（正常系）。"""
    # 準備
    value = models.DocumentListEntry.model_validate(
        list_entry(doc_json("a", "docs/a.yaml"), values=False)
    )
    # 実行
    document = parse_document("sample", value)
    # 検証
    assert document.data == {}


def test_parse_document_when_common_keys_null() -> None:
    """共通のキーを求めなかった（正常系）。"""
    # 準備
    value = models.DocumentListEntry.model_validate(
        list_entry(
            doc_json("a", "docs/a.yaml", metadata={"id": "a", "name": "A", "aliases": ["x"]}),
            values=True,
        )
    )
    # 実行
    document = parse_document("sample", value)
    # 検証
    assert value.common_keys is None
    assert document.metadata == {
        "id": "a",
        "kind": "rules",
        "name": "A",
        "description": None,
        "tags": [],
        "visibility": None,
    }


def test_parse_document_list_when_records() -> None:
    """行の文書の添字（正常系）。"""
    # 準備
    value = models.DocumentListResponse.model_validate(
        {
            "ref": "develop",
            "documents": [
                list_entry(doc_json("n-0", "notes/files.yaml", kind="notes"), values=True),
                list_entry(doc_json("d", "docs/d.yaml", kind="docs"), values=True),
                list_entry(doc_json("n-1", "notes/files.yaml", kind="notes"), values=True),
            ],
        }
    )
    # 実行
    listed = parse_document_list("sample", value, record_kinds=["notes"])
    # 検証
    assert listed.ref == "develop"
    assert [(d.id, d.record_index) for d in listed.documents] == [
        ("n-0", 0),
        ("d", None),
        ("n-1", 1),
    ]


def test_parse_document_when_excluded() -> None:
    """検索から除外される文書（正常系）。"""
    # 準備
    excluded_json = list_entry(doc_json("a", "docs/a.yaml") | {"excluded": True}, values=True)
    plain_json = list_entry(doc_json("b", "docs/b.yaml"), values=True)
    excluded = models.DocumentListEntry.model_validate(excluded_json)
    plain = models.DocumentListEntry.model_validate(plain_json)
    # 実行
    excluded_document = parse_document("sample", excluded)
    plain_document = parse_document("sample", plain)
    # 検証
    assert "excluded" not in plain_json
    assert excluded_document.excluded is True
    assert plain_document.excluded is False
