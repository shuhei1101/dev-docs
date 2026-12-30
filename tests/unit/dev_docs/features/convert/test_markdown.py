from __future__ import annotations

import re
from collections.abc import Callable
from datetime import UTC, datetime
from urllib.parse import quote

import pytest

from dev_docs.features.convert.markdown import (
    heading_anchors,
    item_heading,
    render_attributes,
    render_table,
    schema_to_markdown,
)
from dev_docs.features.convert.schema_node import SchemaNode
from dev_docs.features.convert.types import DiagramHead, DocumentLink, ItemHeading, RenderContext
from dev_docs.integrations.project_index.types import IndexedDocument as Document
from dev_docs.shared.plain_value import PlainDict

CONTEXT = RenderContext(links={}, issue_url=None, path="rules/doc-1.yaml")
HEAD = DiagramHead(title="図", scope="文書", updated="-")
NO_SCHEMA = SchemaNode.of({})
MARKDOWN_SCHEMA = SchemaNode.of({"contentMediaType": "text/markdown"})
LINK_CONTEXT = RenderContext(
    links={"a": DocumentLink(title="A", path="docs/a_1.yaml")},
    issue_url=None,
    path="docs/b.yaml",
    source="sample",
    image_ref="abc",
    repository="o/r",
    served_paths=frozenset({"docs/a_1.yaml"}),
)

ITEMS_SCHEMA: PlainDict = {
    "properties": {
        "name": {"type": "string"},
        "items": {
            "type": "array",
            "title": "一覧",
            "x-heading": "一覧",
            "x-shape": "table",
            "items": {
                "type": "object",
                "properties": {"id": {"title": "ID"}, "name": {"title": "名前"}},
            },
        },
    }
}


def test_schema_to_markdown(make_document: Callable[..., Document]) -> None:
    """見出しと表（正常系）。"""
    # 準備
    document = make_document(
        data={"name": "N", "items": [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}]}
    )
    # 実行
    result = schema_to_markdown(document, ITEMS_SCHEMA, CONTEXT)
    # 検証
    assert result.index("# N") < result.index("## 一覧") < result.index("| ID | 名前 |")


def test_schema_to_markdown_when_sections(make_document: Callable[..., Document]) -> None:
    """セクションの見出しの深さ（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "name": {"type": "string"},
            "groups": {
                "type": "array",
                "x-heading": "グループ",
                "x-shape": "sections",
                "x-key": "name",
                "items": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string"},
                        "detail": {"type": "string", "x-heading": "詳細"},
                    },
                },
            },
        }
    }
    document = make_document(data={"name": "N", "groups": [{"name": "G1", "detail": "text"}]})
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert "\n### G1\n" in result
    assert "\n#### 詳細\n" in result


def test_schema_to_markdown_when_no_schema(make_document: Callable[..., Document]) -> None:
    """スキーマが無い（正常系）。"""
    # 準備
    document = make_document(data={"name": "N", "text": "t", "tags": ["a", "b"], "obj": {"k": "v"}})
    # 実行
    result = schema_to_markdown(document, {}, CONTEXT)
    # 検証
    assert "**text**: t" in result
    assert "- a" in result
    assert "- b" in result
    assert "**k**: v" in result


def test_schema_to_markdown_when_title_and_lead(make_document: Callable[..., Document]) -> None:
    """見出しとリードのキー（正常系）。"""
    # 準備
    document = make_document(data={"title": "A", "lead": "B"})
    # 実行
    result = schema_to_markdown(document, {}, CONTEXT)
    # 検証
    assert result.startswith("# A\n\nB\n")
    assert "**title**" not in result
    assert "**lead**" not in result


def test_schema_to_markdown_when_hidden(make_document: Callable[..., Document]) -> None:
    """内部向けのキー（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "docs_index": {"type": "boolean", "title": "索引", "x-hidden": True},
            "items": {
                "type": "array",
                "x-shape": "table",
                "items": {
                    "properties": {
                        "name": {"title": "名前"},
                        "secret": {"title": "内部", "x-hidden": True},
                    }
                },
            },
        }
    }
    document = make_document(
        data={"name": "N", "docs_index": True, "items": [{"name": "a", "secret": "zzz"}]}
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert "索引" not in result
    assert "内部" not in result
    assert "zzz" not in result


def test_schema_to_markdown_when_attributes(make_document: Callable[..., Document]) -> None:
    """スカラーの並び（正常系）。"""
    # 準備
    three = make_document(data={"name": "N", "a": "1", "b": "2", "c": "3"})
    two = make_document(data={"name": "N", "a": "1", "b": "2"})
    # 実行
    three_result = schema_to_markdown(three, {}, CONTEXT)
    two_result = schema_to_markdown(two, {}, CONTEXT)
    # 検証
    assert "| 項目 | 値 |" in three_result
    assert "| a | 1 |" in three_result
    assert "**a**" not in three_result
    assert "| 項目 | 値 |" not in two_result
    assert "**a**: 1" in two_result


def test_schema_to_markdown_when_multiline(make_document: Callable[..., Document]) -> None:
    """複数行の値（正常系）。"""
    # 準備
    schema = {"properties": {"run": {"type": "string", "title": "全件実行"}}}
    document = make_document(data={"name": "N", "run": "```bash\nuv run pytest\n```"})
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert "**全件実行**\n\n```bash\nuv run pytest\n```" in result
    assert "**全件実行**: ```" not in result


def test_schema_to_markdown_when_sections_markdown_body(
    make_document: Callable[..., Document],
) -> None:
    """セクション要素の Markdown 本文（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "name": {"type": "string"},
            "items": {
                "type": "array",
                "x-heading": "項目",
                "x-shape": "sections",
                "x-key": "name",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "x-hidden": True},
                        "name": {"type": "string"},
                        "body": {
                            "type": "string",
                            "title": "本文",
                            "contentMediaType": "text/markdown",
                        },
                        "note": {"type": "string", "title": "補足"},
                    },
                },
            },
        }
    }
    document = make_document(
        data={
            "name": "N",
            "items": [
                {"id": "i1", "name": "e1", "body": "- a"},
                {"id": "i2", "name": "e2", "body": "- b", "note": "n"},
            ],
        }
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert "### e1\n\n- a\n\n### e2\n\n**本文**\n\n- b\n\n**補足**: n" in result


def test_schema_to_markdown_when_sections_single_child(
    make_document: Callable[..., Document],
) -> None:
    """セクション要素の子が 1 つ（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "name": {"type": "string"},
            "items": {
                "type": "array",
                "x-heading": "項目",
                "x-shape": "sections",
                "x-key": "name",
                "items": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string"},
                        "note": {"type": "string", "title": "補足"},
                    },
                },
            },
        }
    }
    document = make_document(data={"name": "N", "items": [{"name": "e1", "note": "x\ny"}]})
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert "### e1\n\nx\ny" in result
    assert "**補足**" not in result


def test_schema_to_markdown_when_sections_attributes(
    make_document: Callable[..., Document],
) -> None:
    """Markdown の値を含むスカラーの並び（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "name": {"type": "string"},
            "items": {
                "type": "array",
                "x-heading": "関数",
                "x-shape": "sections",
                "x-key": "name",
                "items": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string"},
                        "kind": {"type": "string", "title": "種別"},
                        "description": {
                            "type": "string",
                            "title": "説明",
                            "contentMediaType": "text/markdown",
                        },
                        "side_effects": {
                            "type": "string",
                            "title": "副作用",
                            "contentMediaType": "text/markdown",
                        },
                        "scope": {"type": "string", "title": "公開範囲"},
                    },
                },
            },
        }
    }
    document = make_document(
        data={
            "name": "N",
            "items": [
                {
                    "name": "e1",
                    "kind": "関数",
                    "description": "説明文",
                    "side_effects": "書き込む",
                    "scope": "public",
                }
            ],
        }
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert result.count("| 項目 | 値 |") == 1
    assert (
        "| 種別 | 関数 |\n| 説明 | 説明文 |\n| 副作用 | 書き込む |\n| 公開範囲 | public |" in result
    )


def test_schema_to_markdown_when_sections_mapping(make_document: Callable[..., Document]) -> None:
    """辞書セクションの子（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "name": {"type": "string"},
            "notes": {
                "type": "object",
                "x-heading": "補足",
                "x-shape": "sections",
                "properties": {"steps": {"type": "array", "title": "手順の補足"}},
            },
        }
    }
    document = make_document(
        data={"name": "N", "notes": {"前提": "- a", "steps": ["x", "y"]}},
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert "### 前提\n\n- a" in result
    assert "### 手順の補足\n\n- x\n- y" in result
    assert "**前提**" not in result
    assert "**手順の補足**" not in result


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        pytest.param("- a", "**値**\n\n- a", id="bullet"),
        pytest.param("1. a", "**値**\n\n<!-- steps -->\n\n1. a\n\n<!-- /steps -->", id="ordered"),
        pytest.param("# a", "**値**\n\n# a", id="heading"),
        pytest.param("> a", "**値**\n\n> a", id="quote"),
        pytest.param("-1", "**値**: -1", id="negative_number"),
        pytest.param("#1", "**値**: #1", id="issue_number"),
        pytest.param(">= 1", r"**値**: \>= 1", id="comparison"),
    ],
)
def test_schema_to_markdown_when_block_start(
    make_document: Callable[..., Document], value: str, expected: str
) -> None:
    """ブロックで始まる 1 行の値（正常系）。"""
    # 準備
    schema = {"properties": {"value": {"type": "string", "title": "値"}}}
    document = make_document(data={"name": "N", "value": value})
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert result.rstrip().endswith(expected)


def test_schema_to_markdown_when_diagram(make_document: Callable[..., Document]) -> None:
    """図と元データの表（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "flow": {
                "title": "流れ",
                "x-shape": "diagram",
                "x-diagram": "flowchart",
                "properties": {
                    "nodes": {
                        "items": {
                            "properties": {
                                "id": {"title": "ID"},
                                "label": {"title": "表示"},
                                "kind": {"title": "種類"},
                            }
                        }
                    },
                    "edges": {
                        "items": {"properties": {"from": {"title": "元"}, "to": {"title": "先"}}}
                    },
                },
            }
        }
    }
    document = make_document(
        data={
            "name": "N",
            "flow": {
                "nodes": [
                    {"id": "a", "label": "A", "kind": "process"},
                    {"id": "b", "label": "B", "kind": "store"},
                ],
                "edges": [{"from": "a", "to": "b"}],
            },
        },
        updated=datetime(2026, 11, 3, 9, 0, 0, tzinfo=UTC),
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert "<!-- map: " in result
    assert "<!-- /map -->" in result
    assert (
        '<!-- table: {"kind": "data", "collapse": {"open": false}, '
        '"columns": {"ID": {"hidden": true}}} -->\n| 表示 | ID | 種類 |'
    ) in result
    assert '<!-- table: {"kind": "data", "collapse": {"open": false}} -->\n| 元 | 先 |' in result


def test_schema_to_markdown_when_er(make_document: Callable[..., Document]) -> None:
    """ER 図にテーブルの列を指定する（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "er": {"title": "ER 図", "x-shape": "diagram", "x-diagram": "er"},
            "tables": {"x-shape": "sections", "x-key": "name"},
        }
    }
    document = make_document(
        data={
            "name": "N",
            "er": {"entities": [{"name": "顧客"}]},
            "tables": [
                {
                    "name": "customers",
                    "title": "顧客",
                    "columns": [{"name": "id", "title": "顧客 ID", "type": "bigint"}],
                }
            ],
        }
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    match = re.search(r"<!-- map: .*?```mermaid\n(.*?)\n```", result, re.S)
    assert match is not None
    assert match.group(1).splitlines()[0] == "erDiagram"
    assert "bigint id" in match.group(1)


SCENARIO_SCHEMA: PlainDict = {
    "properties": {
        "name": {"type": "string"},
        "flow": {"x-heading": "処理の流れ"},
        "scenarios": {"x-shape": "sections", "x-key": "name"},
    }
}
SCENARIO_DATA: PlainDict = {
    "name": "N",
    "flow": "a",
    "scenarios": [{"name": "正常シナリオ"}],
}


def test_item_heading() -> None:
    """x-heading を持つ項目（正常系）。"""
    # 実行
    result = item_heading(SCENARIO_DATA, SCENARIO_SCHEMA, "flow")
    # 検証
    assert result == ItemHeading(text="処理の流れ", path="flow")


def test_item_heading_when_section() -> None:
    """sections の要素（正常系）。"""
    # 実行
    result = item_heading(SCENARIO_DATA, SCENARIO_SCHEMA, "scenarios[正常シナリオ]")
    # 検証
    assert result == ItemHeading(text="正常シナリオ", path="scenarios[0]")


def test_item_heading_when_not_heading() -> None:
    """見出しにならない項目と無い項目（正常系）。"""
    # 実行
    plain = item_heading(SCENARIO_DATA, SCENARIO_SCHEMA, "name")
    missing = item_heading(SCENARIO_DATA, SCENARIO_SCHEMA, "scenarios[無い]")
    # 検証
    assert plain is None
    assert missing is None


def test_item_heading_when_nested_brackets() -> None:
    """値に [ ] を含む sections の要素（正常系）。"""
    # 準備
    schema = {"properties": {"request": {"x-shape": "sections", "x-key": "name"}}}
    data = {"request": [{"name": "operations"}, {"name": "operations[].fields"}]}
    # 実行
    result = item_heading(data, schema, "request[operations[].fields]")
    # 検証
    assert result == ItemHeading(text="operations[].fields", path="request[1]")


@pytest.mark.parametrize(
    "item",
    [
        pytest.param("scenarios[正常シナリオ", id="unclosed"),
        pytest.param("scenarios[正常シナリオ]]", id="extra_close"),
        pytest.param("scenarios]正常シナリオ[", id="reversed"),
        pytest.param("scenarios[正常シナリオ]x", id="name_after_close"),
        pytest.param(".scenarios", id="empty_name"),
    ],
)
def test_item_heading_when_unbalanced_brackets(item: str) -> None:
    """記載方法の誤った項目のパス（異常系）。"""
    # 実行
    result = item_heading(SCENARIO_DATA, SCENARIO_SCHEMA, item)
    # 検証
    assert result is None


ORDER_SCHEMA = {"properties": {"functions": {"x-shape": "sections", "x-key": "name"}}}
ORDER_DATA = {
    "functions": [
        {"name": "main"},
        {"name": "sub"},
        {"name": "main"},
        {"name": "main#2"},
        {"name": "main"},
    ]
}


@pytest.mark.parametrize(
    ("item", "expected"),
    [
        pytest.param(
            "functions[main#3]", ItemHeading(text="main", path="functions[4]"), id="order"
        ),
        pytest.param(
            "functions[main#2]",
            ItemHeading(text="main#2", path="functions[3]"),
            id="same_value_first",
        ),
    ],
)
def test_item_heading_when_order(item: str, expected: ItemHeading) -> None:
    """同じ値の要素の順番（正常系）。"""
    # 実行
    result = item_heading(ORDER_DATA, ORDER_SCHEMA, item)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    "item",
    [
        pytest.param("functions[main#4]", id="over"),
        pytest.param("functions[main#0]", id="zero"),
        pytest.param("functions[none#1]", id="no_element"),
        pytest.param("functions[main#²]", id="superscript"),
    ],
)
def test_item_heading_when_order_out_of_range(item: str) -> None:
    """要素の数を超える順番（異常系）。"""
    # 実行
    result = item_heading(ORDER_DATA, ORDER_SCHEMA, item)
    # 検証
    assert result is None


@pytest.mark.parametrize(
    ("item", "expected"),
    [
        pytest.param(
            "notes[main.py の補足]",
            ItemHeading(text="main.py の補足", path="notes.main.py の補足"),
            id="key",
        ),
        pytest.param(
            "notes[steps]", ItemHeading(text="手順の補足", path="notes.steps"), id="title"
        ),
        pytest.param("notes[無い]", None, id="missing"),
    ],
)
def test_item_heading_when_dict_key(item: str, expected: ItemHeading | None) -> None:
    """辞書の sections のキー（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "notes": {"x-shape": "sections", "properties": {"steps": {"title": "手順の補足"}}}
        }
    }
    data = {"notes": {"main.py の補足": "補足の本文", "steps": "手順の本文"}}
    # 実行
    result = item_heading(data, schema, item)
    # 検証
    assert result == expected


def test_item_heading_when_consecutive_brackets() -> None:
    """続けて記載した [ ]（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "notes": {
                "x-shape": "sections",
                "properties": {"手順": {"x-shape": "sections", "x-key": "name"}},
            }
        }
    }
    data = {"notes": {"手順": [{"name": "準備"}]}}
    # 実行
    result = item_heading(data, schema, "notes[手順][準備]")
    # 検証
    assert result == ItemHeading(text="準備", path="notes.手順[0]")


@pytest.mark.parametrize(
    "item",
    [
        pytest.param("flow", id="name"),
        pytest.param("notes[steps]", id="dict_key"),
        pytest.param("scenarios[正常シナリオ]", id="inside_empty"),
    ],
)
def test_item_heading_when_empty(item: str) -> None:
    """値が空の子（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "flow": {"x-heading": "処理の流れ"},
            "notes": {"x-shape": "sections", "properties": {"steps": {"title": "手順の補足"}}},
            "scenarios": {"x-shape": "sections", "x-key": "name"},
        }
    }
    data: PlainDict = {"flow": "", "notes": {"steps": []}, "scenarios": {}}
    # 実行
    result = item_heading(data, schema, item)
    # 検証
    assert result is None


@pytest.mark.parametrize(
    "item",
    [
        pytest.param("flow", id="name"),
        pytest.param("notes[steps]", id="dict_key"),
        pytest.param("internal.items[a]", id="inside_hidden"),
    ],
)
def test_item_heading_when_hidden(item: str) -> None:
    """x-hidden の子（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "flow": {"x-heading": "処理の流れ", "x-hidden": True},
            "notes": {
                "x-shape": "sections",
                "properties": {"steps": {"title": "手順の補足", "x-hidden": True}},
            },
            "internal": {
                "x-hidden": True,
                "properties": {"items": {"x-shape": "sections", "x-key": "name"}},
            },
        }
    }
    data = {"flow": "a", "notes": {"steps": "b"}, "internal": {"items": [{"name": "a"}]}}
    # 実行
    result = item_heading(data, schema, item)
    # 検証
    assert result is None


# 本文の値 `body` の後ろに、`x-key` が `name` の `sections` の `functions` を持つ種類のスキーマ
ANCHOR_SCHEMA: PlainDict = {
    "properties": {
        "name": {"type": "string"},
        "secret": {"type": "string", "x-heading": "main", "x-hidden": True},
        "flow": {"type": "string", "x-heading": "main"},
        "body": {"type": "string", "title": "本文"},
        "functions": {"type": "array", "x-shape": "sections", "x-key": "name"},
    }
}


def test_heading_anchors(make_document: Callable[..., Document]) -> None:
    """同じ見出しの 2 つ目以降（正常系）。"""
    # 準備
    document = make_document(
        data={"name": "N", "functions": [{"name": "main"}, {"name": "sub"}, {"name": "main"}]}
    )
    # 実行
    result = heading_anchors(document, ANCHOR_SCHEMA)
    # 検証
    assert result == {"functions[0]": "main", "functions[1]": "sub", "functions[2]": "main-1"}


def test_heading_anchors_when_other_item(make_document: Callable[..., Document]) -> None:
    """別の項目の同じ文字の見出し（正常系）。"""
    # 準備
    document = make_document(data={"name": "N", "flow": "流れ", "functions": [{"name": "main"}]})
    # 実行
    result = heading_anchors(document, ANCHOR_SCHEMA)
    # 検証
    assert result == {"flow": "main", "functions[0]": "main-1"}


def test_heading_anchors_when_text_heading(make_document: Callable[..., Document]) -> None:
    """本文の値の中の見出し（正常系）。"""
    # 準備
    document = make_document(
        data={"name": "N", "body": "## main\n\n本文", "functions": [{"name": "main"}]}
    )
    # 実行
    result = heading_anchors(document, ANCHOR_SCHEMA)
    # 検証
    assert result == {"functions[0]": "main-1"}


def test_heading_anchors_when_code_block(make_document: Callable[..., Document]) -> None:
    """コードブロックの中の # の行（正常系）。"""
    # 準備
    document = make_document(
        data={"name": "N", "body": "```\n# main\n```", "functions": [{"name": "main"}]}
    )
    # 実行
    result = heading_anchors(document, ANCHOR_SCHEMA)
    # 検証
    assert result == {"functions[0]": "main"}


def test_heading_anchors_when_hidden(make_document: Callable[..., Document]) -> None:
    """見出しを出さない項目（正常系）。"""
    # 準備
    document = make_document(
        data={"name": "N", "secret": "秘密", "flow": "", "functions": [{"name": "main"}]}
    )
    # 実行
    result = heading_anchors(document, ANCHOR_SCHEMA)
    # 検証
    assert result == {"functions[0]": "main"}


def test_heading_anchors_when_not_atx(make_document: Callable[..., Document]) -> None:
    """ATX の見出しにならない # の行（正常系）。"""
    # 準備
    document = make_document(
        data={
            "name": "N",
            "body": "#main\n\n####### main\n\n    # main",
            "functions": [{"name": "main"}],
        }
    )
    # 実行
    result = heading_anchors(document, ANCHOR_SCHEMA)
    # 検証
    assert result == {"functions[0]": "main"}


def test_heading_anchors_when_closing_hashes(make_document: Callable[..., Document]) -> None:
    """閉じの # を持つ見出し（正常系）。"""
    # 準備
    document = make_document(
        data={"name": "N", "body": "## main ##\n\n本文", "functions": [{"name": "main"}]}
    )
    # 実行
    result = heading_anchors(document, ANCHOR_SCHEMA)
    # 検証
    assert result == {"functions[0]": "main-1"}


def test_heading_anchors_when_tilde_fence(make_document: Callable[..., Document]) -> None:
    """~~~ と長さの違う囲み（正常系）。"""
    # 準備
    document = make_document(
        data={
            "name": "N",
            "body": "~~~\n# main\n~~~\n\n````\n```\n# main\n````",
            "functions": [{"name": "main"}],
        }
    )
    # 実行
    result = heading_anchors(document, ANCHOR_SCHEMA)
    # 検証
    assert result == {"functions[0]": "main"}


def test_heading_anchors_when_same_as_title(make_document: Callable[..., Document]) -> None:
    """文書の名前と同じ文字の見出し（正常系）。"""
    # 準備
    document = make_document(data={"title": "main", "functions": [{"name": "main"}]})
    # 実行
    result = heading_anchors(document, ANCHOR_SCHEMA)
    # 検証
    assert result == {"functions[0]": "main"}


def test_schema_to_markdown_when_test_files(make_document: Callable[..., Document]) -> None:
    """対応テストファイル（正常系）。"""
    # 準備
    context = RenderContext(
        links={"tests/test_a.py": DocumentLink(title="test_a", path="tests/test_a.py")},
        issue_url=None,
        path="rules/doc-1.yaml",
    )
    schema = {"properties": {"test_file": {"type": "string", "title": "対応テストファイル"}}}
    document = make_document(data={"name": "N", "test_file": "tests/test_a.py"})
    # 実行
    result = schema_to_markdown(document, schema, context)
    # 検証
    assert '<!-- table: {"kind": "plain", "collapse": {"open": false}} -->' in result
    assert "| 対応テストファイル |" in result
    assert r"[test\_a](../tests/test_a.py)" in result


def test_schema_to_markdown_when_examples(make_document: Callable[..., Document]) -> None:
    """リクエスト例とレスポンス例（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "request_example": {"type": "string", "title": "リクエスト例"},
            "response_example": {"type": "string", "title": "レスポンス例"},
        }
    }
    document = make_document(
        data={"name": "N", "request_example": "GET /a", "response_example": "200"}
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    start, end = result.index("<!-- tabs -->"), result.index("<!-- /tabs -->")
    assert result.count("## リクエスト例", start, end) == 1
    assert result.count("## レスポンス例", start, end) == 1


def test_schema_to_markdown_when_foreign_key(make_document: Callable[..., Document]) -> None:
    """同じ文書のテーブルへの外部キー（正常系）。"""
    # 準備
    schema: PlainDict = {
        "properties": {
            "tables": {
                "x-shape": "sections",
                "x-key": "name",
                "items": {
                    "properties": {
                        "columns": {"x-heading": "カラム", "x-shape": "table", "items": {}},
                    }
                },
            }
        }
    }
    document = make_document(
        data={
            "name": "N",
            "tables": [
                {"name": "tasks", "title": "タスク", "columns": [{"name": "id"}]},
                {
                    "name": "comments",
                    "title": "コメント",
                    "columns": [{"name": "task_id", "foreign_key": {"table": "タスク.ID"}}],
                },
            ],
        }
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert "[タスク.ID](#tasks)" in result


def test_schema_to_markdown_when_foreign_key_physical_name(
    make_document: Callable[..., Document],
) -> None:
    """物理名で記載した同じ文書のテーブルへの外部キー（正常系）。"""
    # 準備
    schema: PlainDict = {
        "properties": {
            "tables": {
                "x-shape": "sections",
                "x-key": "name",
                "items": {
                    "properties": {
                        "columns": {"x-heading": "カラム", "x-shape": "table", "items": {}},
                    }
                },
            }
        }
    }
    document = make_document(
        data={
            "name": "N",
            "tables": [
                {"name": "tasks", "title": "タスク", "columns": [{"name": "id"}]},
                {
                    "name": "comments",
                    "title": "コメント",
                    "columns": [{"name": "task_id", "foreign_key": {"table": "tasks.id"}}],
                },
            ],
        }
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert "[tasks.id](#tasks)" in result


def test_schema_to_markdown_when_foreign_key_duplicate_heading(
    make_document: Callable[..., Document],
) -> None:
    """前に同じ文字の見出しがある同じ文書のテーブルへの外部キー（正常系）。"""
    # 準備
    schema: PlainDict = {
        "properties": {
            "summary": {"x-heading": "tasks"},
            "tables": {
                "x-shape": "sections",
                "x-key": "name",
                "items": {
                    "properties": {
                        "columns": {"x-heading": "カラム", "x-shape": "table", "items": {}},
                    }
                },
            },
        }
    }
    document = make_document(
        data={
            "name": "N",
            "summary": "概要",
            "tables": [
                {"name": "tasks", "title": "タスク", "columns": [{"name": "id"}]},
                {
                    "name": "comments",
                    "title": "コメント",
                    "columns": [{"name": "task_id", "foreign_key": {"table": "タスク.ID"}}],
                },
            ],
        }
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert "[タスク.ID](#tasks-1)" in result


def test_render_table() -> None:
    """セルの記載方法（正常系）。"""
    # 準備
    rows = [
        {"a": "x|y\nz", "b": ["a", "b"], "c": True},
        {"a": "p", "b": ["c"], "c": False},
    ]
    # 実行
    result = render_table(rows, NO_SCHEMA, table_key="rules:items", context=CONTEXT)
    # 検証
    assert result.startswith("<!-- dev-docs-table: rules:items -->")
    assert "x\\|y<br>z" in result
    assert "a・b" in result
    assert "| p | c |  |" in result
    assert "| ✓ |" in result


def test_render_table_when_no_table_key_markers() -> None:
    """表のキーのマーカーを出力しない（正常系）。"""
    # 準備
    rows = [
        {"a": "x|y\nz", "b": ["a", "b"], "c": True},
        {"a": "p", "b": ["c"], "c": False},
    ]
    context = RenderContext(
        links={}, issue_url=None, path="rules/doc-1.yaml", table_key_markers=False
    )
    # 実行
    result = render_table(rows, NO_SCHEMA, table_key="rules:items", context=context)
    # 検証
    default = render_table(rows, NO_SCHEMA, table_key="rules:items", context=CONTEXT)
    assert "<!-- dev-docs-table:" not in result
    assert result == default.replace("<!-- dev-docs-table: rules:items -->\n", "")


def test_render_table_when_objects() -> None:
    """オブジェクトのリストのセル（正常系）。"""
    # 準備
    context = RenderContext(
        links={
            "dev/er/ユーザー.yaml": DocumentLink(
                title="ER 図: ユーザー", path="dev/er/ユーザー.yaml"
            )
        },
        issue_url=None,
        path="dev/er/タスク.yaml",
        anchors={"タスク": "tasks"},
    )
    rows: list[PlainDict] = [
        {"name": "task_id", "foreign_key": {"table": "タスク.ID"}},
        {
            "name": "user_id",
            "foreign_key": {"table": "ユーザー/ユーザー.ID", "on_delete": "CASCADE"},
        },
        {"name": "other_id", "foreign_key": {"table": "不明.ID"}},
        {"name": "meta", "foreign_key": {"a": 1, "b": 2}},
    ]
    # 実行
    result = render_table(rows, NO_SCHEMA, table_key="er:columns", context=context)
    # 検証
    assert "[タスク.ID](#tasks)" in result
    assert f"[ユーザー/ユーザー.ID]({quote('ユーザー.yaml')})" in result
    assert r"| other\_id | 不明.ID |" in result
    assert "a: 1、b: 2" in result
    assert "件" not in result


def test_render_table_when_physical_name() -> None:
    """物理名で記載した同じ文書のテーブルへの外部キー（正常系）。"""
    # 準備
    context = RenderContext(
        links={},
        issue_url=None,
        path="dev/er/タスク.yaml",
        anchors={"タスク": "tasks"},
        table_titles={"tasks": "タスク", "タスク": "タスク"},
    )
    rows: list[PlainDict] = [{"name": "task_id", "foreign_key": {"table": "tasks.id"}}]
    # 実行
    result = render_table(rows, NO_SCHEMA, table_key="er:columns", context=context)
    # 検証
    assert "[tasks.id](#tasks)" in result


def test_render_table_when_closed_and_hidden() -> None:
    """閉じた表と隠す列（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "id": {"title": "ID"},
            "label": {"title": "表示"},
            "shape": {"title": "形"},
            "kind": {"title": "種類"},
        }
    }
    rows = [{"id": "a", "label": "A", "shape": "rect", "kind": "process"}]
    # 実行
    result = render_table(
        rows,
        SchemaNode.of(schema),
        table_key="d:nodes",
        context=CONTEXT,
        closed=True,
        first="label",
        hidden=["id", "shape"],
    )
    # 検証
    assert (
        '<!-- table: {"kind": "data", "collapse": {"open": false}, '
        '"columns": {"ID": {"hidden": true}, "形": {"hidden": true}}} -->'
    ) in result
    assert "| 表示 | ID | 形 | 種類 |" in result


def test_schema_to_markdown_when_decisions(make_document: Callable[..., Document]) -> None:
    """箇条書きの検討事項のリンク（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "name": {"type": "string"},
            "decisions": {"type": "array", "title": "検討事項"},
            "tags": {"type": "array", "title": "タグ"},
        }
    }
    document = make_document(data={"name": "N", "decisions": ["D-1", "D-2"], "tags": ["D-1"]})
    context = RenderContext(
        links={}, issue_url=None, path="rules/doc-1.yaml", decisions=frozenset({"D-1"})
    )
    # 実行
    result = schema_to_markdown(document, schema, context)
    # 検証
    assert "[D-1](../_decisions/D-1)" in result
    assert result.count("[D-1]") == 1
    assert "D-2" in result
    assert "[D-2]" not in result


def test_render_table_when_wide() -> None:
    """説明の列（正常系）。"""
    # 準備
    schema = {"properties": {"name": {"title": "名前"}, "description": {"title": "説明"}}}
    rows = [{"name": "a", "description": "長い説明"}]
    # 実行
    result = render_table(rows, SchemaNode.of(schema), table_key="d:items", context=CONTEXT)
    # 検証
    assert (
        '<!-- table: {"kind": "data", "columns": {"説明": {"width": {"mode": "nowrap"}}}} -->'
        in result
    )


def test_render_table_when_decisions() -> None:
    """表のセルの検討事項のリンク（正常系）。"""
    # 準備
    schema = {"properties": {"name": {"title": "名前"}, "decisions": {"title": "検討事項"}}}
    rows = [{"name": "a", "decisions": ["D-1", "D-2"]}]
    context = RenderContext(
        links={}, issue_url=None, path="rules/doc-1.yaml", decisions=frozenset({"D-1"})
    )
    # 実行
    result = render_table(rows, SchemaNode.of(schema), table_key="d:items", context=context)
    # 検証
    assert "| a | [D-1](../_decisions/D-1)・D-2 |" in result


def test_render_attributes() -> None:
    """項目と値（正常系）。"""
    # 実行
    result = render_attributes(
        [("種類", "A", NO_SCHEMA), ("必須", True, NO_SCHEMA), ("上限", 3, NO_SCHEMA)], CONTEXT, HEAD
    )
    # 検証
    assert "| 項目 | 値 |" in result
    assert "| 種類 | A |" in result
    assert "| 必須 | ✓ |" in result
    assert "| 上限 | 3 |" in result


def test_render_attributes_when_long() -> None:
    """長い値（正常系）。"""
    # 準備
    long_value = "あ" * 120
    # 実行
    result = render_attributes(
        [("長い", long_value, NO_SCHEMA), ("複数行", "1 行目\n2 行目", NO_SCHEMA)], CONTEXT, HEAD
    )
    # 検証
    assert f"| 長い | {'あ' * 100}… |" in result
    assert "| 複数行 | 1 行目… |" in result
    assert f'<!-- row-detail: {{"at": 1}} -->\n\n{long_value}\n\n<!-- /row-detail -->' in result
    assert '<!-- row-detail: {"at": 2} -->\n\n1 行目\n2 行目\n\n<!-- /row-detail -->' in result


def test_schema_to_markdown_when_item_ranges(make_document: Callable[..., Document]) -> None:
    """項目の範囲を記録する（正常系）。"""
    # 準備
    ranges: list[tuple[str, str]] = []
    context = RenderContext(links={}, issue_url=None, path="notes/n1.yaml", item_ranges=ranges)
    schema = {
        "properties": {
            "title": {"type": "string", "title": "タイトル"},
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
                        "id": {"type": "string", "title": "ID"},
                        "body": {"type": "string", "title": "本文"},
                    },
                },
            },
        }
    }
    document = make_document(
        data={"title": "n1", "summary": "概要の文", "items": [{"id": "i1", "body": "本文の文"}]}
    )
    # 実行
    result = schema_to_markdown(document, schema, context)
    # 検証
    assert [path for path, _ in ranges] == ["title", "summary", "#items[i1].body"]
    assert ranges[0][1] == "# n1"
    assert all(markdown in result for _, markdown in ranges)


def test_schema_to_markdown_when_no_table_key_markers(
    make_document: Callable[..., Document],
) -> None:
    """表のキーのマーカーを出力しない文書（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "name": {"type": "string"},
            "items": {
                "type": "array",
                "title": "一覧",
                "x-heading": "一覧",
                "x-shape": "table",
                "items": {
                    "type": "object",
                    "properties": {"id": {"title": "ID"}, "name": {"title": "名前"}},
                },
            },
            "flow": {
                "title": "流れ",
                "x-shape": "diagram",
                "x-diagram": "flowchart",
                "properties": {
                    "nodes": {
                        "items": {"properties": {"id": {"title": "ID"}, "label": {"title": "表示"}}}
                    },
                    "edges": {
                        "items": {"properties": {"from": {"title": "元"}, "to": {"title": "先"}}}
                    },
                },
            },
        }
    }
    document = make_document(
        data={
            "name": "N",
            "items": [{"id": "a", "name": "A"}],
            "flow": {
                "nodes": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}],
                "edges": [{"from": "a", "to": "b"}],
            },
        },
        updated=datetime(2026, 11, 3, 9, 0, 0, tzinfo=UTC),
    )
    context = RenderContext(
        links={}, issue_url=None, path="rules/doc-1.yaml", table_key_markers=False
    )
    # 実行
    result = schema_to_markdown(document, schema, context)
    # 検証
    default = schema_to_markdown(document, schema, CONTEXT)
    assert "<!-- dev-docs-table:" not in result
    assert "<!-- dev-docs-table:" in default
    assert result == re.sub(r"^<!-- dev-docs-table: [^\n]* -->\n", "", default, flags=re.MULTILINE)


def test_schema_to_markdown_when_angle_brackets(make_document: Callable[..., Document]) -> None:
    """山括弧を持つ見出し・本文・箇条書き（正常系）。"""
    # 準備
    schema: PlainDict = {
        "properties": {
            "title": {"type": "string"},
            "lead": {"type": "string"},
            "rules": {
                "type": "array",
                "x-heading": "ルール",
                "x-shape": "sections",
                "x-key": "name",
                "items": {
                    "type": "object",
                    "properties": {"name": {"type": "string"}, "keys": {"type": "array"}},
                },
            },
        }
    }
    document = make_document(
        data={
            "title": "Promise<void>",
            "lead": "<cmd> を押す",
            "rules": [{"name": "<mdmark-table>", "keys": ["<a>", "前<br>後"]}],
        }
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert result.startswith("# Promise\\<void>\n\n\\<cmd> を押す\n")
    assert "\n### \\<mdmark-table>\n" in result
    assert "\n- \\<a>\n- 前<br>後\n" in result


def test_render_table_when_angle_brackets() -> None:
    """山括弧を持つセル（正常系）。"""
    # 準備
    rows: list[PlainDict] = [
        {"v": "<cmd>+<alt>+q"},
        {"v": ["Promise<void>", "<table>"]},
        {"v": "<a>\nb|c"},
        {"v": "前<br>後"},
        {"v": "`<d>`"},
        {"v": {"a": "<e>"}},
    ]
    # 実行
    result = render_table(rows, NO_SCHEMA, table_key="k", context=CONTEXT)
    # 検証
    assert (
        "| \\<cmd>+\\<alt>+q |\n"
        "| Promise\\<void>・\\<table> |\n"
        "| \\<a><br>b\\|c |\n"
        "| 前<br>後 |\n"
        "| `<d>` |\n"
        "| a: \\<e> |\n"
    ) in result


def test_render_table_when_foreign_key_angle_brackets() -> None:
    """山括弧を持つテーブル名への外部キー（正常系）。"""
    # 準備
    context = RenderContext(
        links={}, issue_url=None, path="dev/er/タスク.yaml", anchors={"<t>": "t"}
    )
    rows: list[PlainDict] = [
        {"foreign_key": {"table": "<t>.id"}},
        {"foreign_key": {"table": "<u>.id"}},
    ]
    # 実行
    result = render_table(rows, NO_SCHEMA, table_key="k", context=context)
    # 検証
    assert "| [\\<t>.id](#t) |\n| \\<u>.id |\n" in result


def test_render_attributes_when_angle_brackets() -> None:
    """山括弧を持つ値と長い値（正常系）。"""
    # 準備
    long_value = "<cmd>" + "あ" * 93 + "<br>" + "い" * 18
    # 実行
    result = render_attributes(
        [("型", "Promise<void>", NO_SCHEMA), ("説明", long_value, NO_SCHEMA)], CONTEXT, HEAD
    )
    # 検証
    assert "| 型 | Promise\\<void> |" in result
    assert "| 説明 | \\<cmd>" + "あ" * 93 + "\\<b… |" in result
    assert "\\<cmd>" + "あ" * 93 + "<br>" + "い" * 18 + "\n\n<!-- /row-detail -->" in result


def test_schema_to_markdown_when_symbols(make_document: Callable[..., Document]) -> None:
    """書式の記号を持つ見出し・本文・箇条書き（正常系）。"""
    # 準備
    schema: PlainDict = {
        "properties": {
            "title": {"type": "string"},
            "lead": {"type": "string"},
            "rules": {
                "type": "array",
                "x-heading": "ルール",
                "x-shape": "sections",
                "x-key": "name",
                "items": {
                    "type": "object",
                    "properties": {"name": {"type": "string"}, "paths": {"type": "array"}},
                },
            },
            "log": {"type": "string", "x-heading": "ログ"},
        }
    }
    document = make_document(
        data={
            "title": "__main__.py",
            "lead": "a_b_ を押す",
            "rules": [{"name": "**/a/**", "paths": ["**/src/**/*.ts", "*"]}],
            "log": "~~x~~",
        }
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert result.startswith("# \\_\\_main\\_\\_.py\n\na\\_b\\_ を押す\n")
    assert "\n### \\*\\*/a/\\*\\*\n" in result
    assert "\n- \\*\\*/src/\\*\\*/\\*.ts\n- \\*\n" in result
    assert "\n\\~\\~x\\~\\~\n" in result


def test_schema_to_markdown_when_markdown_declared(
    make_document: Callable[..., Document],
) -> None:
    """スキーマが Markdown と定めた値（正常系）。"""
    # 準備
    markdown: PlainDict = {"type": "string", "title": "本文", "contentMediaType": "text/markdown"}
    schema: PlainDict = {
        "properties": {
            "name": {"type": "string"},
            "summary": {**markdown, "x-heading": "概要"},
            "points": {"type": "array", "x-heading": "要点", "x-shape": "list", "items": markdown},
            "notes": {
                "type": "object",
                "x-heading": "補足",
                "x-shape": "sections",
                "additionalProperties": markdown,
            },
            "items": {"x-heading": "項目", "x-shape": "sections", "x-key": "id"},
        },
        "allOf": [{"properties": {"items": {"items": {"properties": {"body": markdown}}}}}],
    }
    document = make_document(
        data={
            "name": "N",
            "summary": "**重要** 1",
            "points": ["**重要** 2"],
            "notes": {"前提": "**重要** 3"},
            "items": [{"id": "i1", "body": "**重要** 4"}],
        }
    )
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert "\n## 概要\n\n**重要** 1\n" in result
    assert "\n- **重要** 2\n" in result
    assert "\n### 前提\n\n**重要** 3\n" in result
    assert "\n### i1\n\n**重要** 4\n" in result


def test_render_table_when_symbols() -> None:
    """宣言の有無によるセルの書式の記号（正常系）。"""
    # 準備
    schema = SchemaNode.of({"properties": {"v": {}, "m": {"contentMediaType": "text/markdown"}}})
    rows: list[PlainDict] = [
        {"v": r"re:\|\s*x$", "m": "**重要**"},
        {"v": ["__a__", "*"]},
        {"v": "-"},
        {"v": {"a_": "__b__"}},
    ]
    # 実行
    result = render_table(rows, schema, table_key="k", context=CONTEXT)
    # 検証
    assert (
        "| re:\\\\\\|\\\\s\\*x$ | **重要** |\n"
        "| \\_\\_a\\_\\_・\\* |  |\n"
        "| - |  |\n"
        "| a\\_: \\_\\_b\\_\\_ |  |\n"
    ) in result


def test_render_attributes_when_symbols() -> None:
    """書式の記号を持つ値と長い値（正常系）。"""
    # 準備
    long_value = "**/b/**" + "あ" * 113
    # 実行
    result = render_attributes(
        [
            ("パス", "**/a/**", NO_SCHEMA),
            ("長い", long_value, NO_SCHEMA),
            ("説明", "**重要**", MARKDOWN_SCHEMA),
        ],
        CONTEXT,
        HEAD,
    )
    # 検証
    assert r"| パス | \*\*/a/\*\* |" in result
    assert r"| 長い | \*\*/b/\*\*" + "あ" * 93 + "… |" in result
    assert "| 説明 | **重要** |" in result
    assert "\n\n\\*\\*/b/\\*\\*" + "あ" * 113 + "\n\n<!-- /row-detail -->" in result


def test_render_table_when_link() -> None:
    """リンクと画像を持つセル（正常系）。"""
    # 準備
    schema = SchemaNode.of({"properties": {"v": {}, "m": {"contentMediaType": "text/markdown"}}})
    rows: list[PlainDict] = [
        {"v": "[A_1](id:a)", "m": "[A](id:a) | <cmd>"},
        {"v": ["[A](id:a)", "[A](id:a)"], "m": "![図](./x.png)"},
        {"v": {"k": "[A](id:a)"}, "m": "[設定](../project-index.yaml)"},
        {"v": "-", "m": "`[A](id:a)`"},
    ]
    # 実行
    result = render_table(rows, schema, table_key="k", context=LINK_CONTEXT)
    # 検証
    assert (
        "| [A\\_1](a_1.yaml) | [A](a_1.yaml) \\| \\<cmd> |\n"
        "| [A](a_1.yaml)・[A](a_1.yaml)"
        " | ![図](/_api/sources/sample/files/docs/x.png?ref=abc) |\n"
        "| k: [A](a_1.yaml) | [設定](https://github.com/o/r/blob/abc/project-index.yaml) |\n"
        "| - | `[A](id:a)` |\n"
    ) in result


def test_render_table_when_no_context() -> None:
    """文脈の無い表のリンク（正常系）。"""
    # 実行
    result = render_table([{"v": "[A](id:a)"}], NO_SCHEMA, table_key="k")
    # 検証
    assert "| [A](id:a) |" in result


def test_render_attributes_when_link() -> None:
    """リンクと画像を持つ値（正常系）。"""
    # 準備
    long_link = "あ" * 95 + "[A](id:a)" + "い" * 16
    long_url = "あ" * 90 + "https://example.com/a_b/c" + "、" + "い" * 14
    # 実行
    result = render_attributes(
        [
            ("短い", "[A](id:a) ![図](./x.png)", NO_SCHEMA),
            ("リンク", long_link, NO_SCHEMA),
            ("URL", long_url, NO_SCHEMA),
        ],
        LINK_CONTEXT,
        HEAD,
    )
    # 検証
    assert "| 短い | [A](a_1.yaml) ![図](/_api/sources/sample/files/docs/x.png?ref=abc) |" in result
    assert "| リンク | " + "あ" * 95 + "[A](a_1.yaml)… |" in result
    assert "| URL | " + "あ" * 90 + "https://example.com/a_b/c… |" in result
    assert "\n\n" + "あ" * 95 + "[A](a_1.yaml)" + "い" * 16 + "\n\n<!-- /row-detail -->" in result
    assert f"\n\n{long_url}\n\n<!-- /row-detail -->" in result


def test_render_attributes_when_code_block() -> None:
    """コードブロックを持つ値を表の後に並べる（正常系）。"""
    # 実行
    result = render_attributes(
        [
            ("種類", "A", NO_SCHEMA),
            ("実行", "```bash\nls\n```", NO_SCHEMA),
            ("長い", "1 行目\n2 行目", NO_SCHEMA),
            ("例", "次を実行する。\n\n~~~\nls\n~~~", NO_SCHEMA),
        ],
        CONTEXT,
        HEAD,
    )
    # 検証
    assert result == (
        '<!-- table: {"kind": "plain"} -->\n'
        "| 項目 | 値 |\n| --- | --- |\n| 種類 | A |\n| 長い | 1 行目… |\n<!-- /table -->\n\n"
        '<!-- row-detail: {"at": 2} -->\n\n1 行目\n2 行目\n\n<!-- /row-detail -->\n\n'
        "**実行**\n\n```bash\nls\n```\n\n"
        "**例**\n\n次を実行する。\n\n~~~\nls\n~~~"
    )


def test_render_attributes_when_all_code_blocks() -> None:
    """全ての値がコードブロックを持つ（正常系）。"""
    # 実行
    result = render_attributes([("実行", "```bash\nls\n```", NO_SCHEMA)], CONTEXT, HEAD)
    # 検証
    assert result == "**実行**\n\n```bash\nls\n```"


def test_render_attributes_when_backquotes_in_sentence() -> None:
    """文中に 3 つのバッククォートを含む値（正常系）。"""
    # 実行
    result = render_attributes(
        [("記号", "記号は ``` で囲む", NO_SCHEMA), ("値", 1, NO_SCHEMA)], CONTEXT, HEAD
    )
    # 検証
    assert "| 記号 | 記号は ``` で囲む |\n| 値 | 1 |" in result
    assert "**記号**" not in result


def test_schema_to_markdown_when_code_block(make_document: Callable[..., Document]) -> None:
    """スカラーの並びと `x-shape: attributes` のコードブロック（正常系）。"""
    # 準備
    code = "```bash\nls\n```"
    document = make_document(
        data={"name": "N", "a": "1", "b": code, "c": code, "d": {"e": "2", "f": code}}
    )
    schema = {"properties": {"d": {"type": "object", "x-heading": "属性", "x-shape": "attributes"}}}
    # 実行
    result = schema_to_markdown(document, schema, CONTEXT)
    # 検証
    assert (
        "| --- | --- |\n| a | 1 |\n<!-- /table -->\n\n**b**\n\n```bash\nls\n```\n\n**c**\n"
        in result
    )
    assert "| --- | --- |\n| e | 2 |\n<!-- /table -->\n\n**f**\n\n```bash\nls\n```\n" in result


def test_render_table_when_code_block() -> None:
    """コードブロックを持つ値の全文を行の詳細に入れる（正常系）。"""
    # 準備
    schema = SchemaNode.of({"properties": {"text": {"title": "説明"}, "example": {"title": "例"}}})
    rows = [
        {
            "text": "a|b を配置する。\n次の行。\n\n```sh\ncp a b\n```",
            "example": "```yaml\nport: 1\n```",
        },
        {"text": "1 行目\n2 行目", "example": "x"},
        {"text": "~~~\nls\n~~~", "example": "y"},
    ]
    # 実行
    result = render_table(rows, schema, table_key="k", context=CONTEXT, head=HEAD)
    # 検証
    assert result.endswith(
        "| a\\|b を配置する。… | … |\n| 1 行目<br>2 行目 | x |\n| … | y |\n<!-- /table -->\n\n"
        '<!-- row-detail: {"at": 1} -->\n\n**説明**\n\n'
        "a|b を配置する。\n次の行。\n\n```sh\ncp a b\n```\n\n"
        "**例**\n\n```yaml\nport: 1\n```\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 3} -->\n\n**説明**\n\n~~~\nls\n~~~\n\n<!-- /row-detail -->'
    )


def test_render_table_when_nested_code_block() -> None:
    """オブジェクトと配列に含まれるコードブロック（正常系）。"""
    # 準備
    rows = [
        {
            "notes": {"a_b": "文", "c": "```sh\nls\n```"},
            "args": [{"name": "x", "value": "```sh\npwd\n```"}, {"name": "y", "value": 1}],
        }
    ]
    # 実行
    result = render_table(rows, NO_SCHEMA, table_key="k", context=CONTEXT, head=HEAD)
    # 検証
    assert "\n| … | … |\n<!-- /table -->\n" in result
    assert (
        "**notes**\n\n**a\\_b**\n\n文\n\n**c**\n\n```sh\nls\n```\n\n"
        "**args**\n\n**name**\n\nx\n\n**value**\n\n```sh\npwd\n```\n\n"
        "**name**\n\ny\n\n**value**\n\n1\n\n<!-- /row-detail -->"
    ) in result


def test_render_table_when_code_block_and_link() -> None:
    """コードブロックを持つ値のリンク（正常系）。"""
    # 準備
    rows = [{"v": "[A](id:a) を参照する。\n\n[A](id:a)\n\n```md\n[A](id:a)\n```"}]
    # 実行
    result = render_table(rows, NO_SCHEMA, table_key="k", context=LINK_CONTEXT, head=HEAD)
    # 検証
    assert "| [A](a_1.yaml) を参照する。… |" in result
    assert "\n\n[A](a_1.yaml)\n\n```md\n[A](id:a)\n```\n\n<!-- /row-detail -->" in result


def test_render_table_when_table_in_value() -> None:
    """表を持つ値の全文を行の詳細に入れる（正常系）。"""
    # 準備
    schema = SchemaNode.of({"properties": {"text": {"title": "説明"}, "example": {"title": "例"}}})
    rows = [
        {
            "text": "a|b の一覧。\n\n| 項目 | 値 |\n| --- | --- |\n| a_b | 1 |",
            "example": "```sh\nls\n```",
        },
        {"text": "1 行目\n2 行目", "example": "x"},
        {"text": "x", "example": "- 一覧\n\n  | 項目 |\n  | --- |\n  | a |"},
    ]
    # 実行
    result = render_table(rows, schema, table_key="k", context=CONTEXT, head=HEAD)
    # 検証
    assert result.endswith(
        "| a\\|b の一覧。… | … |\n| 1 行目<br>2 行目 | x |\n| x | - 一覧… |\n<!-- /table -->\n\n"
        '<!-- row-detail: {"at": 1} -->\n\n**説明**\n\n'
        "a|b の一覧。\n\n| 項目 | 値 |\n| --- | --- |\n| a\\_b | 1 |\n\n"
        "**例**\n\n```sh\nls\n```\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 3} -->\n\n**例**\n\n'
        "- 一覧\n\n  | 項目 |\n  | --- |\n  | a |\n\n<!-- /row-detail -->"
    )


@pytest.mark.parametrize(
    "value",
    [
        pytest.param("| a | b |\n| --- | --- |\n| 1 | 2 |", id="table"),
        pytest.param("a | b\n--- | ---\n1 | 2", id="without_outer_pipes"),
        pytest.param("- | a |\n  | --- |", id="list_first_line"),
        pytest.param(
            '<!-- table: {"kind": "data"} -->\n\n| a |\n| --- |\n\n<!-- /table -->', id="marker"
        ),
        pytest.param("```sh\nls\n```\n\n| a |\n| --- |", id="code_block"),
    ],
)
def test_render_table_when_value_starts_with_block(value: str) -> None:
    """表・表のマーカー・コードブロックで始まる値（正常系）。"""
    # 実行
    result = render_table([{"v": value}], NO_SCHEMA, table_key="k", context=CONTEXT, head=HEAD)
    # 検証
    assert "| --- |\n| … |\n<!-- /table -->\n\n<!-- row-detail: " in result
    assert f"**v**\n\n{value}\n\n<!-- /row-detail -->" in result


def test_render_table_when_nested_table() -> None:
    """オブジェクトと配列に含まれる表（正常系）。"""
    # 準備
    rows = [
        {
            "notes": {"a": "文", "b": "| x |\n| --- |\n| 1 |"},
            "args": ["y", "文\n\n| z |\n| --- |"],
        }
    ]
    # 実行
    result = render_table(rows, NO_SCHEMA, table_key="k", context=CONTEXT, head=HEAD)
    # 検証
    assert "\n| … | … |\n<!-- /table -->\n" in result
    assert (
        "**notes**\n\n**a**\n\n文\n\n**b**\n\n| x |\n| --- |\n| 1 |\n\n"
        "**args**\n\ny\n\n文\n\n| z |\n| --- |\n\n<!-- /row-detail -->"
    ) in result


def test_render_table_when_not_table() -> None:
    """文中の縦線と、セルの数が異なる行を持つ値（正常系）。"""
    # 準備
    rows = [{"v": "a | b の値\n次の行"}, {"v": "| a | b |\n| --- |"}]
    # 実行
    result = render_table(rows, NO_SCHEMA, table_key="k", context=CONTEXT, head=HEAD)
    # 検証
    assert "| a \\| b の値<br>次の行 |\n| \\| a \\| b \\|<br>\\| --- \\| |\n" in result
    assert "row-detail" not in result


def test_render_table_when_table_and_link() -> None:
    """表を持つ値のリンク（正常系）。"""
    # 準備
    rows = [{"v": "[A](id:a) の一覧。\n\n| 名前 |\n| --- |\n| [A](id:a) |"}]
    # 実行
    result = render_table(rows, NO_SCHEMA, table_key="k", context=LINK_CONTEXT, head=HEAD)
    # 検証
    assert "| [A](a_1.yaml) の一覧。… |" in result
    assert "\n\n| 名前 |\n| --- |\n| [A](a_1.yaml) |\n\n<!-- /row-detail -->" in result


def test_render_attributes_when_table() -> None:
    """表を持つ値の「項目 / 値」の表（正常系）。"""
    # 実行
    result = render_attributes(
        [("一覧", "次の値。\n\n| a |\n| --- |", NO_SCHEMA), ("種類", "A", NO_SCHEMA)],
        CONTEXT,
        HEAD,
    )
    # 検証
    assert result == (
        '<!-- table: {"kind": "plain"} -->\n'
        "| 項目 | 値 |\n| --- | --- |\n| 一覧 | 次の値。… |\n| 種類 | A |\n<!-- /table -->\n\n"
        '<!-- row-detail: {"at": 1} -->\n\n次の値。\n\n| a |\n| --- |\n\n<!-- /row-detail -->'
    )
