from __future__ import annotations

import time

from dev_docs.features.convert.headings import Heading, list_headings, match_item_anchors
from dev_docs.shared.plain_value import PlainDict

# `x-key` が `name` の `sections` の `items` を持つ種類のスキーマ
SECTIONS_SCHEMA: PlainDict = {
    "properties": {"items": {"type": "array", "x-shape": "sections", "x-key": "name"}}
}


def test_list_headings() -> None:
    """同じ値の 2 つ目以降（正常系）。"""
    # 実行
    result = list_headings("## 手順\n\n段落\n\n### 手順\n", {})
    # 検証
    assert result == [
        Heading(value="手順", id="手順", follows_heading=False),
        Heading(value="手順", id="手順-1", follows_heading=False),
    ]


def test_list_headings_when_follows_heading() -> None:
    """本文を挟まずに続く見出し（正常系）。"""
    # 実行
    result = list_headings("## 確認\n\n### 確認\n", {})
    # 検証
    assert [heading.follows_heading for heading in result] == [False, True]


def test_list_headings_when_code_block() -> None:
    """見出しの間のコードブロック（正常系）。"""
    # 実行
    result = list_headings("## a\n\n```\n# b\n```\n\n## c\n", {})
    # 検証
    assert [heading.value for heading in result] == ["a", "c"]
    assert result[1].follows_heading is False


def test_list_headings_when_used_shared() -> None:
    """分けて呼ぶ場合の連番（正常系）。"""
    # 準備
    used: dict[str, int] = {}
    list_headings("## a\n", used)
    # 実行
    result = list_headings("## a\n", used)
    # 検証
    assert [heading.id for heading in result] == ["a-1"]


def test_match_item_anchors() -> None:
    """group の見出しと同じ値の項目（正常系）。"""
    # 準備
    markdown = "# 準備\n\n## 詳細の手順\n\n### 準備\n\n段落\n\n### 詳細の手順\n"
    data: PlainDict = {
        "items": [
            {"id": "prepare-01", "name": "準備"},
            {"id": "detail-01", "name": "詳細の手順"},
        ]
    }
    # 実行
    result = match_item_anchors(markdown, data, SECTIONS_SCHEMA)
    # 検証
    assert result == {"prepare-01": "準備", "detail-01": "詳細の手順-1"}


def test_match_item_anchors_when_follows_heading() -> None:
    """group の見出しの直後に続く同じ値の項目（正常系）。"""
    # 準備
    data: PlainDict = {"items": [{"id": "check-01", "name": "確認"}]}
    # 実行
    result = match_item_anchors("## 確認\n\n### 確認\n", data, SECTIONS_SCHEMA)
    # 検証
    assert result == {"check-01": "確認-1"}


def test_match_item_anchors_when_not_rendered() -> None:
    """見出しにならない項目が後ろの見出しと一致する（正常系）。"""
    # 準備
    markdown = "## 準備\n\n段落\n\n## 詳細\n\n段落\n\n## 確認\n"
    data: PlainDict = {
        "items": [
            {"id": "prepare-01", "name": "準備"},
            {"id": "hidden-01", "name": "確認"},
            {"id": "detail-01", "name": "詳細"},
            {"id": "check-01", "name": "確認"},
        ]
    }
    # 実行
    result = match_item_anchors(markdown, data, SECTIONS_SCHEMA)
    # 検証
    assert result == {"prepare-01": "準備", "detail-01": "詳細", "check-01": "確認"}


def test_match_item_anchors_when_same_name() -> None:
    """見出しが 1 つにまとまる同じ値の項目（正常系）。"""
    # 準備
    data: PlainDict = {
        "items": [{"id": "check-01", "name": "確認"}, {"id": "check-02", "name": "確認"}]
    }
    # 実行
    result = match_item_anchors("## 確認\n\n### 確認\n", data, SECTIONS_SCHEMA)
    # 検証
    assert result == {"check-01": "確認-1"}


def test_match_item_anchors_when_no_target() -> None:
    """対象の配列が無い（正常系）。"""
    # 準備
    markdown = "## 手順\n"
    table_schema: PlainDict = {
        "properties": {"items": {"type": "array", "x-shape": "table", "x-key": "name"}}
    }
    # 実行
    table = match_item_anchors(
        markdown, {"items": [{"id": "step-01", "name": "手順"}]}, table_schema
    )
    no_id = match_item_anchors(markdown, {"items": [{"name": "手順"}]}, SECTIONS_SCHEMA)
    not_array = match_item_anchors(markdown, {"items": "手順"}, SECTIONS_SCHEMA)
    # 検証
    assert table == {}
    assert no_id == {}
    assert not_array == {}


def test_match_item_anchors_when_multiple_arrays() -> None:
    """対象の配列が 2 つある（正常系）。"""
    # 準備
    schema: PlainDict = {
        "properties": {
            "steps": {"type": "array", "x-shape": "sections", "x-key": "name"},
            "tips": {"type": "array", "x-shape": "sections", "x-key": "name"},
        }
    }
    data: PlainDict = {
        "steps": [{"id": "step-01", "name": "手順"}],
        "tips": [{"id": "tip-01", "name": "補足"}],
    }
    # 実行
    result = match_item_anchors("## 補足\n\n段落\n\n## 手順\n", data, schema)
    # 検証
    assert result == {"step-01": "手順", "tip-01": "補足"}


def test_match_item_anchors_when_many() -> None:
    """想定する最大の件数（正常系）。"""
    # 準備
    markdown = "".join(f"## 項目 {number}\n\n段落\n\n" for number in range(1000))
    data: PlainDict = {
        "items": [{"id": f"item-{number}", "name": f"項目 {number}"} for number in range(1000)]
    }
    # 実行
    started = time.process_time()
    result = match_item_anchors(markdown, data, SECTIONS_SCHEMA)
    elapsed = time.process_time() - started
    # 検証
    assert len(result) == 1000
    assert elapsed < 1
