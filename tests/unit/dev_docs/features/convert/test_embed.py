from __future__ import annotations

from dev_docs.features.convert.embed import embed_paths, expand_embeds

LIST_VALUE = {"items": [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}]}


def test_embed_paths() -> None:
    """重ねず、配信元の外とコードブロックを除く（正常系）。"""
    # 準備
    markdown = (
        "<!-- embed: data/a.yaml#x -->\n"
        "<!-- embed: data/a.yaml#y -->\n"
        "<!-- embed: ../x.yaml -->\n"
        "```text\n<!-- embed: data/b.yaml -->\n```\n"
    )
    # 実行
    result = embed_paths(markdown)
    # 検証
    assert result == ["data/a.yaml"]


def test_expand_embeds() -> None:
    """表に置き換える（正常系）。"""
    # 準備
    markdown = "# T\n\n<!-- embed: data/list.yaml#items -->\n"
    # 実行
    result = expand_embeds(markdown, {"data/list.yaml": LIST_VALUE})
    # 検証
    assert "| a | A |" in result
    assert "| b | B |" in result
    assert "<!-- embed:" not in result


def test_expand_embeds_when_in_code_block() -> None:
    """コードブロックの中は置き換えない（正常系）。"""
    # 準備
    markdown = "```text\n<!-- embed: data/list.yaml#items -->\n```\n"
    # 実行
    result = expand_embeds(markdown, {"data/list.yaml": LIST_VALUE})
    # 検証
    assert result == markdown


def test_expand_embeds_when_missing() -> None:
    """取れなかったパス（正常系）。"""
    # 準備
    markdown = "<!-- embed: none.yaml -->\n"
    # 実行
    result = expand_embeds(markdown, {"none.yaml": None})
    # 検証
    assert "> [!WARNING]\n> 埋め込めません: none.yaml" in result


def test_expand_embeds_when_angle_brackets() -> None:
    """山括弧を持つ表・箇条書き・スカラー（正常系）。"""
    # 準備
    markdown = "<!-- embed: a.yaml#rows -->\n\n<!-- embed: a.yaml#names -->\n\n<!-- embed: a.yaml#text -->\n"
    value = {
        "rows": [{"key": "<cmd>"}],
        "names": ["<alt>", "前<br>後"],
        "text": "Promise<void>",
    }
    # 実行
    result = expand_embeds(markdown, {"a.yaml": value})
    # 検証
    assert "| \\<cmd> |" in result
    assert "- \\<alt>\n- 前<br>後\n" in result
    assert result.endswith("\n\nPromise\\<void>\n")


def test_expand_embeds_when_symbols() -> None:
    """書式の記号を持つ表・箇条書き・スカラー（正常系）。"""
    # 準備
    markdown = "<!-- embed: a.yaml#rows -->\n\n<!-- embed: a.yaml#names -->\n\n<!-- embed: a.yaml#text -->\n"
    value = {
        "rows": [{"key": "**/a/**"}],
        "names": ["__init__.py", "*"],
        "text": r"re:a\.py$",
    }
    # 実行
    result = expand_embeds(markdown, {"a.yaml": value})
    # 検証
    assert r"| \*\*/a/\*\* |" in result
    assert "- \\_\\_init\\_\\_.py\n- \\*\n" in result
    assert result.endswith("\n\nre:a\\\\.py$\n")
