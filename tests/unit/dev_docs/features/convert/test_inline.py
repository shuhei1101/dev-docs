from __future__ import annotations

import pytest

from dev_docs.features.convert.inline import (
    cut_text,
    escape_angle_brackets,
    escape_format_lines,
    escape_format_marks,
    has_code_block,
    has_table,
    heading_anchor,
    link_decisions,
    link_reference,
    link_target,
    rewrite_embedded_links,
    rewrite_images,
    rewrite_links,
    rewrite_text,
    rewrite_unserved_links,
)
from dev_docs.features.convert.types import DiagramHead, DocumentLink, RenderContext

HEAD = DiagramHead(title="図", scope="文書", updated="2026-11-03")
CONTEXT = RenderContext(
    links={"dev/a": DocumentLink(title="A", path="dev/a.yaml")},
    issue_url="https://github.com/o/r/issues/",
    path="dev/b.yaml",
)
NO_ISSUE = RenderContext(links={}, issue_url=None, path="dev/b.yaml")
ID_LINKS = {
    "a": DocumentLink(title="A", path="dev/a.yaml"),
    "b": DocumentLink(title="B", path="dev/b.yaml"),
}


def _flow_anchor(document_id: str, item: str) -> str | None:
    """文書 `b` の項目 `flow` だけがアンカー `処理の流れ` を持つ、項目のアンカーの引き方。"""
    return "処理の流れ" if (document_id, item) == ("b", "flow") else None


def _section_anchor(document_id: str, item: str) -> str | None:
    """文書 `dev/a` の項目 `flows[正常系]` だけがアンカー `正常系` を持つ、項目のアンカーの引き方。"""
    return "正常系" if (document_id, item) == ("dev/a", "flows[正常系]") else None


ID_CONTEXT = RenderContext(
    links=ID_LINKS, issue_url=None, path="dev/c.yaml", item_anchor=_flow_anchor
)


def test_rewrite_text_when_mermaid() -> None:
    """中の図を map の範囲にする（正常系）。"""
    # 準備
    text = "前の段落\n\n```mermaid\nsequenceDiagram\n  A->>B: 読む\n```\n\n後の段落"
    # 実行
    result = rewrite_text(text, CONTEXT, HEAD, is_markdown=True)
    # 検証
    assert result.startswith("前の段落")
    assert result.endswith("後の段落")
    assert '<!-- map: {"title": ' in result
    assert "<!-- /map -->" in result


def test_rewrite_text_when_tree() -> None:
    """ファイルツリー（正常系）。"""
    # 準備
    text = "```\nsrc/\n├── a.py\n└── b.py\n```"
    # 実行
    result = rewrite_text(text, CONTEXT, HEAD, is_markdown=True)
    # 検証
    assert result == "```tree\nsrc/\n├── a.py\n└── b.py\n```"


def test_rewrite_text_when_steps() -> None:
    """手順（正常系）。"""
    # 実行
    result = rewrite_text("1. 開く\n2. 読む", CONTEXT, HEAD, is_markdown=True)
    # 検証
    assert result == "<!-- steps -->\n\n1. 開く\n2. 読む\n\n<!-- /steps -->"


def test_rewrite_text_when_issue() -> None:
    """Issue 番号（正常系）。"""
    # 実行
    result = rewrite_text("#26 で直す。`#27` は残す", CONTEXT, HEAD, is_markdown=True)
    # 検証
    assert result == "[#26](https://github.com/o/r/issues/26) で直す。`#27` は残す"


def test_rewrite_text_when_heading_link() -> None:
    """見出しへのリンク先の `#`（正常系）。"""
    # 実行
    result = rewrite_text("[手順](#1-手順) と #26", CONTEXT, HEAD, is_markdown=True)
    # 検証
    assert result == "[手順](#1-手順) と [#26](https://github.com/o/r/issues/26)"


def test_rewrite_text_when_no_issue_url() -> None:
    """Issue の URL が無い（正常系）。"""
    # 実行
    result = rewrite_text("#26", NO_ISSUE, HEAD, is_markdown=True)
    # 検証
    assert result == "#26"


def test_rewrite_text_when_choices() -> None:
    """値の選択肢（正常系）。"""
    # 実行
    result = rewrite_text("'planned'（予定） / 'allowed'（許可）", CONTEXT, HEAD, is_markdown=True)
    # 検証
    assert result == "- `badge:planned` 予定\n- `badge:allowed` 許可"


def test_rewrite_text_when_id_link() -> None:
    """id のリンク（正常系）。"""
    # 準備
    text = "[A](id:a) と [B](id:b#flow) と [C](id:zzz) と `[D](id:a)`"
    # 実行
    result = rewrite_text(text, ID_CONTEXT, HEAD, is_markdown=True)
    # 検証
    assert result == "[A](a.yaml) と [B](b.yaml#処理の流れ) と [C](id:zzz) と `[D](id:a)`"


def test_rewrite_text_when_id_link_no_heading() -> None:
    """見出しにならない項目（正常系）。"""
    # 実行
    result = rewrite_text("[B](id:b#no-such)", ID_CONTEXT, HEAD, is_markdown=True)
    # 検証
    assert result == "[B](b.yaml)"


def test_rewrite_text_when_mermaid_click() -> None:
    """Mermaid の click の id の参照（正常系）。"""
    # 準備
    code = "\n".join(
        [
            "classDiagram",
            "  class A",
            '  click A href "id:a"',
            '  click B "id:b#flow"',
            '  click C href "id:zzz"',
            '  click D href "https://e.example/"',
        ]
    )
    # 実行
    result = rewrite_text(f"```mermaid\n{code}\n```", ID_CONTEXT, HEAD, is_markdown=True)
    # 検証
    lines = result.splitlines()
    assert lines[0] == "```mermaid"
    assert lines[-1] == "```"
    assert '  click A href "a.yaml"' in lines
    assert '  click B "b.yaml#処理の流れ"' in lines
    assert not any(line.startswith("  click C") for line in lines)
    assert '  click D href "https://e.example/"' in lines


def test_link_reference() -> None:
    """項目を指す参照（正常系）。"""
    # 実行
    result = link_reference("dev/a#flows[正常系]", CONTEXT)
    # 検証
    assert result == "[A / flows\\[正常系\\]](a.yaml)"


def test_link_reference_when_heading() -> None:
    """見出しになる項目（正常系）。"""
    # 準備
    context = RenderContext(
        links=CONTEXT.links, issue_url=None, path="dev/b.yaml", item_anchor=_section_anchor
    )
    # 実行
    result = link_reference("dev/a#flows[正常系]", context)
    # 検証
    assert result == "[A / flows\\[正常系\\]](a.yaml#正常系)"


def test_link_reference_when_unknown() -> None:
    """引き先に無い（正常系）。"""
    # 実行
    result = link_reference("dev/z#x", CONTEXT)
    # 検証
    assert result is None


def test_link_decisions() -> None:
    """リンクにする ID とそれ以外（正常系）。"""
    # 準備
    context = RenderContext(
        links={}, issue_url=None, path="dev/a/b.yaml", decisions=frozenset({"D-1"})
    )
    # 実行
    result = link_decisions(["D-1", "D-2", 3], context)
    # 検証
    assert result == ["[D-1](../../_decisions/D-1)", "D-2", 3]


def test_heading_anchor() -> None:
    """記号と空白（正常系）。"""
    # 実行
    result = heading_anchor("正常シナリオ（ER 図を読む）")
    # 検証
    assert result == "正常シナリオer-図を読む"


def test_link_target() -> None:
    """文書と項目（正常系）。"""
    # 実行
    with_item = link_target("b#flow", ID_CONTEXT)
    document = link_target("a", ID_CONTEXT)
    # 検証
    assert with_item == "b.yaml#処理の流れ"
    assert document == "a.yaml"


def test_link_target_when_unknown() -> None:
    """引き先に無い（正常系）。"""
    # 実行
    result = link_target("zzz", ID_CONTEXT)
    # 検証
    assert result is None


def _foreign_anchor(document_id: str, item: str) -> str | None:
    """別の配信元の文書 `plain/p1` の項目 `flow` だけがアンカー `処理の流れ` を持つ、項目のアンカーの引き方。"""
    return "処理の流れ" if (document_id, item) == ("plain/p1", "flow") else None


FOREIGN_CONTEXT = RenderContext(
    links={"dev/a": DocumentLink(title="A", path="dev/a.yaml")},
    issue_url=None,
    path="dev/b.yaml",
    item_anchor=_foreign_anchor,
    foreign_links={"plain": {"p1": DocumentLink(title="P1", path="docs/文書 1.yaml")}},
)


def test_link_target_when_foreign() -> None:
    """別の配信元の文書と項目（正常系）。"""
    # 実行
    document = link_target("plain/p1", FOREIGN_CONTEXT)
    with_item = link_target("plain/p1#flow", FOREIGN_CONTEXT)
    # 検証
    assert document == "/plain/docs/%E6%96%87%E6%9B%B8%201.yaml"
    assert with_item == "/plain/docs/%E6%96%87%E6%9B%B8%201.yaml#処理の流れ"


def test_link_target_when_foreign_unknown() -> None:
    """別の配信元に無い文書・配信元（正常系）。"""
    # 実行
    no_document = link_target("plain/no-such", FOREIGN_CONTEXT)
    no_source = link_target("no-such-source/p1", FOREIGN_CONTEXT)
    # 検証
    assert no_document is None
    assert no_source is None


def test_link_target_when_slash_in_local_id() -> None:
    """`/` を含む同じ配信元の文書の ID（正常系）。"""
    # 実行
    result = link_target("dev/a", FOREIGN_CONTEXT)
    # 検証
    assert result == "a.yaml"


def _unexpected_anchor(document_id: str, item: str) -> str | None:
    """呼ばれると失敗する、項目のアンカーの引き方。"""
    raise AssertionError((document_id, item))


def test_link_target_when_converted() -> None:
    """変換スクリプトを使用する文書の項目（正常系）。"""
    # 準備
    context = RenderContext(
        links={"c": DocumentLink(title="C", path="dev/c.yaml", converted=True)},
        issue_url=None,
        path="dev/d.yaml",
        item_anchor=_unexpected_anchor,
    )
    # 実行
    slug = link_target("c#detail-01", context)
    path = link_target("c#items[手順 1]", context)
    # 検証
    assert slug == "c.yaml#detail-01"
    assert path == "c.yaml#items%5B%E6%89%8B%E9%A0%86%201%5D"


COMMIT = "0123456789abcdef0123456789abcdef01234567"
IMAGE_CONTEXT = RenderContext(
    links={}, issue_url=None, path="docs/a.yaml", source="sample", image_ref=COMMIT
)


def test_rewrite_images() -> None:
    """相対パスの画像（正常系）。"""
    # 実行
    result = rewrite_images('![図](./assets/a/fig.png "図 1")', IMAGE_CONTEXT)
    # 検証
    assert result == (
        "![図](/_api/sources/sample/files/docs/assets/a/fig.png"
        '?ref=0123456789abcdef0123456789abcdef01234567 "図 1")'
    )


def test_rewrite_images_when_parent() -> None:
    """親フォルダと日本語のパス（正常系）。"""
    # 準備
    context = RenderContext(
        links={}, issue_url=None, path="docs/guide/a.md", source="sample", image_ref=None
    )
    # 実行
    result = rewrite_images("![図](../img/%E5%9B%B3.png)", context)
    # 検証
    assert result == "![図](/_api/sources/sample/files/docs/img/%E5%9B%B3.png)"


def test_rewrite_images_when_not_relative() -> None:
    """書き換えない画像（正常系）。"""
    # 準備
    text = (
        "![a](https://e.example/a.png) ![b](/x.png) ![c](../../out.png) `![d](./d.png)`\n\n"
        "```md\n![e](./e.png)\n```"
    )
    # 実行
    result = rewrite_images(text, IMAGE_CONTEXT)
    # 検証
    assert result == text


def test_rewrite_images_when_no_source() -> None:
    """画面の外へ出す Markdown（正常系）。"""
    # 準備
    context = RenderContext(links={}, issue_url=None, path="docs/a.yaml")
    # 実行
    result = rewrite_images("![図](./a.png)", context)
    # 検証
    assert result == "![図](./a.png)"


LINK_CONTEXT = RenderContext(
    links={},
    issue_url=None,
    path="docs/a.yaml",
    source="sample",
    image_ref="abc",
    repository="o/r",
)


def test_rewrite_unserved_links() -> None:
    """配信していないファイル・フォルダ・アンカー付き（正常系）。"""
    # 準備
    context = RenderContext(
        links={},
        issue_url=None,
        path="README.md",
        source="sample",
        image_ref="abc",
        repository="o/r",
    )
    text = '[設定](project-index.yaml "設定") [フォルダ](docs/) [項目](docs/no-such.md#sec)'
    # 実行
    result = rewrite_unserved_links(text, context)
    # 検証
    assert result == (
        '[設定](https://github.com/o/r/blob/abc/project-index.yaml "設定") '
        "[フォルダ](https://github.com/o/r/tree/abc/docs) "
        "[項目](https://github.com/o/r/blob/abc/docs/no-such.md#sec)"
    )


def test_rewrite_unserved_links_when_served() -> None:
    """配信している文書（日本語のパスと URL エンコード）（正常系）。"""
    # 準備
    context = RenderContext(
        links={},
        issue_url=None,
        path="docs/a.yaml",
        source="sample",
        image_ref="abc",
        repository="o/r",
        served_paths=frozenset({"notes/手順.md", "docs/b.yaml"}),
    )
    text = "[手順](../notes/%E6%89%8B%E9%A0%86.md) [手順](../notes/手順.md) [B](./b.yaml)"
    # 実行
    result = rewrite_unserved_links(text, context)
    # 検証
    assert result == text


def test_rewrite_unserved_links_when_decision() -> None:
    """検討事項のリンク（正常系）。"""
    # 準備
    text = "[D-1](../_decisions/D-1)"
    # 実行
    result = rewrite_unserved_links(text, LINK_CONTEXT)
    # 検証
    assert result == "[D-1](../_decisions/D-1)"


def test_rewrite_unserved_links_when_not_relative() -> None:
    """書き換えないリンク（正常系）。"""
    # 準備
    text = (
        "[a](https://e.example/) [b](id:x) [c](/x) [d](#h) [e](../../out.md) "
        "![f](./f.png) `[g](./g.md)`\n\n```md\n[h](./h.md)\n```"
    )
    # 実行
    result = rewrite_unserved_links(text, LINK_CONTEXT)
    # 検証
    assert result == text


def test_rewrite_unserved_links_when_escaped_text() -> None:
    """文字にエスケープした角括弧（正常系）。"""
    # 実行
    result = rewrite_unserved_links("[A / flows\\[正常系\\]](x.md)", LINK_CONTEXT)
    # 検証
    assert result == "[A / flows\\[正常系\\]](https://github.com/o/r/blob/abc/docs/x.md)"


def test_rewrite_unserved_links_when_no_repository() -> None:
    """GitHub のリポジトリかリビジョンが無い（正常系）。"""
    # 準備
    text = "[設定](../project-index.yaml)"
    no_repository = RenderContext(
        links={}, issue_url=None, path="docs/a.yaml", source="sample", image_ref="abc"
    )
    no_ref = RenderContext(
        links={}, issue_url=None, path="docs/a.yaml", source="sample", repository="o/r"
    )
    no_source = RenderContext(
        links={}, issue_url=None, path="docs/a.yaml", image_ref="abc", repository="o/r"
    )
    # 実行
    results = [rewrite_unserved_links(text, c) for c in (no_repository, no_ref, no_source)]
    # 検証
    assert results == [text, text, text]


def test_rewrite_unserved_links_when_root_and_query() -> None:
    """配信元の直下と `?` の後ろ（正常系）。"""
    # 準備
    context = RenderContext(
        links={},
        issue_url=None,
        path="README.md",
        source="sample",
        image_ref="abc",
        repository="o/r",
    )
    # 実行
    result = rewrite_unserved_links("[直下](./) [q](x.md?raw=1)", context)
    # 検証
    assert result == (
        "[直下](https://github.com/o/r/tree/abc) [q](https://github.com/o/r/blob/abc/x.md?raw=1)"
    )


def test_rewrite_text_when_unserved_link() -> None:
    """本文の書き換えを通した配信していない先へのリンクと id のリンク（正常系）。"""
    # 準備
    context = RenderContext(
        links={"c": DocumentLink(title="手順", path="notes/手順.md")},
        issue_url=None,
        path="docs/a.yaml",
        source="sample",
        image_ref="abc",
        repository="o/r",
        served_paths=frozenset({"notes/手順.md"}),
    )
    # 実行
    result = rewrite_text(
        "[手順](id:c) [設定](../project-index.yaml)", context, HEAD, is_markdown=True
    )
    # 検証
    assert result == (
        "[手順](../notes/%E6%89%8B%E9%A0%86.md) "
        "[設定](https://github.com/o/r/blob/abc/project-index.yaml)"
    )


def test_rewrite_unserved_links_when_ref_has_slash() -> None:
    """`/` を含むリビジョン（正常系）。"""
    # 準備
    context = RenderContext(
        links={},
        issue_url=None,
        path="README.md",
        source="sample",
        image_ref="feat/a b",
        repository="o/r",
    )
    # 実行
    result = rewrite_unserved_links("[設定](project-index.yaml)", context)
    # 検証
    assert result == "[設定](https://github.com/o/r/blob/feat/a%20b/project-index.yaml)"


REWRITE_CONTEXT = RenderContext(
    links={"a": DocumentLink(title="A", path="docs/a.yaml")},
    issue_url="https://github.com/o/r/issues/",
    path="docs/b.yaml",
    source="sample",
    image_ref="abc",
    repository="o/r",
    served_paths=frozenset({"docs/a.yaml"}),
)


def test_rewrite_links() -> None:
    """id のリンク・画像・配信していない先へのリンク（正常系）。"""
    # 実行
    result = rewrite_links(
        "[A](id:a) ![図](./x.png) [設定](../project-index.yaml) #26", REWRITE_CONTEXT
    )
    # 検証
    assert result == (
        "[A](a.yaml) ![図](/_api/sources/sample/files/docs/x.png?ref=abc)"
        " [設定](https://github.com/o/r/blob/abc/project-index.yaml) #26"
    )


def test_rewrite_links_when_nested_fence() -> None:
    """4 つの記号の囲みの中の 3 つの記号の囲み（正常系）。"""
    # 準備
    text = "````md\n```md\n[A](id:a)\n```\n[B](id:a)\n````\n\n[C](id:a)\n"
    # 実行
    result = rewrite_links(text, REWRITE_CONTEXT)
    # 検証
    assert result == "````md\n```md\n[A](id:a)\n```\n[B](id:a)\n````\n\n[C](a.yaml)\n"


def test_rewrite_links_when_indented_fence() -> None:
    """字下げした囲みとリストの行にある囲み（正常系）。"""
    # 準備
    text = "- 項目\n\n    ```\n    [A](id:a)\n    ```\n\n1. ```\n   [B](id:a)\n   ```\n"
    # 実行
    result = rewrite_links(text, REWRITE_CONTEXT)
    # 検証
    assert result == text


def test_rewrite_links_when_tilde_fence() -> None:
    """`~~~` の囲みと閉じの無い囲み（正常系）。"""
    # 準備
    text = "~~~\n```\n[A](id:a)\n~~~\n\n```\n[B](id:a)\n"
    # 実行
    result = rewrite_links(text, REWRITE_CONTEXT)
    # 検証
    assert result == text


def test_rewrite_links_when_double_backtick() -> None:
    """2 つのバッククォートの行内のコード（正常系）。"""
    # 実行
    result = rewrite_links("`` `[A](id:a)` `` [B](id:a)", REWRITE_CONTEXT)
    # 検証
    assert result == "`` `[A](id:a)` `` [B](a.yaml)"


def test_rewrite_links_when_code_in_name() -> None:
    """名前に行内のコードを持つリンクと画像（正常系）。"""
    # 準備
    text = "[`x[0]` の](id:a) `[B](id:a)` [`設定`](../project-index.yaml) ![`図`](./x.png)"
    # 実行
    result = rewrite_links(text, REWRITE_CONTEXT)
    # 検証
    assert result == (
        "[`x[0]` の](a.yaml) `[B](id:a)`"
        " [`設定`](https://github.com/o/r/blob/abc/project-index.yaml)"
        " ![`図`](/_api/sources/sample/files/docs/x.png?ref=abc)"
    )


def test_rewrite_links_when_list_fence_in_code() -> None:
    """コードブロックの中の箇条書きの記号と囲みの行（正常系）。"""
    # 準備
    text = "- a\n\n  ```\n  - ```\n  [A](id:a)\n  ```\n[B](id:a)\n"
    # 実行
    result = rewrite_links(text, REWRITE_CONTEXT)
    # 検証
    assert result == "- a\n\n  ```\n  - ```\n  [A](id:a)\n  ```\n[B](a.yaml)\n"


def _angle_anchor(document_id: str, item: str) -> str | None:
    """文書 `a` の項目 `rules[<x>]` だけがアンカー `x` を持つ、項目のアンカーの引き方。"""
    return "x" if (document_id, item) == ("a", "rules[<x>]") else None


def test_rewrite_text_when_angle_brackets() -> None:
    """山括弧を持つ本文と id のリンク（正常系）。"""
    # 準備
    context = RenderContext(
        links={"a": DocumentLink(title="A", path="a.yaml")},
        issue_url=None,
        path="b.yaml",
        item_anchor=_angle_anchor,
    )
    # 実行
    result = rewrite_text("<cmd> [A](id:a#rules[<x>])", context, HEAD, is_markdown=True)
    # 検証
    assert result == "\\<cmd> [A](a.yaml#x)"


def test_rewrite_text_when_choice_angle_brackets() -> None:
    """値の選択肢の説明にある山括弧（正常系）。"""
    # 実行
    result = rewrite_text("'a'（<x> の値） / 'b'（B）", NO_ISSUE, HEAD, is_markdown=True)
    # 検証
    assert result == "- `badge:a` \\<x> の値\n- `badge:b` B"


def test_rewrite_text_when_link_in_code() -> None:
    """2 つのバッククォートの行内のコードと 4 つのバッククォートの囲みの中のリンク（正常系）。"""
    # 準備
    context = RenderContext(
        links={"a": DocumentLink(title="A", path="a.yaml")}, issue_url=None, path="b.yaml"
    )
    text = "`` `x` [A](id:a) ``\n\n````\n```\nx\n```\n[B](id:a)\n````\n\n[C](id:a)"
    # 実行
    result = rewrite_text(text, context, HEAD, is_markdown=True)
    # 検証
    assert result == ("`` `x` [A](id:a) ``\n\n````\n```\nx\n```\n[B](id:a)\n````\n\n[C](a.yaml)")


def test_link_reference_when_angle_brackets() -> None:
    """項目のパスとタイトルに山括弧を持つ参照（正常系）。"""
    # 準備
    context = RenderContext(
        links={"a": DocumentLink(title="Promise<void>", path="a.yaml")},
        issue_url=None,
        path="b.yaml",
        item_anchor=_angle_anchor,
    )
    # 実行
    result = link_reference("a#rules[<x>]", context)
    # 検証
    assert result == "[Promise\\<void> / rules\\[\\<x>\\]](a.yaml#x)"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param("<cmd>+<alt>+q", "\\<cmd>+\\<alt>+q", id="unknown_tags"),
        pytest.param("Promise<void>", "Promise\\<void>", id="after_word"),
        pytest.param("</b>", "\\</b>", id="closing_tag"),
        pytest.param("<table>", "\\<table>", id="known_tag"),
        pytest.param("<!DOCTYPE html>", "\\<!DOCTYPE html>", id="declaration"),
    ],
)
def test_escape_angle_brackets(text: str, expected: str) -> None:
    """HTML として解釈される山括弧（正常系）。"""
    # 実行
    result = escape_angle_brackets(text)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    "text",
    [
        pytest.param("a<br>b<br/>c<br />", id="line_break"),
        pytest.param("<https://e.example/>", id="https_link"),
        pytest.param("<http://e.example/a>", id="http_link"),
        pytest.param("a < b", id="less_than"),
        pytest.param("a <- b", id="arrow"),
    ],
)
def test_escape_angle_brackets_when_kept(text: str) -> None:
    """変えない記載（正常系）。"""
    # 実行
    result = escape_angle_brackets(text)
    # 検証
    assert result == text


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param("\\<a>", "\\<a>", id="one_backslash"),
        pytest.param("\\\\<a>", "\\\\\\<a>", id="two_backslashes"),
    ],
)
def test_escape_angle_brackets_when_escaped(text: str, expected: str) -> None:
    """直前に `\\` がある山括弧（正常系）。"""
    # 実行
    result = escape_angle_brackets(text)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param(
            '<!-- map-data: {"a": "<x> `<y>`"} --> <b>',
            '<!-- map-data: {"a": "<x> `<y>`"} --> \\<b>',
            id="closed",
        ),
        pytest.param("<!-- x", "\\<!-- x", id="unclosed"),
    ],
)
def test_escape_angle_brackets_when_comment(text: str, expected: str) -> None:
    """HTML コメントの中（正常系）。"""
    # 実行
    result = escape_angle_brackets(text)
    # 検証
    assert result == expected


def test_escape_angle_brackets_when_inline_code() -> None:
    """1 つと 2 つのバッククォートの行内のコード（正常系）。"""
    # 実行
    result = escape_angle_brackets("`<a>` `` ` <b> `` <c>")
    # 検証
    assert result == "`<a>` `` ` <b> `` \\<c>"


def test_escape_angle_brackets_when_code_block() -> None:
    """コードブロックの中（正常系）。"""
    # 準備
    text = "````\n```\n<a>\n```\n<b>\n````\n~~~\n<c>\n~~~\n1. ```\n   <d>\n   ```\n<e>"
    # 実行
    result = escape_angle_brackets(text)
    # 検証
    assert result == (
        "````\n```\n<a>\n```\n<b>\n````\n~~~\n<c>\n~~~\n1. ```\n   <d>\n   ```\n\\<e>"
    )


def _symbol_anchor(document_id: str, item: str) -> str | None:
    """文書 `a` の項目 `x_y`・`rules[^[x]_y]` がアンカー `x_y` を持つ、項目のアンカーの引き方。"""
    return "x_y" if document_id == "a" and item in {"x_y", "rules[^[x]_y]"} else None


@pytest.mark.parametrize(
    ("is_markdown", "expected"),
    [
        pytest.param(
            False,
            "\\*\\*重要\\*\\* [#26](https://github.com/o/r_s/issues/26)"
            " [\\_\\_main\\_\\_](a_b.yaml#x_y)",
            id="plain",
        ),
        pytest.param(
            True,
            "**重要** [#26](https://github.com/o/r_s/issues/26) [__main__](a_b.yaml#x_y)",
            id="markdown",
        ),
    ],
)
def test_rewrite_text_when_symbols(*, is_markdown: bool, expected: str) -> None:
    """書式の記号を持つ本文と id のリンク（正常系）。"""
    # 準備
    context = RenderContext(
        links={"a": DocumentLink(title="A", path="a_b.yaml")},
        issue_url="https://github.com/o/r_s/issues/",
        path="b.yaml",
        item_anchor=_symbol_anchor,
    )
    # 実行
    result = rewrite_text(
        "**重要** #26 [__main__](id:a#x_y)", context, HEAD, is_markdown=is_markdown
    )
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    ("is_markdown", "expected"),
    [pytest.param(False, "\\-", id="plain"), pytest.param(True, "-", id="markdown")],
)
def test_rewrite_text_when_symbols_only(*, is_markdown: bool, expected: str) -> None:
    """記号のみの本文（正常系）。"""
    # 実行
    result = rewrite_text("-", NO_ISSUE, HEAD, is_markdown=is_markdown)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    ("is_markdown", "expected"),
    [
        pytest.param(False, "- `badge:a` \\*\\*x\\*\\* の値\n- `badge:b` B", id="plain"),
        pytest.param(True, "- `badge:a` **x** の値\n- `badge:b` B", id="markdown"),
    ],
)
def test_rewrite_text_when_choice_symbols(*, is_markdown: bool, expected: str) -> None:
    """値の選択肢の説明にある書式の記号（正常系）。"""
    # 実行
    result = rewrite_text("'a'（**x** の値） / 'b'（B）", NO_ISSUE, HEAD, is_markdown=is_markdown)
    # 検証
    assert result == expected


def test_link_reference_when_symbols() -> None:
    """項目のパスとタイトルに書式の記号を持つ参照（正常系）。"""
    # 準備
    context = RenderContext(
        links={"a": DocumentLink(title="__main__.py", path="a.yaml")},
        issue_url=None,
        path="b.yaml",
        item_anchor=_symbol_anchor,
    )
    # 実行
    result = link_reference("a#rules[^[x]_y]", context)
    # 検証
    assert result == r"[\_\_main\_\_.py / rules\[\^\[x\]\_y\]](a.yaml#x_y)"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param("**/src/**/*.ts", r"\*\*/src/\*\*/\*.ts", id="glob"),
        pytest.param("__main__.py", r"\_\_main\_\_.py", id="identifier"),
        pytest.param("{a}_{b}_{c}.log", r"{a}\_{b}\_{c}.log", id="placeholder"),
        pytest.param("~~old~~.log", r"\~\~old\~\~.log", id="strikethrough"),
        pytest.param("a==b and c==d", r"a\=\=b and c\=\=d", id="highlight"),
        pytest.param("a = b", "a = b", id="single_equal"),
        pytest.param("^[a-z]+$", r"\^[a-z]+$", id="inline_footnote"),
        pytest.param("x^2", "x^2", id="caret"),
        pytest.param(r"re:\|\s*x\.py$", r"re:\\|\\s\*x\\.py$", id="regex"),
        pytest.param("*", r"\*", id="star_only"),
    ],
)
def test_escape_format_marks(text: str, expected: str) -> None:
    """書式の記号（正常系）。"""
    # 実行
    result = escape_format_marks(text)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param("<a_b>", r"\<a\_b>", id="tag"),
        pytest.param(r"\<a>", r"\\\<a>", id="after_backslash"),
        pytest.param("前<br>後", "前<br>後", id="line_break"),
    ],
)
def test_escape_format_marks_when_angle_brackets(text: str, expected: str) -> None:
    """山括弧と `\\` の並び（正常系）。"""
    # 実行
    result = escape_format_marks(text)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    "text",
    [
        pytest.param("https://example.com/a_b_c", id="url"),
        pytest.param("www.example.com/a_b", id="www"),
        pytest.param("a_b@example.com", id="mail"),
        pytest.param("mailto:a_b@example.com", id="mailto"),
        pytest.param("<https://example.com/a_b>", id="angle_link"),
        pytest.param("<!-- a_b -->", id="comment"),
        pytest.param("`**/*.md`", id="inline_code"),
        pytest.param("```\n__init__\n```", id="code_block"),
        pytest.param("* 項目", id="list_item"),
    ],
)
def test_escape_format_marks_when_kept(text: str) -> None:
    """変えない記載（正常系）。"""
    # 実行
    result = escape_format_marks(text)
    # 検証
    assert result == text


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param(
            "https://example.com/a_b、**z**", r"https://example.com/a_b、\*\*z\*\*", id="wide"
        ),
        pytest.param(
            "(https://example.com/a_b)**z**",
            r"(https://example.com/a_b)\*\*z\*\*",
            id="closing_bracket",
        ),
        pytest.param(
            '"https://example.com/a_b"**z**',
            r'"https://example.com/a_b"\*\*z\*\*',
            id="closing_quote",
        ),
        pytest.param(
            "https://example.com/(a_b)c_d|e_f",
            "https://example.com/(a_b)c_d|e_f",
            id="paired_bracket",
        ),
        pytest.param(r"http://(?:127\.0|localhost)", r"http://(?:127\\.0|localhost)", id="not_url"),
    ],
)
def test_escape_format_marks_when_after_url(text: str, expected: str) -> None:
    """URL の後ろの記号と、URL でない文字列（正常系）。"""
    # 実行
    result = escape_format_marks(text)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param(
            "[a_b](https://example.com/a_b)", r"[a\_b](https://example.com/a_b)", id="link"
        ),
        pytest.param(r"[\_x\_](id:MOD-1#a_b)", r"[\_x\_](id:MOD-1#a_b)", id="escaped"),
        pytest.param('![a*b](./a_b.png "c_d")', r'![a\*b](./a_b.png "c_d")', id="image"),
        pytest.param("[`x_y`](./a_b.md)", "[`x_y`](./a_b.md)", id="inline_code"),
    ],
)
def test_escape_format_marks_when_link(text: str, expected: str) -> None:
    """リンクと画像の文字（正常系）。"""
    # 実行
    result = escape_format_marks(text)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param("* a_b\n* **/x", "* a\\_b\n* \\*\\*/x", id="list"),
        pytest.param("* * *", r"\* \* \*", id="thematic_break"),
        pytest.param("** a", r"\*\* a", id="two_stars"),
    ],
)
def test_escape_format_marks_when_star_line(text: str, expected: str) -> None:
    """`*` で始まる行（正常系）。"""
    # 実行
    result = escape_format_marks(text)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param("*", r"\*", id="star"),
        pytest.param("-", r"\-", id="hyphen"),
        pytest.param("+", r"\+", id="plus"),
        pytest.param("#", r"\#", id="hash"),
        pytest.param(">", r"\>", id="quote"),
        pytest.param("1.", r"1\.", id="number_dot"),
        pytest.param("2)", r"2\)", id="number_bracket"),
        pytest.param("---", r"\---", id="thematic_break"),
        pytest.param("- -", r"\- -", id="spaced_hyphens"),
        pytest.param(">= 0", r"\>= 0", id="comparison"),
        pytest.param("a\n---", "a\n\\---", id="heading_hyphens"),
        pytest.param("a\n=", "a\n\\=", id="heading_equal"),
    ],
)
def test_escape_format_lines(text: str, expected: str) -> None:
    """記号のみの値と `>` で始まる値（正常系）。"""
    # 実行
    result = escape_format_lines(text)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param("- a_b", r"- a\_b", id="list"),
        pytest.param("1. a", "1. a", id="number"),
        pytest.param("# a", "# a", id="heading"),
        pytest.param("> a", "> a", id="quote"),
        pytest.param("```\n-\n```", "```\n-\n```", id="code_block"),
    ],
)
def test_escape_format_lines_when_text_follows(text: str, expected: str) -> None:
    """後ろに空白と文字が続く行（正常系）。"""
    # 実行
    result = escape_format_lines(text)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param("a" * 120, "a" * 100, id="plain"),
        pytest.param("abcde", "abcde", id="short"),
        pytest.param(
            "あ" * 91 + "[A](id:a)" + "い" * 20, "あ" * 91 + "[A](id:a)", id="link_ends_at_limit"
        ),
    ],
)
def test_cut_text(text: str, expected: str) -> None:
    """境界がどの記載の途中でもない（正常系）。"""
    # 実行
    result = cut_text(text, 100)
    # 検証
    assert result == expected


@pytest.mark.parametrize(
    "link",
    [
        pytest.param("[A](id:a)", id="id_link"),
        pytest.param("[A](id:a#flows[正常 系])", id="id_link_with_item"),
        pytest.param('[A](./a.yaml "説明")', id="titled_link"),
        pytest.param("![図](./x.png)", id="image"),
    ],
)
def test_cut_text_when_link(link: str) -> None:
    """境界がリンクか画像の途中（正常系）。"""
    # 実行
    result = cut_text(f"{'あ' * 95}{link}の後ろの文", 100)
    # 検証
    assert result == f"{'あ' * 95}{link}"


@pytest.mark.parametrize(
    "url",
    [
        pytest.param("https://example.com/very/long/path", id="url"),
        pytest.param("<https://example.com/very/long/path>", id="angle_url"),
        pytest.param("user@example.com", id="mail"),
    ],
)
def test_cut_text_when_url(url: str) -> None:
    """境界が URL かメールアドレスの途中（正常系）。"""
    # 実行
    result = cut_text(f"{'あ' * 94} {url}、後ろの文", 100)
    # 検証
    assert result == f"{'あ' * 94} {url}"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param(
            "あ" * 95 + "`[A](id:a)`の後ろの文", "あ" * 95 + "`[A](id:a)`", id="inline_code"
        ),
        pytest.param(
            "あ" * 97 + "[`x[0]` の](id:a)の後ろの文",
            "あ" * 97 + "[`x[0]` の](id:a)",
            id="inline_code_in_link",
        ),
    ],
)
def test_cut_text_when_inline_code(text: str, expected: str) -> None:
    """境界が行内のコードの途中（正常系）。"""
    # 実行
    result = cut_text(text, 100)
    # 検証
    assert result == expected


def test_rewrite_embedded_links() -> None:
    """id のリンク・画像・相対リンク（正常系）。"""
    # 準備
    context = RenderContext(
        links={"a": DocumentLink(title="A", path="docs/a.yaml")},
        issue_url=None,
        path="guide/intro/a.md",
        source="sample",
        image_ref="abc",
        repository="o/r",
        served_paths=frozenset({"docs/a.yaml", "data/b.yaml"}),
    )
    text = "[A](id:a) ![図](./x.png) [設定](../project-index.yaml) [B](./b.yaml#sec) [見出し](#h)"
    # 実行
    result = rewrite_embedded_links(text, context, "data/rows.yaml")
    # 検証
    assert result == (
        "[A](../../docs/a.yaml) ![図](/_api/sources/sample/files/data/x.png?ref=abc)"
        " [設定](https://github.com/o/r/blob/abc/project-index.yaml)"
        " [B](../../data/b.yaml#sec) [見出し](#h)"
    )


def test_rewrite_embedded_links_when_no_repository() -> None:
    """GitHub のリポジトリが無い（正常系）。"""
    # 準備
    context = RenderContext(
        links={},
        issue_url=None,
        path="guide/a.md",
        source="sample",
        image_ref="abc",
        served_paths=frozenset({"data/b.yaml"}),
    )
    # 実行
    result = rewrite_embedded_links(
        "[設定](../project-index.yaml) [B](./b.yaml)", context, "data/rows.yaml"
    )
    # 検証
    assert result == "[設定](../project-index.yaml) [B](../data/b.yaml)"


def test_rewrite_embedded_links_when_code() -> None:
    """コードの中（正常系）。"""
    # 準備
    context = RenderContext(
        links={"a": DocumentLink(title="A", path="docs/a.yaml")},
        issue_url=None,
        path="guide/a.md",
        source="sample",
        served_paths=frozenset({"docs/a.yaml", "data/b.yaml"}),
    )
    text = "`[A](id:a)`\n\n```md\n[B](./b.yaml)\n```\n"
    # 実行
    result = rewrite_embedded_links(text, context, "data/rows.yaml")
    # 検証
    assert result == text


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param("```bash\nls\n```", True, id="backquote"),
        pytest.param("~~~\nls\n~~~", True, id="tilde"),
        pytest.param("文。\n\n   ```bash\n   ls\n   ```", True, id="indented"),
        pytest.param("1. ```bash\n   ls\n   ```", True, id="in_list"),
        pytest.param("```bash\nls", True, id="unclosed"),
        pytest.param("文中の ``` を含む値", False, id="in_sentence"),
        pytest.param("```ls```", False, id="inline_code"),
        pytest.param("1 行目\n2 行目", False, id="multiline"),
        pytest.param("", False, id="empty"),
    ],
)
def test_has_code_block(text: str, *, expected: bool) -> None:
    """コードブロックを開く行を持つかを判定する（正常系）。"""
    # 実行
    result = has_code_block(text)
    # 検証
    assert result is expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        pytest.param("| a | b |\n| --- | --- |\n| 1 | 2 |", True, id="table"),
        pytest.param("文\n| a | b |\n| --- | --- |", True, id="after_sentence"),
        pytest.param("a | b\n--- | ---\n1 | 2", True, id="without_outer_pipes"),
        pytest.param("| a |\n| --- |", True, id="single_column"),
        pytest.param("| a | b |\n|:-|-:|", True, id="alignment"),
        pytest.param("| a \\| b |\n| --- |", True, id="escaped_pipe"),
        pytest.param("| a | b |\r\n| --- | --- |", True, id="crlf"),
        pytest.param("- 項目\n\n  | a | b |\n  | --- | --- |", True, id="in_list"),
        pytest.param("- | a | b |\n  | --- | --- |", True, id="list_first_line"),
        pytest.param("1. 文\n   | a |\n   | --- |", True, id="in_ordered_list"),
        pytest.param("> | a | b |\n> | --- | --- |", True, id="in_quote"),
        pytest.param("    | a |\n    | --- |", True, id="deeply_indented"),
        pytest.param("```\nx\n```\n| a |\n| --- |", True, id="after_code_block"),
        pytest.param("```md\n| a |\n| --- |\n```", False, id="in_code_block"),
        pytest.param("~~~\n| a |\n| --- |", False, id="in_unclosed_code_block"),
        pytest.param("| a |\n```\n| --- |\n```", False, id="divided_by_code_block"),
        pytest.param("a | b の値\n次の行", False, id="pipe_in_sentence"),
        pytest.param("| a | b |\n| --- |", False, id="cell_count_differs"),
        pytest.param("| a |\n\n| --- |", False, id="blank_line_between"),
        pytest.param("| a |\n| --- | x", False, id="text_in_delimiter"),
        pytest.param("見出し\n---", False, id="heading_underline"),
        pytest.param("| --- |", False, id="delimiter_only"),
        pytest.param("", False, id="empty"),
    ],
)
def test_has_table(text: str, *, expected: bool) -> None:
    """コードブロックの外に表を持つかを判定する（正常系）。"""
    # 実行
    result = has_table(text)
    # 検証
    assert result is expected
