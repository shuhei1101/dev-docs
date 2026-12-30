"""スキーマ駆動の Markdown への変換。"""

from __future__ import annotations

import json
import posixpath
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import replace
from datetime import date, datetime
from typing import cast
from urllib.parse import quote

from dev_docs.features.convert.decisions import DECISIONS_KEY
from dev_docs.features.convert.diagrams import er_table_titles, render_diagram
from dev_docs.features.convert.headings import list_headings
from dev_docs.features.convert.inline import (
    cut_text,
    escape_angle_brackets,
    escape_format_lines,
    escape_format_marks,
    has_code_block,
    has_table,
    link_decisions,
    link_reference,
    link_target,
    rewrite_links,
    rewrite_text,
)
from dev_docs.features.convert.schema_node import SchemaNode
from dev_docs.features.convert.types import DiagramHead, DiagramKind, ItemHeading, RenderContext
from dev_docs.integrations.project_index.types import IndexedDocument
from dev_docs.shared.plain_value import (
    PlainDict,
    PlainMapping,
    PlainValue,
    mapping_of,
    mappings_of,
    sequence_of,
    strings_of,
)

MAX_HEADING_LEVEL = 6
FIRST_HEADING_LEVEL = 2
HEADING_KEYS = ("title", "name")
LEAD_KEYS = ("lead", "description")
ATTRIBUTE_MIN = 3
LONG_VALUE_CHARS = 100
WIDE_KEYS = ("description", "summary", "notes")
LABEL_KEYS = ("label", "name")
DIAGRAM_HIDDEN_KEYS = ("id",)
TEST_FILE_KEYS = ("test_file", "test_files")
EXAMPLE_SUFFIX = "_example"
CHECK_MARK = "✓"
CELL_JOINER = "・"
OBJECT_JOINER = "、"
NO_DATE = "-"
# ER 図の実体の列を補うテーブルを持つ、文書のキー
ER_TABLES_KEY = "tables"
# mdmark の表のマーカーの先頭
TABLE_MARKER = "<!-- table"
# ラベルと同じ行に配置すると Markdown として描かれない値の先頭（箇条書き・番号付きリスト・見出し・引用・囲みのコードブロック・HTML コメント）
BLOCK_START = re.compile(r"(?:[-*+]|\d{1,9}[.)]|#{1,6}|>)[ \t]|`{3}|~{3}|<!--")


def _is_empty(value: PlainValue) -> bool:
    """値が空（組み立てずに飛ばす）かを返却する。"""
    return value is None or value == "" or value == [] or value == {}


def _scalar(value: PlainValue) -> str:
    """スカラーを文字列にする（真偽の値は `CHECK_MARK` か空）。"""
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, bool):
        return CHECK_MARK if value else ""
    return str(value)


def _is_scalar(value: PlainValue) -> bool:
    """辞書でも配列でもない値かを返却する。"""
    return not isinstance(value, Mapping | list)


def _is_rows(value: PlainValue) -> bool:
    """辞書だけの配列かを返却する。"""
    return isinstance(value, list) and bool(value) and all(isinstance(v, Mapping) for v in value)


def _is_hidden(sub: SchemaNode | None) -> bool:
    """スキーマが `x-hidden: true` を持つかを返却する（定義が無ければ `False`）。"""
    return sub is not None and sub.hidden


def _escape_cell(text: str, *, is_markdown: bool = False) -> str:
    """セルの山括弧と `|` をエスケープし、改行を `<br>` にする。Markdown と定めた値でなければ、書式の記号もエスケープする。"""
    escape = escape_angle_brackets if is_markdown else escape_format_marks
    escaped = escape(text.replace("\r\n", "\n"))
    return escaped.replace("|", "\\|").replace("\n", "<br>")


def _cell_text(text: str, context: RenderContext | None, *, is_markdown: bool) -> str:
    """セルの文字列のリンクと画像を書き換えてからエスケープする（文脈が無ければ書き換えない）。"""
    # リンクを書き換えた後にエスケープする（先にかけると、`id:` の項目のパスに `\` が入ってリンク先を特定できない）
    rewritten = text if context is None else rewrite_links(text, context)
    return _escape_cell(rewritten, is_markdown=is_markdown)


def _foreign_key(reference: str, context: RenderContext | None) -> str:
    """外部キーの `{分類}/{テーブル}.{カラム}` を、参照先のテーブルへのリンクにする（見つからなければ文字のまま）。"""
    if context is None:
        return _escape_cell(reference)
    table = reference.rpartition(".")[0]
    classification, _, name = table.rpartition("/")
    # 他の分類のテーブル: 同じフォルダの分類の文書へのリンク
    if classification:
        folder = posixpath.dirname(context.path)
        link = context.links.get(posixpath.join(folder, f"{classification}.yaml"))
        if link is None:
            return _escape_cell(reference)
        relative = quote(posixpath.relpath(link.path, folder or "."), safe="/")
        return f"[{escape_format_marks(reference)}]({relative})"
    # 同じ文書のテーブル: 物理名でも論理名にしてから、論理名でそのテーブルの見出しのアンカーへのリンク
    anchor = context.anchors.get(context.table_titles.get(name, name))
    if anchor is None:
        return _escape_cell(reference)
    return f"[{escape_format_marks(reference)}](#{anchor})"


def _object_cell(value: PlainMapping, context: RenderContext | None, node: SchemaNode) -> str:
    """オブジェクトのセル（外部キーは参照先のテーブルへのリンク、それ以外は `キー: 値` の並び）にする。"""
    table = value.get("table")
    if isinstance(table, str):
        return _foreign_key(table, context)
    return OBJECT_JOINER.join(
        f"{_escape_cell(key)}: {_cell_text(_scalar(item), context, is_markdown=node.child(key).is_markdown)}"
        for key, item in value.items()
    )


def _cell(value: PlainValue, context: RenderContext | None, node: SchemaNode) -> str:
    """表のセルの文字列にする。`node` は値のスキーマの定義。"""
    if value is None:
        return ""
    if isinstance(value, Mapping):
        return _object_cell(value, context, node)
    if isinstance(value, list):
        # 文字列のリスト: `・` で繋ぐ。オブジェクトを含む: 要素ごとに改行で繋ぐ
        if all(_is_scalar(item) for item in value):
            return CELL_JOINER.join(_cell(item, context, node.element) for item in value)
        return "<br>".join(_cell(item, context, node.element) for item in value)
    if isinstance(value, str) and context is not None:
        link = link_reference(value, context)
        if link is not None:
            return link
    return _cell_text(_scalar(value), context, is_markdown=node.is_markdown)


def _holds_code_block(value: PlainValue) -> bool:
    """値の文字列か、オブジェクト・配列に含まれる文字列のどれかが、コードブロックを持つかを返却する。"""
    return any(has_code_block(text) for text in strings_of(value))


def _holds_block(value: PlainValue) -> bool:
    """値の文字列か、オブジェクト・配列に含まれる文字列のどれかが、コードブロックか表を持つかを返却する。"""
    return any(has_code_block(text) or has_table(text) for text in strings_of(value))


def _block_cell(value: PlainValue, context: RenderContext | None, node: SchemaNode) -> str:
    """コードブロックか表を持つ値のセルを、最初の行と `…` にする（最初の行に文章が無ければ `…` のみ）。"""
    # オブジェクト・配列: 最初の行に当たる文章が無い
    if not isinstance(value, str):
        return "…"
    lines = value.splitlines()
    first_line = lines[0]
    # コードブロック・表のマーカー・表で始まる値（表は、見出しの行と区切りの行の 2 行で判定する）
    if (
        has_code_block(first_line)
        or first_line.startswith(TABLE_MARKER)
        or has_table("\n".join(lines[:2]))
    ):
        return "…"
    return f"{_cell_text(first_line, context, is_markdown=node.is_markdown)}…"


def _full_text(
    value: PlainValue, context: RenderContext | None, head: DiagramHead | None, node: SchemaNode
) -> str:
    """コードブロックか表を持つ値の全文を、行の詳細に配置する Markdown にする。

    オブジェクトは子ごとに `**{キー}**` の行と値、配列は要素を記載順に並べる。
    `context` と `head` が無い値（埋め込みの表）は、書き換えずにエスケープのみを適用する。
    """
    if isinstance(value, Mapping):
        return "\n\n".join(
            _labeled(key, _full_text(item, context, head, node.child(key)))
            for key, item in value.items()
            if not _is_empty(item)
        )
    if isinstance(value, list):
        return "\n\n".join(
            _full_text(item, context, head, node.element) for item in value if not _is_empty(item)
        )
    text = _scalar(value)
    if context is None or head is None:
        return escape_format_lines(text)
    link = link_reference(value, context) if isinstance(value, str) else None
    if link is not None:
        return link
    return rewrite_text(text, context, head, is_markdown=node.is_markdown)


def _labeled(name: str, body: str) -> str:
    """名前を独立した行にし、中身を次のブロックに配置する。"""
    return f"**{escape_format_marks(name)}**\n\n{body}"


def _row_detail(position: int, body: str) -> str:
    """`position` 行目（見出し行を除いて 1 から）の行の詳細を、mdmark のマーカーで囲んだ Markdown にする。"""
    return f"<!-- row-detail: {json.dumps({'at': position})} -->\n\n{body}\n\n<!-- /row-detail -->"


def _table_marker(args: PlainMapping) -> str:
    """mdmark の表のマーカーを、JSON の引数の 1 行で返す。"""
    return f"{TABLE_MARKER}: {json.dumps(args, ensure_ascii=False)} -->"


def render_table(
    rows: Sequence[PlainMapping],
    item_schema: SchemaNode,
    *,
    table_key: str,
    context: RenderContext | None = None,
    head: DiagramHead | None = None,
    closed: bool = False,
    first: str | None = None,
    hidden: Sequence[str] = (),
) -> str:
    """オブジェクトのリストを mdmark の表のマーカーつきの Markdown の表にし、コードブロックか表を持つ値は行の詳細に入れる。"""
    properties = item_schema.properties
    keys = list(properties)
    keys.extend(key for row in rows for key in row if key not in keys)
    keys = list(dict.fromkeys(keys))
    columns = [
        key
        for key in keys
        if not _is_hidden(properties.get(key)) and any(not _is_empty(row.get(key)) for row in rows)
    ]
    if not columns:
        return ""
    if first in columns:
        columns.remove(first)
        columns.insert(0, first)

    def title(key: str) -> str:
        return item_schema.child(key).title_or(key)

    # 表のマーカーの引数（mdmark は先頭の列を隠せないため、先頭の列は隠す列に入れない）
    marker: PlainDict = {"kind": "data"}
    if closed:
        marker["collapse"] = {"open": False}
    settings: dict[str, PlainDict] = {}
    for key in columns:
        if key in hidden and key != columns[0]:
            settings.setdefault(title(key), {})["hidden"] = True
        if key in WIDE_KEYS:
            settings.setdefault(title(key), {})["width"] = {"mode": "nowrap"}
    if settings:
        marker["columns"] = settings
    lines = [
        _table_marker(marker),
        f"| {' | '.join(title(key) for key in columns)} |",
        f"| {' | '.join('---' for _ in columns)} |",
    ]
    # 文脈が無いか、表のキーのマーカーを出力する文脈: 画面が表と文書の取得の表のキーを対にするための行を先頭に配置する
    if context is None or context.table_key_markers:
        lines.insert(0, f"<!-- dev-docs-table: {table_key} -->")

    def cell(row: PlainMapping, key: str) -> str:
        value = row.get(key)
        # 検討事項の列: リンク先の決まる ID を先にリンクにする
        if key == DECISIONS_KEY and isinstance(value, list) and context is not None:
            value = link_decisions(value, context)
        node = item_schema.child(key)
        # コードブロックか表を持つ値: 全文は行の詳細に配置する
        if _holds_block(value):
            return _block_cell(value, context, node)
        return _cell(value, context, node)

    lines.extend(f"| {' | '.join(cell(row, key) for key in columns)} |" for row in rows)
    lines.append("<!-- /table -->")
    details: list[str] = []
    for position, row in enumerate(rows, start=1):
        bodies = [
            _labeled(title(key), _full_text(row.get(key), context, head, item_schema.child(key)))
            for key in columns
            if _holds_block(row.get(key))
        ]
        if bodies:
            details.append(_row_detail(position, "\n\n".join(bodies)))
    return "\n\n".join(["\n".join(lines), *details])


def render_attributes(
    pairs: Sequence[tuple[str, PlainValue, SchemaNode]], context: RenderContext, head: DiagramHead
) -> str:
    """名前・値・値のスキーマの定義の組を「項目 / 値」の 2 列の表にする。

    長い値は行の詳細に入れ、コードブロックを持つ値は表から除外して、表の後に `**{名前}**` の行と値で並べる。
    """
    rows: list[str] = []
    details: list[str] = []
    codes = [pair for pair in pairs if _holds_code_block(pair[1])]
    plain = [pair for pair in pairs if not _holds_code_block(pair[1])]
    for position, (name, value, node) in enumerate(plain, start=1):
        text = _scalar(value)
        is_markdown = node.is_markdown
        link = link_reference(text, context) if isinstance(value, str) else None
        # 長い値・複数行の値: セルは最初の行の先頭だけにし、全文は行の詳細に配置する
        if link is None and (len(text) > LONG_VALUE_CHARS or "\n" in text):
            first_line = cut_text(text.splitlines()[0], LONG_VALUE_CHARS)
            cell = f"{_cell_text(first_line, context, is_markdown=is_markdown)}…"
            details.append(
                _row_detail(position, rewrite_text(text, context, head, is_markdown=is_markdown))
            )
        else:
            cell = link if link is not None else _cell_text(text, context, is_markdown=is_markdown)
        rows.append(f"| {_escape_cell(name)} | {cell} |")
    table = "\n".join(
        [
            _table_marker({"kind": "plain"}),
            "| 項目 | 値 |",
            "| --- | --- |",
            *rows,
            "<!-- /table -->",
        ]
    )
    # 全ての値がコードブロックを持つ場合は、表を出力しない
    tables = [table, *details] if rows else []
    blocks = [_labeled(name, _full_text(value, context, head, node)) for name, value, node in codes]
    return "\n\n".join([*tables, *blocks])


def _date(value: PlainValue) -> str | None:
    """文書の日時を `YYYY-MM-DD` にする。"""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, str) and value:
        return value[:10]
    return None


class _Builder:
    """文書の値をスキーマに沿って Markdown の塊の並びにする。"""

    def __init__(self, document: IndexedDocument, context: RenderContext, scope: str) -> None:
        self.kind = document.kind
        self.data = document.data
        self.context = context
        self.scope = scope
        self.updated = _date(document.updated) or NO_DATE
        self.blocks: list[str] = []
        # 組み立てのパスから、そのパスの値の見出しを配置した塊の位置
        self.heading_blocks: dict[str, int] = {}
        # 項目のパスと、その項目を組み立てた Markdown（見出しを除く）の組
        self.ranges: list[tuple[str, str]] = []

    def record(self, item: str, start: int) -> None:
        """`start` 以降に配置した塊を、項目のパスの Markdown として記録する。"""
        markdown = "\n\n".join(block for block in self.blocks[start:] if block)
        if markdown:
            self.ranges.append((item, markdown))

    def head(self, title: str) -> DiagramHead:
        """図の部品の定義に入れる題名・範囲・更新日を作る。"""
        return DiagramHead(title=title, scope=self.scope, updated=self.updated)

    def heading(self, text: str, level: int, path: str | None = None) -> None:
        """見出しを配置する（深さは `MAX_HEADING_LEVEL` で止める）。`path` があれば塊の位置を記録する。"""
        if path is not None:
            self.heading_blocks[path] = len(self.blocks)
        marks = "#" * min(level, MAX_HEADING_LEVEL)
        self.blocks.append(f"{marks} {escape_format_marks(text)}")

    def text(self, value: PlainValue, title: str, sub: SchemaNode) -> str:
        """スカラーを、参照のリンクか本文の書き換えにかけた文字列にする。`sub` は値のスキーマの定義。"""
        text = _scalar(value)
        if isinstance(value, str):
            link = link_reference(value, self.context)
            if link is not None:
                return link
            return rewrite_text(text, self.context, self.head(title), is_markdown=sub.is_markdown)
        return text

    def object(
        self,
        data: PlainMapping,
        schema: SchemaNode,
        path: str,
        level: int,
        skip: Sequence[str] = (),
        item_prefix: str | None = None,
        *,
        is_section: bool = False,
    ) -> None:
        """オブジェクトの子を、スキーマの `properties` の順に組み立てる。

        `is_section` は、直前に見出しを配置した `sections` の配列の要素かを表す。

        `item_prefix` を指定すると、子ごとに項目のパス（最上位は `""` でキーのまま、
        `x-key` を持つ配列の要素は `#{配列のキー}[{x-key の値}]` に続けた `.{キー}`）の Markdown を記録する。
        """
        properties = schema.properties
        keys = [
            key
            for key in [*properties, *(key for key in data if key not in properties)]
            if key in data
            and key not in skip
            and not _is_empty(data[key])
            and not _is_hidden(properties.get(key))
        ]

        sub_of = schema.child
        # セクションの要素で、本文に出す子がスカラー 1 つのみ: 要素の見出しで値が決まるため、ラベルを付けない
        labeled = not (is_section and len(keys) == 1 and _is_scalar(data[keys[0]]))

        def is_plain_scalar(key: str) -> bool:
            sub = sub_of(key)
            return (
                _is_scalar(data[key])
                and not sub.get("x-heading")
                and not sub.get("x-shape")
                and key not in TEST_FILE_KEYS
                and not key.endswith(EXAMPLE_SUFFIX)
            )

        index = 0
        while index < len(keys):
            key = keys[index]
            # 見出しも表し方も持たないスカラーの並び: `ATTRIBUTE_MIN` 以上なら属性の表にまとめる
            run = 0
            while index + run < len(keys) and is_plain_scalar(keys[index + run]):
                run += 1
            if run >= ATTRIBUTE_MIN:
                pairs = [
                    (sub_of(name).title_or(name), data[name], sub_of(name))
                    for name in keys[index : index + run]
                ]
                self.blocks.append(render_attributes(pairs, self.context, self.head(self.scope)))
                index += run
                continue
            # リクエスト例・レスポンス例の並び: タブで切り替える
            if key.endswith(EXAMPLE_SUFFIX):
                end = index
                while end < len(keys) and keys[end].endswith(EXAMPLE_SUFFIX):
                    end += 1
                self.examples(data, keys[index:end], sub_of, level)
                index = end
                continue
            # 項目のパスを記録する呼び出し: 子の項目のパスを作る
            item = None
            if item_prefix is not None:
                item = f"{item_prefix}.{key}" if item_prefix else key
            self.value(
                key,
                data[key],
                sub_of(key),
                f"{path}.{key}" if path else key,
                level,
                item=item,
                labeled=labeled,
            )
            index += 1

    def examples(
        self,
        data: PlainMapping,
        keys: Sequence[str],
        sub_of: Callable[[str], SchemaNode],
        level: int,
    ) -> None:
        """例の値ごとに見出しと本文を配置し、`<!-- tabs -->` の範囲で囲む。"""
        self.blocks.append("<!-- tabs -->")
        for key in keys:
            sub = sub_of(key)
            title = sub.title_or(key)
            self.heading(title, level)
            value = data[key]
            self.blocks.append(
                self.text(value, title, sub)
                if _is_scalar(value)
                else _cell(value, self.context, sub)
            )
        self.blocks.append("<!-- /tabs -->")

    def value(
        self,
        key: str,
        value: PlainValue,
        sub: SchemaNode,
        path: str,
        level: int,
        *,
        item: str | None = None,
        labeled: bool = True,
    ) -> None:
        """値 1 つを `x-heading`・`x-shape` に沿って組み立てる。`item` があれば、見出しを除いた範囲を記録する。

        `labeled` が偽なら、`x-heading` が無くても `**{title}**` のラベルを付けない。
        """
        title = sub.title_or(key)
        heading = sub.heading
        shape = sub.shape
        # 検討事項の並び: リンク先の決まる ID を先にリンクにしてから組み立てる
        if key == DECISIONS_KEY and isinstance(value, list):
            value = link_decisions(value, self.context)
        content_level = level
        if heading:
            self.heading(str(heading), level, path)
            content_level = level + 1
        start = len(self.blocks)
        if key in TEST_FILE_KEYS:
            self.test_files(title, value)
        elif shape == "diagram" and isinstance(value, Mapping):
            self.diagram(title, value, sub, path)
        elif shape == "sections" and isinstance(value, list | Mapping):
            # セクションの並び: 範囲は要素の中の項目ごとに記録する
            self.sections(value, sub, path, content_level, item=item)
            return
        elif shape == "attributes" and isinstance(value, Mapping):
            self.attributes(value, sub)
        elif shape == "list" and isinstance(value, list):
            self.bullets(value, title, sub.element)
        elif shape == "table" and _is_rows(value):
            # 辞書だけの配列なので、要素はそのまま表の行になる
            self.table(mappings_of(value), sub, path)
        else:
            self.plain(title, value, sub, path, content_level, labeled=labeled and not heading)
        if item is not None:
            self.record(item, start)

    def test_files(self, title: str, value: PlainValue) -> None:
        """対応テストファイルを、引き先があればリンク、無ければ行内のコードの 1 列の閉じた表にする。"""
        paths = [str(item) for item in value] if isinstance(value, list) else [str(value)]
        cells = [link_reference(path, self.context) or f"`{path}`" for path in paths]
        lines = [
            _table_marker({"kind": "plain", "collapse": {"open": False}}),
            f"| {title} |",
            "| --- |",
        ]
        lines.extend(f"| {cell} |" for cell in cells)
        lines.append("<!-- /table -->")
        self.blocks.append("\n".join(lines))

    def table(self, rows: Sequence[PlainMapping], sub: SchemaNode, path: str) -> None:
        """オブジェクトのリストを表にする。"""
        table = render_table(
            rows,
            sub.element,
            table_key=f"{self.kind}:{path}",
            context=self.context,
            head=self.head(self.scope),
        )
        if table:
            self.blocks.append(table)

    def bullets(self, values: Sequence[PlainValue], title: str, element: SchemaNode) -> None:
        """リストを箇条書きにする（文字列は参照のリンクか本文の書き換えにかける）。`element` は要素のスキーマの定義。"""
        items = [
            self.text(item, title, element)
            if _is_scalar(item)
            else _cell(item, self.context, element)
            for item in values
            if not _is_empty(item)
        ]
        self.blocks.append("\n".join(f"- {item}" for item in items))

    def diagram(self, title: str, value: PlainMapping, sub: SchemaNode, path: str) -> None:
        """図と、続けて同じ値の閉じた元データの表を配置する。"""
        kind = cast("DiagramKind", sub.raw.get("x-diagram", "flowchart"))
        # ER 図の列を補う同じ文書のテーブル（ER 図以外は使用しない）
        tables = self.data.get(ER_TABLES_KEY)
        self.blocks.append(
            render_diagram(
                value,
                kind,
                self.head(title),
                tables=mappings_of(tables),
                link=lambda target: link_target(target, self.context),
            )
        )
        for key, rows in value.items():
            if not _is_rows(rows):
                continue
            row_mappings = mappings_of(rows)
            present = {name for row in row_mappings for name in row}
            self.blocks.append(
                render_table(
                    row_mappings,
                    sub.child(key).element,
                    table_key=f"{self.kind}:{path}.{key}",
                    context=self.context,
                    head=self.head(title),
                    closed=True,
                    first=next((name for name in LABEL_KEYS if name in present), None),
                    hidden=[name for name in DIAGRAM_HIDDEN_KEYS if name in present],
                )
            )

    def attributes(self, value: PlainMapping, sub: SchemaNode) -> None:
        """子のスカラーを「項目 / 値」の表にする。"""
        pairs = [
            (sub.child(key).title_or(key), item, sub.child(key))
            for key, item in value.items()
            if _is_scalar(item) and not _is_empty(item) and not sub.child(key).hidden
        ]
        if pairs:
            self.blocks.append(render_attributes(pairs, self.context, self.head(self.scope)))

    def sections(
        self,
        value: PlainValue,
        sub: SchemaNode,
        path: str,
        level: int,
        *,
        item: str | None = None,
    ) -> None:
        """要素・子を 1 つ深い見出しのセクションにする。`item` があれば `x-key` の要素の中の項目の範囲を記録する。"""
        if isinstance(value, list):
            items = sub.element
            x_key = sub.x_key
            for index, element in enumerate(value):
                label = element.get(x_key) if isinstance(element, Mapping) and x_key else None
                child_path = f"{path}[{index}]"
                self.heading(str(label if label is not None else index + 1), level, child_path)
                if isinstance(element, Mapping):
                    # 記録する配列の `x-key` を持つ要素: 要素の中の項目を `#{配列}[{x-key の値}]` のパスで記録する
                    prefix = f"#{item}[{label}]" if item is not None and label is not None else None
                    self.object(
                        element,
                        items,
                        child_path,
                        level + 1,
                        skip=[x_key] if x_key else [],
                        item_prefix=prefix,
                        is_section=True,
                    )
                elif not _is_empty(element):
                    self.blocks.append(self.text(element, str(index + 1), items))
            return
        for key, child in mapping_of(value).items():
            child_sub = sub.child(key)
            if _is_empty(child) or child_sub.hidden:
                continue
            self.heading(child_sub.heading_or(key), level, f"{path}.{key}")
            self.value(
                key,
                child,
                child_sub.without_heading(),
                f"{path}.{key}",
                level + 1,
                labeled=False,
            )

    def plain(
        self,
        title: str,
        value: PlainValue,
        sub: SchemaNode,
        path: str,
        level: int,
        *,
        labeled: bool,
    ) -> None:
        """`x-shape` が無い値を、種類ごとの既定の表し方で組み立てる。"""
        if _is_scalar(value):
            text = self.text(value, title, sub)
            # 見出しの下の値: そのまま配置する
            if not labeled:
                self.blocks.append(text)
            # 複数行・ブロックで始まる値: ラベルを独立した行にし、値を次のブロックに配置する
            elif "\n" in text or BLOCK_START.match(text):
                self.blocks.append(f"**{title}**")
                self.blocks.append(text)
            else:
                self.blocks.append(f"**{title}**: {text}")
            return
        if labeled:
            self.blocks.append(f"**{title}**")
        if isinstance(value, Mapping):
            self.object(value, sub, path, level)
        elif _is_rows(value):
            self.table(mappings_of(value), sub, path)
        else:
            self.bullets(sequence_of(value), title, sub.element)


def _table_paths(tables: PlainValue) -> dict[str, str]:
    """文書の `tables` の要素の `title` と、その要素の見出しを配置する組み立てのパスの組を集める（同じ `title` は最初の要素）。"""
    paths: dict[str, str] = {}
    if not isinstance(tables, list):
        return paths
    for index, element in enumerate(tables):
        if isinstance(element, Mapping) and element.get("title"):
            paths.setdefault(str(element["title"]), f"{ER_TABLES_KEY}[{index}]")
    return paths


def _item_steps(item: str) -> list[tuple[str, bool]] | None:
    """項目のパスを、`[` と `]` の対応を数えて（名前か `[...]` の値, `[...]` か）の並びに分ける。

    記載方法の誤ったパス（閉じない `[`・対応する `[` の無い `]`・`[{値}]` の直後が `.`・`[`・末尾のどれでもない・空の名前）は `None` を返却する。
    """
    steps: list[tuple[str, bool]] = []
    position = 0
    while True:
        # 名前: 次の `.`・`[`・`]` の手前まで
        end = position
        while end < len(item) and item[end] not in ".[]":
            end += 1
        name = item[position:end]
        if not name:
            return None
        steps.append((name, False))
        # `[` が続く間: 対応する `]` までを 1 つの値にする
        while end < len(item) and item[end] == "[":
            close = _closing_bracket(item, end)
            if close is None:
                return None
            steps.append((item[end + 1 : close], True))
            end = close + 1
        # 末尾: 分け終えた
        if end == len(item):
            return steps
        # `.` 以外（`]`・文字）が続く: 記載方法の誤り
        if item[end] != ".":
            return None
        position = end + 1


def _closing_bracket(item: str, start: int) -> int | None:
    """`start` の `[` に対応する `]` の位置を返却する。閉じなければ `None`。"""
    depth = 0
    for index in range(start, len(item)):
        if item[index] == "[":
            depth += 1
        elif item[index] == "]":
            depth -= 1
            # 深さが 0 に戻った `]` が対応する `]`
            if depth == 0:
                return index
    return None


def _select_element(elements: Sequence[PlainValue], x_key: str, label: str) -> PlainMapping | None:
    """`x-key` が `label` の最初の要素、無ければ `{値}#{順番}` の順番目の要素を返却する。"""
    matches = [e for e in elements if isinstance(e, Mapping) and str(e.get(x_key)) == label]
    # 値がそのまま一致する要素がある: その最初の要素
    if matches:
        return matches[0]
    # 末尾が `#{整数}`: `#{整数}` を除いた値の要素の、整数番目（1 始まり）
    value, sep, order = label.rpartition("#")
    if not sep or not order.isdecimal():
        return None
    same = [e for e in elements if isinstance(e, Mapping) and str(e.get(x_key)) == value]
    index = int(order)
    return same[index - 1] if 1 <= index <= len(same) else None


def _position(elements: Sequence[PlainValue], element: PlainMapping) -> int:
    """配列の中の `element` そのもの（同じオブジェクト）の位置（0 始まり）を返却する。"""
    return next(index for index, candidate in enumerate(elements) if candidate is element)


def item_heading(data: PlainMapping, schema: PlainMapping, item: str) -> ItemHeading | None:
    """文書の項目のパスが、スキーマ駆動の変換で見出しになる項目を指すとき、その見出しと組み立てのパスを返却する。"""
    steps = _item_steps(item)
    # 記載方法の誤った項目のパスは見出しにならない
    if steps is None:
        return None
    value: PlainValue = data
    sub: PlainValue = schema
    heading: PlainValue = None
    path = ""
    for step, bracketed in steps:
        if not isinstance(sub, Mapping):
            return None
        node = SchemaNode(raw=sub)
        # 型の絞り込みを受けない今の値（辞書の子の取り出しに使用する）
        current: PlainValue = value
        # `{キー}`: 辞書のキーへ進み、キーの `x-heading` がこのステップの見出し
        if not bracketed:
            if not isinstance(value, Mapping):
                return None
            sub = mapping_of(node.get("properties")).get(step)
            value = mapping_of(current).get(step)
            # スキーマの無いキー・変換が飛ばす値（空・`x-hidden`）は見出しにならない
            if not isinstance(sub, Mapping) or _is_empty(value) or SchemaNode.of(sub).hidden:
                return None
            heading = sub.get("x-heading")
            path = f"{path}.{step}" if path else step
            continue
        # `[{値}]`: `sections` の値だけが見出しを持つ
        if node.shape != "sections":
            return None
        x_key = node.x_key
        # 配列: `x-key` が値の要素（無ければ `{値}#{順番}` の順番目）へ進み、その `x-key` の値が見出し
        if isinstance(value, Sequence) and not isinstance(value, str) and x_key:
            element = _select_element(value, x_key, step)
            if element is None:
                return None
            path = f"{path}[{_position(value, element)}]"
            value = element
            heading = str(value.get(x_key))
            sub = node.get("items")
        # 辞書: 値をキーにした子へ進み、変換が子に付ける見出しがこのステップの見出し
        elif isinstance(value, Mapping):
            if step not in value:
                return None
            child_sub = node.child(step)
            child_value = mapping_of(current).get(step)
            # 変換が飛ばす子（空・`x-hidden`）は見出しにならない
            if _is_empty(child_value) or child_sub.hidden:
                return None
            sub = child_sub.raw
            value = child_value
            heading = child_sub.heading_or(step)
            path = f"{path}.{step}"
        else:
            return None
    return ItemHeading(text=str(heading), path=path) if heading else None


def _first(data: PlainMapping, keys: Sequence[str]) -> str | None:
    """`keys` のうち最初に値を持つキーを返却する。"""
    return next((key for key in keys if not _is_empty(data.get(key))), None)


def _assemble(document: IndexedDocument, schema: PlainMapping, context: RenderContext) -> _Builder:
    """文書をスキーマ駆動の変換の組み立てにかけ、塊を並べた組み立てを返却する。"""
    data = document.data
    tables = data.get(ER_TABLES_KEY)
    context = replace(context, table_titles=er_table_titles(mappings_of(tables)))
    root = SchemaNode.of(schema)
    heading_key = _first(data, HEADING_KEYS)
    lead_key = _first(data, LEAD_KEYS)
    name = str(data[heading_key]) if heading_key else str(document.metadata["name"])
    builder = _Builder(document, context, name)
    builder.blocks.append(f"# {escape_format_marks(name)}")
    if heading_key:
        builder.record(heading_key, 0)
    if lead_key:
        start = len(builder.blocks)
        builder.blocks.append(builder.text(data[lead_key], name, root.child(lead_key)))
        builder.record(lead_key, start)
    used = [key for key in (heading_key, lead_key) if key]
    builder.object(data, root, "", FIRST_HEADING_LEVEL, skip=used, item_prefix="")
    return builder


def _build(document: IndexedDocument, schema: PlainMapping, context: RenderContext) -> _Builder:
    """文書を組み立て、同じ文書のテーブルがあれば、その見出しのアンカーを文脈に与えてもう一度組み立てる。"""
    data = document.data
    paths = _table_paths(data.get(ER_TABLES_KEY))
    builder = _assemble(document, schema, context)
    # テーブルの `title` が無い: 外部キーのリンクのアンカーが要らないため、1 回の組み立てで返却する
    if not paths:
        return builder
    # テーブルの `title` がある: 組み立てのパスごとの ID から、`title` ごとのアンカーを作ってもう一度組み立てる
    ids = _path_anchors(builder)
    anchors = {title: ids[path] for title, path in paths.items() if path in ids}
    return _assemble(document, schema, replace(context, anchors=anchors))


def schema_to_markdown(
    document: IndexedDocument, schema: PlainMapping, context: RenderContext
) -> str:
    """YAML の文書をスキーマの `x-heading`・`x-shape`・`x-key`・`x-diagram`・`x-hidden`・`title` に沿って Markdown にする。"""
    builder = _build(document, schema, context)
    # 項目の範囲を記録する文脈: 最後の組み立ての組だけを入れる
    if context.item_ranges is not None:
        context.item_ranges.clear()
        context.item_ranges.extend(builder.ranges)
    return "\n\n".join(block for block in builder.blocks if block) + "\n"


def heading_anchors(document: IndexedDocument, schema: PlainMapping) -> dict[str, str]:
    """文書をスキーマ駆動の変換にかけたときに見出しを配置する組み立てのパスごとに、mdmark が付ける ID を返却する。"""
    context = RenderContext(links={}, issue_url=None, path=document.path)
    return _path_anchors(_assemble(document, schema, context))


def _path_anchors(builder: _Builder) -> dict[str, str]:
    """組み立ての塊の見出しに mdmark と同じ規則で ID を付け、見出しを配置した組み立てのパスごとの ID を返却する。"""
    paths = {position: path for path, position in builder.heading_blocks.items()}
    used: dict[str, int] = {}
    anchors: dict[str, str] = {}
    # 先頭の塊は文書の名前の見出し 1 で、画面が本文から除いて描くため数えない
    for position, block in enumerate(builder.blocks[1:], start=1):
        headings = list_headings(block, used)
        # 組み立てのパスの見出しの塊: その塊の見出しの ID がパスのアンカー
        if position in paths and headings:
            anchors[paths[position]] = headings[0].id
    return anchors
