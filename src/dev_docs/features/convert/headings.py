"""見出しの ID の一覧と、変換スクリプトの文書の項目から見出しの ID への対応。"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

from dev_docs.features.convert.inline import heading_anchor
from dev_docs.features.convert.schema_node import SchemaNode
from dev_docs.shared.plain_value import PlainMapping, PlainValue, mapping_of, sequence_of

# 囲みのコードブロックの開きと閉じの行（見出しの一覧・表のキーの取り出し・埋め込みの展開が使用する）
FENCE = re.compile(r"^\s{0,3}(?P<mark>`{3,}|~{3,})")
# 画面が文書のタイトルに出すため本文から除く、先頭の見出し 1 の行
LEADING_TITLE = re.compile(r"\A\s*# .*\n?")
# 見出しの一覧が数える ATX の見出しの行（字下げ 0〜3・`#` が 1〜6 個・後ろが空白か行末）
_ATX_HEADING = re.compile(r"^ {0,3}#{1,6}(?:[ \t]+(?P<text>.*?))?[ \t]*$")
# ATX の見出しの末尾の閉じの `#` の並び（前が空白か、見出しの文字が `#` だけ）
_ATX_CLOSING = re.compile(r"(?:^|[ \t]+)#+$")
# 見出しの文字から ID を作れないときの ID（mdmark と同じ）
_EMPTY_HEADING_ID = "heading"


@dataclass(frozen=True, slots=True, kw_only=True)
class Heading:
    """Markdown の見出し 1 つの、照合する値と mdmark が付ける ID。"""

    # 見出しの文字をアンカーにした値。項目の `x-key` の値との照合に使用する
    value: str
    # mdmark が付ける ID（同じ値の 2 つ目以降は `{値}-{n}`）
    id: str
    # 直前の見出しとの間に空行以外の行が無いか
    follows_heading: bool


def _heading_value(text: str) -> str:
    """見出しの文字を照合する値にする（空なら mdmark と同じ `heading`）。"""
    return heading_anchor(text) or _EMPTY_HEADING_ID


def list_headings(markdown: str, used: dict[str, int]) -> list[Heading]:
    """囲みのコードブロックの外の ATX の見出しに、mdmark と同じ規則で ID を付けて並べる。

    `used` は値ごとの出た回数で、続きの Markdown を分けて呼ぶ場合に同じ辞書を指定すると通しの ID を付ける。
    """
    headings: list[Heading] = []
    fence: str | None = None
    # 直前の見出しの後に、空行以外の行がまだ無いか
    adjacent = False
    for line in markdown.splitlines():
        opened = FENCE.match(line)
        # 囲みの外で開きの行: 囲みに入る
        if fence is None and opened:
            fence = opened.group("mark")
            adjacent = False
            continue
        # 囲みの中: 同じ記号が同じ長さ以上続く行で閉じ、それ以外は数えない
        if fence is not None:
            mark = opened.group("mark") if opened else ""
            if mark[:1] == fence[0] and len(mark) >= len(fence):
                fence = None
            continue
        matched = _ATX_HEADING.match(line)
        # 見出しでない行: 空行以外なら、次の見出しは直前の見出しに続かない
        if matched is None:
            adjacent = adjacent and not line.strip()
            continue
        value = _heading_value(_ATX_CLOSING.sub("", (matched.group("text") or "").strip()))
        # 使用済みの値: 前に出た回数を `-{n}` で付ける
        count = used.get(value, 0)
        used[value] = count + 1
        headings.append(
            Heading(
                value=value,
                id=f"{value}-{count}" if count else value,
                follows_heading=adjacent,
            )
        )
        adjacent = True
    return headings


def _merge_repeated(headings: Sequence[Heading]) -> list[Heading]:
    """本文を挟まずに続く同じ値の見出しを、最後の 1 つにまとめる。"""
    merged: list[Heading] = []
    for heading in headings:
        if merged and heading.follows_heading and merged[-1].value == heading.value:
            merged[-1] = heading
        else:
            merged.append(heading)
    return merged


def _section_items(value: PlainValue, x_key: str) -> list[tuple[str, str]]:
    """配列の要素のうち空でない文字列の `id` を持つものの、`id` と見出しと照合する値を並べる。"""
    items: list[tuple[str, str]] = []
    for element in map(mapping_of, sequence_of(value)):
        item_id = element.get("id")
        if isinstance(item_id, str) and item_id:
            label = element.get(x_key)
            items.append((item_id, _heading_value("" if label is None else str(label))))
    return items


def _common_lengths(values: Sequence[str], headings: Sequence[Heading]) -> list[list[int]]:
    """要素の `i` 番目以降と見出しの `j` 番目以降で、順番を保って一致する組の最大の数の表を作る。

    `difflib.SequenceMatcher` は、一致する数が最大の組み合わせを保証しないため使用しない。
    """
    lengths = [[0] * (len(headings) + 1) for _ in range(len(values) + 1)]
    for i in range(len(values) - 1, -1, -1):
        for j in range(len(headings) - 1, -1, -1):
            # 値が一致する: 組にした残りの最大の数に 1 を足す
            if values[i] == headings[j].value:
                lengths[i][j] = lengths[i + 1][j + 1] + 1
            # 一致しない: 要素か見出しを 1 つ飛ばした大きい方
            else:
                lengths[i][j] = max(lengths[i + 1][j], lengths[i][j + 1])
    return lengths


def _match(items: Sequence[tuple[str, str]], headings: Sequence[Heading]) -> dict[str, str]:
    """一致する組の数が最大で、見出しの位置が最も手前にある組み合わせを、`id` から見出しの ID への対応にする。"""
    values = [value for _, value in items]
    lengths = _common_lengths(values, headings)
    anchors: dict[str, str] = {}
    start = 0
    for j, heading in enumerate(headings):
        remaining = lengths[start][j]
        if remaining == 0:
            break
        # 見出しに対応できる最も手前の要素
        i = next((i for i in range(start, len(values)) if values[i] == heading.value), None)
        # 組にすると最大の数を保てない: この見出しを飛ばす
        if i is None or lengths[i + 1][j + 1] + 1 < remaining:
            continue
        # 同じ `id` の要素は最初の対応を使用する
        anchors.setdefault(items[i][0], heading.id)
        start = i + 1
    return anchors


def match_item_anchors(markdown: str, data: PlainMapping, schema: PlainMapping) -> dict[str, str]:
    """変換スクリプトが出した Markdown の見出しと文書の項目を照合し、項目の `id` から見出しの ID への対応を作る。"""
    headings = _merge_repeated(list_headings(LEADING_TITLE.sub("", markdown, count=1), {}))
    anchors: dict[str, str] = {}
    for key, node in SchemaNode.of(schema).properties.items():
        value = data.get(key)
        # 見出しになる要素を持たない定義と、配列でない値は対象にしない
        if node.shape != "sections" or node.x_key is None or not isinstance(value, list):
            continue
        # 配列ごとに本文の全ての見出しと照合し、同じ `id` は先の対応を残す
        anchors = {**_match(_section_items(value, node.x_key), headings), **anchors}
    return anchors
