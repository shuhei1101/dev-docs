from __future__ import annotations

from collections.abc import Callable
from typing import cast

from dev_docs.features.convert.service import ConvertService
from dev_docs.features.convert.types import (
    ConvertFailure,
    DocumentLink,
    ForeignSource,
    RenderContext,
)
from dev_docs.integrations.project_index.types import (
    DocumentDetail,
    DocumentRow,
    IndexedDocument,
    IndexFailure,
    SourceView,
)
from dev_docs.shared.plain_value import PlainDict, PlainMapping, PlainValue

ITEMS_SCHEMA: PlainDict = {
    "properties": {
        "name": {"type": "string"},
        "items": {
            "type": "array",
            "x-heading": "一覧",
            "x-shape": "table",
            "items": {"type": "object", "properties": {"id": {"title": "ID"}}},
        },
    }
}

# 本文の `body` と、`x-heading: 処理の流れ` の `flow` を持つスキーマ
LINK_SCHEMA: PlainDict = {
    "properties": {
        "name": {"type": "string"},
        "body": {"type": "string", "title": "本文"},
        "flow": {"type": "string", "x-heading": "処理の流れ"},
    }
}

# `x-key` が `name` の `sections` の `items` を持つスキーマ
SECTIONS_SCHEMA: PlainDict = {
    "properties": {"items": {"type": "array", "x-shape": "sections", "x-key": "name"}}
}

# records の行の 1 要素のスキーマ
RECORD_SCHEMA: PlainDict = {
    "properties": {
        "path": {"type": "string", "title": "ファイルのパス"},
        "summary": {"type": "string"},
    }
}

# 埋め込みの値にリンクの無い文書の描画の文脈
EMBED_CONTEXT = RenderContext(links={}, issue_url=None, path="rules/doc-1.yaml")


def _view(
    make_view: Callable[..., SourceView], schema: PlainMapping, **row: PlainValue
) -> SourceView:
    """行 rules を 1 つ持つ配信元の表示の設定を作る。"""
    values: dict[str, object] = {"id": "rules", "paths": ["rules/*.yaml"], "schema": schema, **row}
    construct = cast("Callable[..., DocumentRow]", DocumentRow)
    return make_view(documents=[construct(**values)])


def test_convert_service_render(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """スキーマ駆動（正常系）。"""
    # 準備
    document = make_document(data={"name": "N", "items": [{"id": "a"}]})
    detail = DocumentDetail(document=document)
    # 実行
    result = ConvertService().render(
        _view(make_view, ITEMS_SCHEMA), detail, [document], linkable=[]
    )
    # 検証
    assert isinstance(result, str)
    assert result.startswith("# N")


def test_convert_service_render_when_converter(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """project-index の変換の結果を使用する（正常系）。"""
    # 準備
    document = make_document(data={"name": "N"})
    detail = DocumentDetail(document=document, markdown="# 変換した\n")
    # 実行
    result = ConvertService().render(
        _view(make_view, ITEMS_SCHEMA, converter="c"), detail, [document], linkable=[]
    )
    # 検証
    assert result == "# 変換した\n"


def test_convert_service_render_when_failure(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """project-index の変換の失敗（正常系）。"""
    # 準備
    failure = IndexFailure(reason="timeout", kind="rules", detail="45 秒", script="python conv.py")
    detail = DocumentDetail(document=make_document(), failure=failure)
    # 実行
    result = ConvertService().render(_view(make_view, {}), detail, [], linkable=[])
    # 検証
    assert isinstance(result, ConvertFailure)
    assert (result.reason, result.script) == ("timeout", "python conv.py")


def test_convert_service_render_when_markdown(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """Markdown の本文（正常系）。"""
    # 準備
    view = _view(make_view, ITEMS_SCHEMA, records="files")
    markdown = make_document(body="# 本文\n\n段落\n", body_path="docs/a.md")
    code = make_document(
        data={"name": "部品", "path": "a.py"}, body="a = 1\n", body_path="src/a.py"
    )
    service = ConvertService()
    # 実行
    markdown_result = service.render(view, DocumentDetail(document=markdown), [], linkable=[])
    code_result = service.render(view, DocumentDetail(document=code), [], linkable=[])
    # 検証
    assert markdown_result == "# 本文\n\n段落\n"
    assert isinstance(code_result, str)
    assert code_result.startswith("# 部品")


def test_convert_service_render_when_records(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """records の行の要素を 1 行のスキーマで変換する（正常系）。"""
    # 準備
    view = make_view(
        documents=[
            DocumentRow(
                id="notes", paths=["notes/files.yaml"], schema=RECORD_SCHEMA, records="files"
            )
        ]
    )
    document = make_document(
        id="notes/a",
        kind="notes",
        path="notes/files.yaml",
        record_index=0,
        data={"path": "a.md", "summary": "説明"},
        body="",
        metadata={"id": "notes/a", "name": "a"},
    )
    # 実行
    result = ConvertService().render(view, DocumentDetail(document=document), [], linkable=[])
    # 検証
    assert isinstance(result, str)
    assert "a.md" in result
    assert "説明" in result


def test_convert_service_render_when_id_link(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """本文の id のリンクを他の文書の見出しへ解決する（正常系）。"""
    # 準備
    document_a = make_document(
        id="a",
        path="rules/a.yaml",
        data={"name": "A", "body": "[B](id:b#flow) を読む"},
        metadata={"id": "a", "name": "A"},
    )
    document_b = make_document(
        id="b",
        path="rules/b.yaml",
        data={"name": "B", "flow": "流れ"},
        metadata={"id": "b", "name": "B"},
    )
    # 実行
    result = ConvertService().render(
        _view(make_view, LINK_SCHEMA),
        DocumentDetail(document=document_a),
        [document_a, document_b],
        linkable=[],
    )
    # 検証
    assert isinstance(result, str)
    assert "[B](b.yaml#処理の流れ) を読む" in result


def test_convert_service_render_when_id_link_duplicate(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """同じ見出しの 2 つ目への id のリンク（正常系）。"""
    # 準備
    schema = {
        "properties": {
            "name": {"type": "string"},
            "body": {"type": "string", "title": "本文"},
            "functions": {"type": "array", "x-shape": "sections", "x-key": "name"},
        }
    }
    document_a = make_document(
        id="a",
        path="rules/a.yaml",
        data={"name": "A", "body": "[B](id:b#functions[main#2]) と [B1](id:b#functions[main])"},
        metadata={"id": "a", "name": "A"},
    )
    document_b = make_document(
        id="b",
        path="rules/b.yaml",
        data={"name": "B", "functions": [{"name": "main"}, {"name": "main"}]},
        metadata={"id": "b", "name": "B"},
    )
    # 実行
    result = ConvertService().render(
        _view(make_view, schema),
        DocumentDetail(document=document_a),
        [document_a, document_b],
        linkable=[],
    )
    # 検証
    assert isinstance(result, str)
    assert "[B](b.yaml#main-1) と [B1](b.yaml#main)" in result


def test_convert_service_render_when_foreign_link(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """配信元をまたぐ id のリンク（正常系）。"""
    # 準備
    document = make_document(
        id="a",
        path="rules/a.yaml",
        data={"name": "A", "body": "[P](id:plain/p1#flow) を読む"},
        metadata={"id": "a", "name": "A"},
    )
    foreign_document = make_document(
        id="p1",
        source_id="plain",
        path="docs/p1.yaml",
        data={"name": "P1", "flow": "流れ"},
        metadata={"id": "p1", "name": "P1"},
    )
    plain_view = make_view(
        id="plain",
        documents=[DocumentRow(id="rules", paths=["docs/*.yaml"], schema=LINK_SCHEMA)],
    )
    # 実行
    result = ConvertService().render(
        _view(make_view, LINK_SCHEMA),
        DocumentDetail(document=document),
        [document],
        linkable=[],
        foreign={"plain": ForeignSource(view=plain_view, documents=[foreign_document])},
    )
    # 検証
    assert isinstance(result, str)
    assert "[P](/plain/docs/p1.yaml#処理の流れ) を読む" in result


def test_convert_service_render_when_image(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """本文の画像（正常系）。"""
    # 準備
    view = _view(make_view, LINK_SCHEMA, records="files")
    schema_document = make_document(
        id="a",
        path="docs/a.yaml",
        data={"name": "A", "body": "![x](./x.png)"},
        metadata={"id": "a", "name": "A"},
    )
    markdown_document = make_document(body="![x](./x.png)\n", body_path="notes/b.md")
    service = ConvertService()
    # 実行
    schema_result = service.render(
        _view(make_view, LINK_SCHEMA),
        DocumentDetail(document=schema_document),
        [schema_document],
        linkable=[],
        image_ref="abc",
    )
    markdown_result = service.render(
        view, DocumentDetail(document=markdown_document), [], linkable=[], image_ref="abc"
    )
    # 検証
    assert isinstance(schema_result, str)
    assert "![x](/_api/sources/sample/files/docs/x.png?ref=abc)" in schema_result
    assert markdown_result == "![x](/_api/sources/sample/files/notes/x.png?ref=abc)\n"


def test_convert_service_render_when_unserved_link(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """本文の配信していない先へのリンク（正常系）。"""
    # 準備
    construct = cast("Callable[..., DocumentRow]", DocumentRow)
    schema_view = make_view(
        documents=[construct(id="rules", paths=["rules/*.yaml"], schema=LINK_SCHEMA)],
        github_repository="o/r",
    )
    markdown_view = make_view(
        documents=[
            construct(id="rules", paths=["rules/*.yaml"], schema=LINK_SCHEMA, records="files")
        ],
        github_repository="o/r",
    )
    no_repository_view = make_view(
        documents=[
            construct(id="rules", paths=["rules/*.yaml"], schema=LINK_SCHEMA, records="files")
        ]
    )
    schema_document = make_document(
        id="a",
        path="docs/a.yaml",
        data={"name": "A", "body": "[設定](../project-index.yaml) [B](../notes/b.md)"},
        metadata={"id": "a", "name": "A"},
    )
    markdown_document = make_document(
        body="[設定](../project-index.yaml) [A](../docs/a.yaml)\n", body_path="notes/b.md"
    )
    documents = [schema_document, markdown_document]
    service = ConvertService()
    # 実行
    schema_result = service.render(
        schema_view,
        DocumentDetail(document=schema_document),
        documents,
        linkable=[],
        image_ref="abc",
    )
    markdown_result = service.render(
        markdown_view,
        DocumentDetail(document=markdown_document),
        documents,
        linkable=[],
        image_ref="abc",
    )
    no_repository_result = service.render(
        no_repository_view,
        DocumentDetail(document=markdown_document),
        documents,
        linkable=[],
        image_ref="abc",
    )
    # 検証
    assert isinstance(schema_result, str)
    assert "[設定](https://github.com/o/r/blob/abc/project-index.yaml)" in schema_result
    assert "[B](../notes/b.md)" in schema_result
    assert markdown_result == (
        "[設定](https://github.com/o/r/blob/abc/project-index.yaml) [A](../docs/a.yaml)\n"
    )
    assert no_repository_result == "[設定](../project-index.yaml) [A](../docs/a.yaml)\n"


def test_convert_service_render_when_converter_link(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """変換スクリプトの出力のリンクと画像（正常系）。"""
    # 準備
    construct = cast("Callable[..., DocumentRow]", DocumentRow)
    view = make_view(
        documents=[
            construct(id="rules", paths=["docs/a.yaml"], schema=LINK_SCHEMA, converter="c"),
            construct(id="designs", paths=["docs/b.yaml"], schema=LINK_SCHEMA),
        ],
        github_repository="o/r",
    )
    document_a = make_document(
        id="a", path="docs/a.yaml", data={"name": "A"}, metadata={"id": "a", "name": "A"}
    )
    document_b = make_document(
        id="b",
        kind="designs",
        path="docs/b.yaml",
        data={"name": "B", "flow": "流れ"},
        metadata={"id": "b", "name": "B"},
    )
    foreign_document = make_document(
        id="p1",
        source_id="plain",
        path="docs/p1.yaml",
        data={"name": "P1"},
        metadata={"id": "p1", "name": "P1"},
    )
    plain_view = make_view(
        id="plain", documents=[construct(id="rules", paths=["docs/*.yaml"], schema=LINK_SCHEMA)]
    )
    markdown = "[B](id:b#flow) [P](id:plain/p1) ![x](./x.png) [設定](../project-index.yaml)\n"
    # 実行
    result = ConvertService().render(
        view,
        DocumentDetail(document=document_a, markdown=markdown),
        [document_a, document_b],
        linkable=[],
        foreign={"plain": ForeignSource(view=plain_view, documents=[foreign_document])},
        image_ref="abc",
    )
    # 検証
    assert result == (
        "[B](b.yaml#処理の流れ) [P](/plain/docs/p1.yaml)"
        " ![x](/_api/sources/sample/files/docs/x.png?ref=abc)"
        " [設定](https://github.com/o/r/blob/abc/project-index.yaml)\n"
    )


def test_convert_service_render_when_link_to_converted(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """変換スクリプトを使用する文書の項目へのリンク（正常系）。"""
    # 準備
    construct = cast("Callable[..., DocumentRow]", DocumentRow)
    view = make_view(
        documents=[
            construct(id="designs", paths=["docs/a.yaml"], schema=LINK_SCHEMA),
            construct(id="rules", paths=["docs/c.yaml"], schema=LINK_SCHEMA, converter="c"),
        ]
    )
    document_a = make_document(
        id="a",
        kind="designs",
        path="docs/a.yaml",
        data={"name": "A", "body": "[C](id:c#detail-01) と [Q](id:plain/q1#detail-01)"},
        metadata={"id": "a", "name": "A"},
    )
    document_c = make_document(
        id="c", path="docs/c.yaml", data={"name": "C"}, metadata={"id": "c", "name": "C"}
    )
    foreign_document = make_document(
        id="q1",
        source_id="plain",
        path="docs/q1.yaml",
        data={"name": "Q1"},
        metadata={"id": "q1", "name": "Q1"},
    )
    plain_view = make_view(
        id="plain",
        documents=[construct(id="rules", paths=["docs/*.yaml"], schema=LINK_SCHEMA, converter="c")],
    )
    # 実行
    result = ConvertService().render(
        view,
        DocumentDetail(document=document_a),
        [document_a, document_c],
        linkable=[],
        foreign={"plain": ForeignSource(view=plain_view, documents=[foreign_document])},
    )
    # 検証
    assert isinstance(result, str)
    assert "[C](c.yaml#detail-01) と [Q](/plain/docs/q1.yaml#detail-01)" in result


def test_convert_service_finish() -> None:
    """表のキーを取り出す（正常系）。"""
    # 準備
    markdown = (
        "<!-- dev-docs-table: sample:items -->\n| a |\n| --- |\n| 1 |\n\n"
        "段落\n\n| b |\n| --- |\n| 2 |\n"
    )
    # 実行
    result = ConvertService().finish(markdown, "sample", {}, context=EMBED_CONTEXT)
    # 検証
    assert "dev-docs-table" not in result.markdown
    assert result.table_keys == ["sample:items", "sample:table[1]"]


def test_convert_service_finish_when_table_marker() -> None:
    """表のマーカーを挟んだ表のキー（正常系）。"""
    # 準備
    markdown = (
        "<!-- dev-docs-table: sample:items -->\n"
        '<!-- table: {"kind": "data", "collapse": {"open": false}} -->\n'
        "| a |\n| --- |\n| 1 |\n<!-- /table -->\n"
    )
    # 実行
    result = ConvertService().finish(markdown, "sample", {}, context=EMBED_CONTEXT)
    # 検証
    assert result.table_keys == ["sample:items"]


def test_convert_service_finish_when_embed() -> None:
    """埋め込んだ表のキー（正常系）。"""
    # 準備
    markdown = "<!-- embed: data/list.yaml#items -->\n"
    embedded = {"data/list.yaml": {"items": [{"id": "a"}, {"id": "b"}]}}
    # 実行
    result = ConvertService().finish(markdown, "sample", embedded, context=EMBED_CONTEXT)
    # 検証
    assert "| a |" in result.markdown
    assert "| b |" in result.markdown
    assert "embed:data/list.yaml#items" in result.table_keys


def _notes_b(make_document: Callable[..., IndexedDocument]) -> IndexedDocument:
    """本文のファイルが `notes/b.md` の文書を作る。"""
    return make_document(
        id="b",
        path="notes/files.yaml",
        body_path="notes/b.md",
        body="# B\n",
        data={"path": "b.md"},
        metadata={"id": "b", "name": "B"},
    )


def test_convert_service_finish_when_embed_link(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """埋め込んだ値のリンク（正常系）。"""
    # 準備
    document = _notes_b(make_document)
    target = make_document(
        id="a", path="docs/a.yaml", data={"name": "A"}, metadata={"id": "a", "name": "A"}
    )
    service = ConvertService()
    context = service.embed_context(
        make_view(), document, [document, target], foreign={}, image_ref=None
    )
    embedded = {"data/list.yaml": {"items": [{"v": "[A](id:a)"}]}}
    # 実行
    result = service.finish(
        "<!-- embed: data/list.yaml#items -->\n", "sample", embedded, context=context
    )
    # 検証
    assert "| [A](../docs/a.yaml) |" in result.markdown


def test_convert_service_embed_context(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """Markdown の本文の文書（正常系）。"""
    # 準備
    document = _notes_b(make_document)
    target = make_document(
        id="a", path="docs/a.yaml", data={"name": "A"}, metadata={"id": "a", "name": "A"}
    )
    foreign_document = make_document(
        id="p1",
        source_id="plain",
        path="docs/p1.yaml",
        data={"name": "P1"},
        metadata={"id": "p1", "name": "P1"},
    )
    foreign = {"plain": ForeignSource(view=make_view(id="plain"), documents=[foreign_document])}
    # 実行
    result = ConvertService().embed_context(
        make_view(github_repository="o/r"),
        document,
        [document, target],
        foreign=foreign,
        image_ref="abc",
    )
    # 検証
    assert result.path == "notes/b.md"
    assert result.links["a"] == DocumentLink(title="A", path="docs/a.yaml", converted=False)
    assert result.foreign_links["plain"]["p1"].path == "docs/p1.yaml"
    assert {"docs/a.yaml", "notes/b.md"} <= result.served_paths
    assert (result.repository, result.image_ref) == ("o/r", "abc")


def test_convert_service_item_anchors(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """変換スクリプトを使用する文書（正常系）。"""
    # 準備
    view = _view(make_view, SECTIONS_SCHEMA, converter="c")
    document = make_document(data={"items": [{"id": "step-01", "name": "手順"}]})
    detail = DocumentDetail(document=document, markdown="## 手順\n")
    # 実行
    result = ConvertService().item_anchors(view, detail, "## 手順\n")
    # 検証
    assert result == {"step-01": "手順"}


def test_convert_service_item_anchors_when_schema_driven(
    make_view: Callable[..., SourceView], make_document: Callable[..., IndexedDocument]
) -> None:
    """スキーマ駆動の文書（正常系）。"""
    # 準備
    view = _view(make_view, SECTIONS_SCHEMA)
    document = make_document(data={"items": [{"id": "step-01", "name": "手順"}]})
    # 実行
    result = ConvertService().item_anchors(view, DocumentDetail(document=document), "## 手順\n")
    # 検証
    assert result == {}
