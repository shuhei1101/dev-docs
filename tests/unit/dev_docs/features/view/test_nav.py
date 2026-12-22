from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import cast

import pytest

from dev_docs.features.view import nav as nav_module
from dev_docs.features.view.nav import build_nav, mark_nav_changes, row_title
from dev_docs.features.view.types import NavItem, NavTab
from dev_docs.integrations.project_index.types import DocumentRow, SourceView
from dev_docs.integrations.project_index.types import IndexedDocument as Document
from dev_docs.shared.plain_value import PlainDict, PlainValue


def _tables() -> list[DocumentRow]:
    """文書の行を返却する。"""
    return [
        DocumentRow(
            id="rules",
            paths=["docs/rule/*.yaml"],
            schema={},
            title="規約",
        ),
        DocumentRow(
            id="architecture",
            paths=["docs/design/architecture.yaml"],
            schema={},
        ),
        DocumentRow(
            id="prompts",
            paths=["prompts/files.yaml"],
            schema={},
            records="files",
            title="プロンプト",
        ),
    ]


def test_build_nav(
    make_view: Callable[..., SourceView],
    make_document: Callable[..., Document],
) -> None:
    """group・page・auto（正常系）。"""
    # 準備
    nav = {
        "tabs": [
            {"title": "規約", "items": [{"auto": {"document": "rules", "group_by": "tags.lang"}}]},
            {
                "title": "設計書",
                "items": [{"group": "アーキテクチャ", "items": [{"page": "architecture"}]}],
            },
            {"title": "プロンプト", "items": [{"auto": {"document": "prompts"}}]},
        ]
    }
    view = make_view(documents=_tables(), nav=nav)
    documents = [
        make_document(
            id="rule-py",
            kind="rules",
            path="docs/rule/py.yaml",
            data={"tags": {"lang": "python"}},
            metadata={"tags": {"lang": "python"}},
        ),
        make_document(
            id="rule-ts",
            kind="rules",
            path="docs/rule/ts.yaml",
            data={"tags": {"lang": "typescript"}},
            metadata={"tags": {"lang": "typescript"}},
        ),
        make_document(id="architecture", kind="architecture", path="docs/design/architecture.yaml"),
        make_document(id="prompts/x", kind="prompts", path="prompts/x.md"),
    ]
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [tab.title for tab in tabs] == ["規約", "設計書", "プロンプト"]
    assert [(item.kind, item.title) for item in tabs[0].items] == [
        ("group", "python"),
        ("group", "typescript"),
    ]
    architecture = tabs[1].items[0]
    assert (architecture.kind, architecture.title) == ("group", "アーキテクチャ")
    assert (architecture.items[0].kind, architecture.items[0].path) == (
        "page",
        "docs/design/architecture",
    )
    assert [tab.active for tab in tabs] == [False, False, False]


def test_build_nav_when_no_nav(
    make_view: Callable[..., SourceView],
    make_document: Callable[..., Document],
) -> None:
    """nav が無いときは行ごとのタブをフォルダでまとめる（正常系）。"""
    # 準備
    tables = [
        DocumentRow(id="docs", paths=["docs/**/*.yaml"], schema={}),
        DocumentRow(id="notes", paths=["notes/*.md"], schema={}),
    ]
    view = make_view(documents=tables)
    documents = [
        make_document(id="a", kind="docs", path="docs/a.yaml"),
        make_document(id="b", kind="docs", path="docs/sub/b.yaml"),
        make_document(id="c", kind="notes", path="notes/c.md"),
    ]
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [tab.title for tab in tabs] == ["docs", "notes"]
    assert [_shape(item) for item in tabs[0].items] == ["docs/a", ("sub", ["docs/sub/b"])]
    assert [_shape(item) for item in tabs[1].items] == ["notes/c"]


GUIDE_SCHEMA: PlainDict = {
    "properties": {"path": {"type": "string"}, "name": {"type": "string"}},
}


def _guide_nav() -> PlainDict:
    return {
        "tabs": [
            {
                "title": "使い方",
                "items": [
                    {
                        "auto": {
                            "document": "guide",
                            "filter": {"field": "category", "op": "eq", "values": ["使い方"]},
                        }
                    }
                ],
            }
        ]
    }


def test_build_nav_when_metadata_filter(
    make_view: Callable[..., SourceView], make_document: Callable[..., Document]
) -> None:
    """行の metadata で対応付けた共通のキーで絞る auto（正常系）。"""
    # 準備
    row = DocumentRow(
        id="guide",
        paths=["guide/files.yml"],
        schema=GUIDE_SCHEMA,
        records="files",
        metadata={"category": "category"},
    )
    view = make_view(documents=[row], nav=_guide_nav())
    documents = [
        make_document(
            id="guide/a.md",
            kind="guide",
            path="guide/files.yml",
            record_index=0,
            data={"path": "a.md", "category": "使い方"},
            metadata={"id": "guide/a.md"},
        ),
        make_document(
            id="guide/b.md",
            kind="guide",
            path="guide/files.yml",
            record_index=1,
            data={"path": "b.md", "category": "はじめに"},
            metadata={"id": "guide/b.md"},
        ),
    ]
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [(item.kind, item.path) for item in tabs[0].items] == [
        ("page", "guide/files/guide/a.md")
    ]


def test_build_nav_when_metadata_column_renamed(
    make_view: Callable[..., SourceView], make_document: Callable[..., Document]
) -> None:
    """共通のキーと列名が違う対応付けで絞る auto（正常系）。"""
    # 準備
    row = DocumentRow(
        id="guide",
        paths=["guide/files.yml"],
        schema=GUIDE_SCHEMA,
        records="files",
        metadata={"category": "section"},
    )
    view = make_view(documents=[row], nav=_guide_nav())
    documents = [
        make_document(
            id="guide/a.md",
            kind="guide",
            path="guide/files.yml",
            record_index=0,
            data={"path": "a.md", "section": "使い方"},
            metadata={"id": "guide/a.md"},
        ),
        make_document(
            id="guide/b.md",
            kind="guide",
            path="guide/files.yml",
            record_index=1,
            data={"path": "b.md", "section": "はじめに"},
            metadata={"id": "guide/b.md"},
        ),
    ]
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [(item.kind, item.path) for item in tabs[0].items] == [
        ("page", "guide/files/guide/a.md")
    ]


def test_build_nav_when_group_by_folder(
    make_view: Callable[..., SourceView],
    make_document: Callable[..., Document],
) -> None:
    """フォルダでまとめる auto と手で記載した page の重なり（正常系）。"""
    # 準備
    nav = {
        "tabs": [
            {
                "title": "ルール",
                "items": [
                    {"group": "共通", "items": [{"page": "rules/common"}]},
                    {"auto": {"document": "rules", "group_by": "@folder"}},
                ],
            }
        ]
    }
    view = make_view(documents=_folder_tables(), nav=nav)
    documents = _rule_documents(
        make_document,
        [
            "rules/common.yaml",
            "rules/lang/index.yaml",
            "rules/lang/ts.yaml",
            "rules/lang/py/style.yaml",
        ],
    )
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [_shape(item) for item in tabs[0].items] == [
        ("共通", ["rules/common"]),
        ("lang", ["rules/lang/index", "rules/lang/ts", ("py", ["rules/lang/py/style"])]),
    ]


def test_build_nav_when_folder_depth(
    make_view: Callable[..., SourceView],
    make_document: Callable[..., Document],
) -> None:
    """folder_depth で階層の数を制限する（正常系）。"""
    # 準備
    auto = {"document": "rules", "group_by": "@folder", "folder_depth": 1}
    nav = {"tabs": [{"title": "ルール", "items": [{"auto": auto}]}]}
    view = make_view(documents=_folder_tables(), nav=nav)
    documents = _rule_documents(make_document, ["rules/lang/py/style.yaml"])
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [_shape(item) for item in tabs[0].items] == [("lang", ["rules/lang/py/style"])]


@pytest.mark.parametrize(
    "folder_depth",
    [
        pytest.param(0, id="zero"),
        pytest.param(-1, id="negative"),
        pytest.param(True, id="bool"),
        pytest.param("1", id="string"),
        pytest.param(1.5, id="float"),
    ],
)
def test_build_nav_when_invalid_folder_depth(
    folder_depth: PlainValue,
    make_view: Callable[..., SourceView],
    make_document: Callable[..., Document],
) -> None:
    """不正な folder_depth は階層の数を制限しない（正常系）。"""
    # 準備
    auto = {"document": "rules", "group_by": "@folder", "folder_depth": folder_depth}
    nav = {"tabs": [{"title": "ルール", "items": [{"auto": auto}]}]}
    view = make_view(documents=_folder_tables(), nav=nav)
    documents = _rule_documents(make_document, ["rules/lang/py/style.yaml"])
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [_shape(item) for item in tabs[0].items] == [("lang", [("py", ["rules/lang/py/style"])])]


def test_build_nav_when_group_by_common_keys(
    make_view: Callable[..., SourceView], make_document: Callable[..., Document]
) -> None:
    """共通のキーと行の metadata で対応付けたキーでまとめる auto（正常系）。"""
    # 準備
    row = DocumentRow(
        id="guide",
        paths=["guide/files.yml"],
        schema=GUIDE_SCHEMA,
        records="files",
        metadata={"category": "section"},
    )
    nav = {
        "tabs": [
            {"title": "主題", "items": [{"auto": {"document": "guide", "group_by": "main_tags"}}]},
            {"title": "分類", "items": [{"auto": {"document": "guide", "group_by": "category"}}]},
        ]
    }
    view = make_view(documents=[row], nav=nav)
    documents = [
        make_document(
            id="guide/a.md",
            kind="guide",
            path="guide/files.yml",
            record_index=0,
            data={"path": "a.md", "section": "使い方"},
            metadata={"id": "guide/a.md", "main_tags": ["topic:a"]},
        ),
        make_document(
            id="guide/b.md",
            kind="guide",
            path="guide/files.yml",
            record_index=1,
            data={"path": "b.md", "section": "使い方"},
            metadata={"id": "guide/b.md", "main_tags": ["topic:b"]},
        ),
        make_document(
            id="guide/c.md",
            kind="guide",
            path="guide/files.yml",
            record_index=2,
            data={"path": "c.md"},
            metadata={"id": "guide/c.md"},
        ),
    ]
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [_shape(item) for item in tabs[0].items] == [
        ("a", ["guide/files/guide/a.md"]),
        ("b", ["guide/files/guide/b.md"]),
        ("その他", ["guide/files/guide/c.md"]),
    ]
    assert [_shape(item) for item in tabs[1].items] == [
        ("使い方", ["guide/files/guide/a.md", "guide/files/guide/b.md"]),
        ("その他", ["guide/files/guide/c.md"]),
    ]


def test_build_nav_when_group_by_main_tag_path(
    make_view: Callable[..., SourceView], make_document: Callable[..., Document]
) -> None:
    """main_tags に対応付けた項目のパスでまとめる auto（正常系）。"""
    # 準備
    row = DocumentRow(
        id="rules",
        paths=["rules/*.yaml"],
        schema={},
        metadata={"tags": "tags[].name", "main_tags": "tags[main].name"},
    )
    nav = {
        "tabs": [
            {
                "title": "規約",
                "items": [{"auto": {"document": "rules", "group_by": "tags[main].name"}}],
            }
        ]
    }
    view = make_view(documents=[row], nav=nav)
    documents = [
        make_document(
            id=name,
            kind="rules",
            path=f"rules/{name}.yaml",
            data={"tags": [{"name": tag, "main": True}, {"name": "topic:sub"}]},
        )
        for name, tag in [
            ("r1", "topic:a"),
            ("r2", "action:a"),
            ("r3", "topic:x:y"),
            ("r4", "b"),
            ("r5", "topic:"),
        ]
    ]
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [_shape(item) for item in tabs[0].items] == [
        ("a", ["rules/r1", "rules/r2"]),
        ("x:y", ["rules/r3"]),
        ("b", ["rules/r4"]),
        ("その他", ["rules/r5"]),
    ]


def test_build_nav_when_group_by_all_tags(
    make_view: Callable[..., SourceView], make_document: Callable[..., Document]
) -> None:
    """全てのタグでまとめる auto は接頭辞を残す（正常系）。"""
    # 準備
    row = DocumentRow(
        id="rules",
        paths=["rules/*.yaml"],
        schema={},
        metadata={"tags": "tags[].name", "main_tags": "tags[main].name"},
    )
    nav = {
        "tabs": [{"title": "規約", "items": [{"auto": {"document": "rules", "group_by": "tags"}}]}]
    }
    view = make_view(documents=[row], nav=nav)
    documents = [
        make_document(
            id="r1",
            kind="rules",
            path="rules/r1.yaml",
            data={"tags": [{"name": "topic:a", "main": True}, {"name": "action:a"}]},
            metadata={"tags": ["topic:a", "action:a"], "main_tags": ["topic:a"]},
        )
    ]
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [_shape(item) for item in tabs[0].items] == [
        ("topic:a", ["rules/r1"]),
        ("action:a", ["rules/r1"]),
    ]


def test_build_nav_when_group_by_tag_prefix(
    make_view: Callable[..., SourceView], make_document: Callable[..., Document]
) -> None:
    """接頭辞つきの文字列のタグの値でまとめる auto（正常系）。"""
    # 準備
    row = DocumentRow(
        id="pr",
        paths=["pr/files.yml"],
        schema=GUIDE_SCHEMA,
        records="files",
    )
    nav = {
        "tabs": [{"title": "PR", "items": [{"auto": {"document": "pr", "group_by": "tags.pr"}}]}]
    }
    view = make_view(documents=[row], nav=nav)
    documents = [
        make_document(
            id="pr/a.md",
            kind="pr",
            path="pr/files.yml",
            record_index=0,
            data={"path": "a.md"},
            metadata={"id": "pr/a.md", "tags": ["topic:pr", "pr:1"]},
        ),
        make_document(
            id="pr/b.md",
            kind="pr",
            path="pr/files.yml",
            record_index=1,
            data={"path": "b.md"},
            metadata={"id": "pr/b.md", "tags": ["pr:1", "pr:2:x"]},
        ),
        make_document(
            id="pr/c.md",
            kind="pr",
            path="pr/files.yml",
            record_index=2,
            data={"path": "c.md"},
            metadata={"id": "pr/c.md", "tags": ["topic:pr", "pr:"]},
        ),
    ]
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [_shape(item) for item in tabs[0].items] == [
        ("1", ["pr/files/pr/a.md", "pr/files/pr/b.md"]),
        ("2:x", ["pr/files/pr/b.md"]),
        ("その他", ["pr/files/pr/c.md"]),
    ]


def test_build_nav_when_group_by_yaml_kind(
    make_view: Callable[..., SourceView], make_document: Callable[..., Document]
) -> None:
    """共通のキーでない kind は文書の YAML の値でまとめる auto（正常系）。"""
    # 準備
    row = DocumentRow(id="libs", paths=["docs/library/*.yaml"], schema={})
    nav = {
        "tabs": [
            {"title": "ライブラリ", "items": [{"auto": {"document": "libs", "group_by": "kind"}}]}
        ]
    }
    view = make_view(documents=[row], nav=nav)
    documents = [
        make_document(id="cli", kind="libs", path="docs/library/cli.yaml", data={"kind": "CLI"}),
        make_document(
            id="lib", kind="libs", path="docs/library/lib.yaml", data={"kind": "ライブラリ"}
        ),
    ]
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [_shape(item) for item in tabs[0].items] == [
        ("CLI", ["docs/library/cli"]),
        ("ライブラリ", ["docs/library/lib"]),
    ]


def _shape(item: NavItem) -> PlainValue:
    """項目を、page はパス、group は（名前・子の並び）にして返却する。"""
    if item.kind == "page":
        return item.path
    return (item.title, [_shape(child) for child in item.items])


def _folder_tables() -> list[DocumentRow]:
    """`paths: [rules/**/*.yaml]` の行 `rules` を返却する。"""
    return [DocumentRow(id="rules", paths=["rules/**/*.yaml"], schema={})]


def _rule_documents(make_document: Callable[..., Document], paths: list[str]) -> list[Document]:
    """行 `rules` の文書を、ファイル名を ID にして作る。"""
    return [
        make_document(
            id=Path(path).stem if Path(path).stem != "index" else "lang-index",
            kind="rules",
            path=path,
        )
        for path in paths
    ]


def test_folder_items(make_document: Callable[..., Document]) -> None:
    """入れ子のフォルダと並び（正常系）。"""
    # 準備
    rows = {row.id: row for row in _folder_tables()}
    documents = _rule_documents(
        make_document,
        [
            "rules/z.yaml",
            "rules/a.yaml",
            "rules/lang/ts.yaml",
            "rules/lang/index.yaml",
            "rules/lang/py/style.yaml",
            "rules/b/x.yaml",
        ],
    )
    # 実行
    items = nav_module.folder_items(documents, rows=rows)
    # 検証
    assert [_shape(item) for item in items] == [
        "rules/a",
        "rules/z",
        ("b", ["rules/b/x"]),
        ("lang", ["rules/lang/index", "rules/lang/ts", ("py", ["rules/lang/py/style"])]),
    ]


def test_folder_items_when_multiple_globs(make_document: Callable[..., Document]) -> None:
    """先に並ぶ glob の起点を使用する（正常系）。"""
    # 準備
    row = DocumentRow(
        id="docs",
        paths=["docs/guide/**/*.md", "docs/**/*.md"],
        schema={},
    )
    documents = [make_document(id="a", kind="docs", path="docs/guide/start/a.md")]
    # 実行
    items = nav_module.folder_items(documents, rows={"docs": row})
    # 検証
    assert [_shape(item) for item in items] == [("start", ["docs/guide/start/a"])]


def _record_documents(
    make_document: Callable[..., Document], kind: str, body_paths: list[str]
) -> list[Document]:
    """管理用の YAML の行 `kind` の文書を、本文のファイルのパスを ID にして作る。"""
    return [
        make_document(
            id=body_path,
            kind=kind,
            path=f"{kind}/files.yaml",
            record_index=index,
            body_path=body_path,
        )
        for index, body_path in enumerate(body_paths)
    ]


def _record_row(kind: str) -> DocumentRow:
    """管理用の YAML の行 `kind` を返却する。"""
    return DocumentRow(id=kind, paths=[f"{kind}/files.yaml"], schema={}, records="files")


def test_folder_items_when_records(make_document: Callable[..., Document]) -> None:
    """管理用の YAML の行の文書を本文のファイルのフォルダでまとめる（正常系）。"""
    # 準備
    documents = _record_documents(
        make_document,
        "code",
        [
            "src/app/top.py",
            "src/app/api/route.py",
            "src/app/api/index.yaml",
            "src/app/api/auth.py",
            "src/app/api/v1/user.py",
            "src/app/lib/util.py",
        ],
    )
    # 実行
    items = nav_module.folder_items(documents, rows={"code": _record_row("code")})
    # 検証
    assert [_shape(item) for item in items] == [
        "code/files/src/app/top.py",
        (
            "api",
            [
                "code/files/src/app/api/index.yaml",
                "code/files/src/app/api/auth.py",
                "code/files/src/app/api/route.py",
                ("v1", ["code/files/src/app/api/v1/user.py"]),
            ],
        ),
        ("lib", ["code/files/src/app/lib/util.py"]),
    ]


def test_folder_items_when_record_without_body(make_document: Callable[..., Document]) -> None:
    """本文のファイルを持たない文書は group に入れない（正常系）。"""
    # 準備
    documents = [
        *_record_documents(make_document, "code", ["src/app/api/route.py", "src/app/lib/util.py"]),
        make_document(
            id="no-body", kind="code", path="code/files.yaml", record_index=2, body_path=None
        ),
    ]
    # 実行
    items = nav_module.folder_items(documents, rows={"code": _record_row("code")})
    # 検証
    assert [_shape(item) for item in items] == [
        "code/files/no-body",
        ("api", ["code/files/src/app/api/route.py"]),
        ("lib", ["code/files/src/app/lib/util.py"]),
    ]


def test_folder_items_when_records_of_multiple_rows(
    make_document: Callable[..., Document],
) -> None:
    """起点を文書の行ごとに決める（正常系）。"""
    # 準備
    documents = [
        *_record_documents(make_document, "code", ["src/app/api/route.py", "src/app/lib/util.py"]),
        *_record_documents(
            make_document, "test", ["tests/unit/api/test_route.py", "tests/unit/conftest.py"]
        ),
    ]
    rows = {"code": _record_row("code"), "test": _record_row("test")}
    # 実行
    items = nav_module.folder_items(documents, rows=rows)
    # 検証
    assert [_shape(item) for item in items] == [
        "test/files/tests/unit/conftest.py",
        ("api", ["code/files/src/app/api/route.py", "test/files/tests/unit/api/test_route.py"]),
        ("lib", ["code/files/src/app/lib/util.py"]),
    ]


def test_folder_items_when_depth(make_document: Callable[..., Document]) -> None:
    """階層の数を制限する（正常系）。"""
    # 準備
    documents = [
        *_rule_documents(
            make_document,
            [
                "rules/a.yaml",
                "rules/lang/api/index.yaml",
                "rules/lang/index.yaml",
                "rules/lang/ts.yaml",
                "rules/lang/py/style.yaml",
            ],
        ),
        *_record_documents(make_document, "code", ["src/app/top.py", "src/app/api/v1/user.py"]),
    ]
    rows = {"rules": _folder_tables()[0], "code": _record_row("code")}
    # 実行
    items = nav_module.folder_items(documents, rows=rows, depth=1)
    # 検証
    assert [_shape(item) for item in items] == [
        "code/files/src/app/top.py",
        "rules/a",
        ("api", ["code/files/src/app/api/v1/user.py"]),
        (
            "lang",
            ["rules/lang/index", "rules/lang/api/index", "rules/lang/py/style", "rules/lang/ts"],
        ),
    ]


def _page_item(title: str, path: str, **overrides: object) -> NavItem:
    """page の項目を作る。"""
    construct = cast("Callable[..., NavItem]", NavItem)
    return construct(kind="page", title=title, path=path, **overrides)


def _group_item(title: str, items: list[NavItem]) -> NavItem:
    """group の項目を作る。"""
    return NavItem(kind="group", title=title, items=items)


def test_mark_nav_changes() -> None:
    """追加・変更・変わっていない文書（正常系）。"""
    # 準備
    tabs = [
        NavTab(
            title="設計書",
            active=True,
            items=[_page_item("A", "docs/a"), _page_item("B", "docs/b"), _page_item("C", "docs/c")],
        )
    ]
    base_tabs = [
        NavTab(
            title="設計書",
            active=True,
            items=[_page_item("A", "docs/a"), _page_item("B", "docs/b")],
        )
    ]
    # 実行
    result = mark_nav_changes(
        tabs,
        base_tabs,
        versions={"docs/a": "v2", "docs/b": "v1", "docs/c": "v1"},
        base_versions={"docs/a": "v1", "docs/b": "v1"},
    )
    # 検証
    changes = {item.path: item.change for item in result[0].items}
    assert changes == {"docs/a": "modified", "docs/b": None, "docs/c": "added"}
    assert all(item.change is None for item in tabs[0].items)


def test_mark_nav_changes_when_deleted() -> None:
    """削除した文書を比較元の位置に差し込む（正常系）。"""
    # 準備
    tabs = [
        NavTab(
            title="設計書",
            active=True,
            items=[_group_item("設計", [_page_item("A", "docs/a"), _page_item("B", "docs/b")])],
        )
    ]
    base_tabs = [
        NavTab(
            title="設計書",
            active=True,
            items=[
                _group_item(
                    "設計",
                    [
                        _page_item("A", "docs/a"),
                        _page_item("X", "docs/x"),
                        _page_item("B", "docs/b"),
                    ],
                )
            ],
        )
    ]
    versions = {"docs/a": "v1", "docs/b": "v1"}
    # 実行
    result = mark_nav_changes(
        tabs, base_tabs, versions=versions, base_versions={**versions, "docs/x": "v1"}
    )
    # 検証
    items = result[0].items[0].items
    assert [(item.path, item.change) for item in items] == [
        ("docs/a", None),
        ("docs/x", "deleted"),
        ("docs/b", None),
    ]


def test_mark_nav_changes_when_group_missing() -> None:
    """比較元にだけある group の文書（正常系）。"""
    # 準備
    tabs = [NavTab(title="設計書", active=True, items=[_page_item("A", "docs/a")])]
    base_tabs = [
        NavTab(
            title="設計書",
            active=True,
            items=[_page_item("A", "docs/a"), _group_item("旧", [_page_item("Y", "docs/y")])],
        )
    ]
    # 実行
    result = mark_nav_changes(
        tabs,
        base_tabs,
        versions={"docs/a": "v1"},
        base_versions={"docs/a": "v1", "docs/y": "v1"},
    )
    # 検証
    last = result[0].items[-1]
    assert (last.path, last.change) == ("docs/y", "deleted")


MCP_FILTER = {"field": "tags", "op": "eq", "values": ["mcp"]}


def _tagged_documents(make_document: Callable[..., Document]) -> list[Document]:
    """`tags: [mcp]` の文書を rules と notes に 1 件ずつ、タグの無い文書を rules に 1 件作る。"""
    return [
        make_document(
            id="rule-mcp",
            kind="rules",
            path="docs/rule/mcp.yaml",
            data={"tags": ["mcp"]},
            metadata={"tags": ["mcp"]},
        ),
        make_document(id="rule-plain", kind="rules", path="docs/rule/plain.yaml"),
        make_document(
            id="notes/mcp",
            kind="prompts",
            path="prompts/mcp.md",
            data={"tags": ["mcp"]},
            metadata={"tags": ["mcp"]},
        ),
    ]


def test_build_nav_when_filter(
    make_view: Callable[..., SourceView],
    make_document: Callable[..., Document],
) -> None:
    """条件で絞った auto（正常系）。"""
    # 準備
    nav = {
        "tabs": [
            {"title": "mcp", "items": [{"auto": {"filter": MCP_FILTER}}]},
            {
                "title": "規約の mcp",
                "items": [{"auto": {"document": "rules", "filter": MCP_FILTER}}],
            },
        ]
    }
    view = make_view(documents=_tables(), nav=nav)
    # 実行
    tabs = build_nav(view, _tagged_documents(make_document))
    # 検証
    assert [(item.kind, item.path) for item in tabs[0].items] == [
        ("page", "docs/rule/mcp"),
        ("page", "prompts/mcp"),
    ]
    assert [(item.kind, item.path) for item in tabs[1].items] == [("page", "docs/rule/mcp")]


OWNER_FILTER = {"field": "owner", "op": "eq", "values": ["alice"]}


# records の行の 1 要素のスキーマ
PRIORITY_SCHEMA: PlainDict = {
    "properties": {"path": {"type": "string"}, "priority": {"type": "integer"}},
}


def test_build_nav_when_records_filter(
    make_view: Callable[..., SourceView], make_document: Callable[..., Document]
) -> None:
    """records の行の 1 行の項目で絞った auto（正常系）。"""
    # 準備
    nav = {
        "tabs": [
            {
                "title": "メモ",
                "items": [
                    {
                        "auto": {
                            "document": "notes",
                            "filter": {"field": "priority", "op": "gte", "values": ["10"]},
                        }
                    }
                ],
            }
        ]
    }
    row = DocumentRow(
        id="notes", paths=["notes/files.yaml"], schema=PRIORITY_SCHEMA, records="files"
    )
    view = make_view(documents=[row], nav=nav)
    documents = [
        make_document(
            id=f"notes/{name}.md",
            kind="notes",
            path="notes/files.yaml",
            record_index=index,
            data={"path": f"{name}.md", "priority": priority},
            metadata={"id": f"notes/{name}.md"},
        )
        for index, (name, priority) in enumerate([("a", 10), ("b", 9)])
    ]
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [(item.kind, item.path) for item in tabs[0].items] == [
        ("page", "notes/files/notes/a.md")
    ]


def test_build_nav_when_excluded(
    make_view: Callable[..., SourceView],
    make_document: Callable[..., Document],
) -> None:
    """検索から除外される文書（正常系）。"""
    # 準備
    nav = {
        "tabs": [
            {"title": "規約", "items": [{"auto": {"document": "rules"}}]},
            {"title": "設計書", "items": [{"page": "architecture"}]},
        ]
    }
    view = make_view(documents=_tables(), nav=nav)
    documents = [
        make_document(id="a", kind="rules", path="docs/rule/a.yaml"),
        make_document(id="b", kind="rules", path="docs/rule/b.yaml", excluded=True),
        make_document(
            id="architecture",
            kind="architecture",
            path="docs/design/architecture.yaml",
            excluded=True,
        ),
    ]
    # 実行
    tabs = build_nav(view, documents)
    # 検証
    assert [(item.path, item.excluded) for item in tabs[0].items] == [
        ("docs/rule/a", False),
        ("docs/rule/b", True),
    ]
    assert [(item.path, item.excluded) for item in tabs[1].items] == [
        ("docs/design/architecture", True)
    ]


def test_row_title() -> None:
    """行の title（正常系）。"""
    # 準備
    row = DocumentRow(id="memo", paths=["memo/*.yaml"], schema={}, title="メモ")
    # 実行
    title = row_title(row)
    # 検証
    assert title == "メモ"


def test_row_title_when_no_title() -> None:
    """title を持たない行（正常系）。"""
    # 準備
    row = DocumentRow(id="log", paths=["log/*.yaml"], schema={})
    # 実行
    title = row_title(row)
    # 検証
    assert title == "log"
