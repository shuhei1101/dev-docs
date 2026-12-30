"""文字列の値の本文の書き換えと、参照の値のリンクへの組み立て。"""

from __future__ import annotations

import posixpath
import re
from collections.abc import Callable, Iterator, Sequence
from dataclasses import replace
from itertools import pairwise
from urllib.parse import quote, unquote

from dev_docs.features.convert.decisions import DECISION_PAGE_PREFIX
from dev_docs.features.convert.diagrams import render_mermaid
from dev_docs.features.convert.types import DiagramHead, DocumentLink, RenderContext
from dev_docs.shared.plain_value import PlainValue

TREE_LINE = re.compile(r"^(\S.*|(│   |\|   |    )*(├── |└── |\|-- |`-- ).+)$")
TREE_BRANCH = re.compile(r"(├── |└── |\|-- |`-- )")
ISSUE_NUMBER = re.compile(r"(?<![\w/&\[(])#(\d+)\b")
CHOICE = re.compile(r"^'([^']+)'（(.+)）$")
CHOICE_SEPARATOR = " / "
TREE_MIN_LINES = 2
MERMAID_BLOCK = re.compile(r"```mermaid\n(.*?)\n```", re.S)
PLAIN_BLOCK = re.compile(r"^```\n(.*?)\n```$", re.S | re.M)
STEP_LINE = re.compile(r"^\d+\. ")
# コードブロックと表の最初の行の前に持てる、字下げと引用・箇条書き・番号の記号
BLOCK_PREFIX = r"^(?:[ \t]|>|[-*+][ \t]|\d{1,9}[.)][ \t])*"
# コードブロックと表の続きの行の前に持てる、字下げと引用の記号
BLOCK_NEXT_PREFIX = r"^(?:[ \t]|>)*"
# 書き換えないコードブロックを開く行。字下げの桁数によらず、引用・箇条書き・番号の記号の後ろの囲みも含める
CODE_FENCE = re.compile(rf"{BLOCK_PREFIX}(?P<mark>`{{3,}}|~{{3,}})(?P<info>.*)$")
# 書き換えないコードブロックを閉じる行。前に持てるのは字下げと引用の記号だけで、後ろは空白だけ
CODE_FENCE_END = re.compile(rf"{BLOCK_NEXT_PREFIX}(?P<mark>`{{3,}}|~{{3,}})[ \t]*$")
# 表のセルの区切り（エスケープした `|` は区切らない）
CELL_SEPARATOR = re.compile(r"(?<!\\)\|")
# 表の区切りの行のセル
DELIMITER_CELL = re.compile(r"[ \t]*:?-+:?[ \t]*")
# 書き換えない行内のコード。開きと同じ数のバッククォートまでを 1 つにする
INLINE_CODE = re.compile(r"(?<!`)(?P<ticks>`+)(?!`)[^\n]*?(?<!`)(?P=ticks)(?!`)")
# 書き換える間だけ行内のコード 1 つの代わりに配置する文字。Markdown の本文には現れない
CODE_MASK = "\0"
# 変えない範囲（HTML コメント・行内のコード・`<br>`・URL のリンク）か、HTML として解釈される `<`。後者のみ直前の `\` の並び（`slashes`）を持つ
ANGLE_BRACKET = re.compile(
    rf"<!--.*?-->|{INLINE_CODE.pattern}|<br\s*/?>|<https?://[^\s<>]+>"
    r"|(?P<slashes>\\*)<(?=[a-z/!?])(?!br\s*/?>|!--.*?-->|https?://[^\s<>]+>)",
    re.S | re.I,
)
# 自動リンクの URL が手前で終わる文字（空白・山括弧・行内のコードの代わりの文字・全角の句読点と括弧）。文字の集合の中に記載する形式で並べる
AUTO_LINK_STOP = r"\s<>\0、。，．・：；！？「」『』（）【】〔〕｛｝《》〈〉［］…―｜"
# mdmark が自動でリンクにする URL（対の無い半角の括弧・引用符の手前まで）とメールアドレス
AUTO_LINK = (
    r"(?:(?:https?|ftp)://(?=[^\W_])|mailto:|(?<![\w.])www\.)"
    rf"""(?:[^{AUTO_LINK_STOP}()\[\]{{}}"']"""
    rf"|\([^{AUTO_LINK_STOP}()]*\)|\[[^{AUTO_LINK_STOP}\[\]]*\]|\{{[^{AUTO_LINK_STOP}{{}}]*\}}"
    rf"""|"[^{AUTO_LINK_STOP}"]*"|'[^{AUTO_LINK_STOP}']+'|'(?=[^\W_]))+"""
    r"|(?<![\w.+-])[\w.+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+"
)
# 変えない範囲（HTML コメント・URL のリンク・自動リンク・後ろに文字が続く行頭の `*`）か、リンクと画像（`text` だけをエスケープする）か、書式の記号（`symbol`）
FORMAT_MARK = re.compile(
    r"<!--.*?-->|<https?://[^\s<>]+>"
    r"|(?P<open>!?\[)(?P<text>(?:\\.|[^\]\\])*)"
    r'(?P<close>\]\([^)\s\0]+(?:\s+"[^"]*")?\))'
    rf"|{AUTO_LINK}"
    r"|^[ \t]*\*(?=[ \t])(?![* \t]*$)"
    r"|(?P<symbol>\\|[*_~]|={2,}|\^(?=\[))",
    re.S | re.M | re.I,
)
# 値に記載されたリンクの文字の書式の記号（`symbol`）。エスケープ済みの記号は `\` と一緒に取り出して変えない
LINK_TEXT_MARK = re.compile(r"\\.|(?P<symbol>[*_~]|={2,}|\^(?=\[))", re.S)
# 全体が箇条書き・番号・見出し・引用・区切り線の記号だけの行と、`>` の直後に空白以外が続く行の、`\` を入れる位置。番号は数字の後ろ（`lead`）に入れる
LINE_MARK = re.compile(
    r"^(?P<lead>[ \t]*(?:\d{1,9}(?=[.)][ \t]*$))?)"
    r"(?=(?:[-+=]|#{1,6}|-(?:[ \t]*-)+|>(?:[ \t]*>)*|[.)])[ \t]*$|>[^\s])",
    re.M,
)
# 本文の `[名前](id:{文書の ID})`・`[名前](id:{文書の ID}#{項目のパス})`
ID_LINK = re.compile(r"\[(?P<name>[^\]]*)\]\(id:(?P<id>[^)#\s\0]+)(?:#(?P<item>[^)\0]+))?\)")
# 長い値を途中で切らない範囲（id のリンク・リンクと画像・URL のリンク・自動でリンクになる文字列）
LINK_SPAN = re.compile(
    rf"{ID_LINK.pattern}"
    r'|!?\[(?:\\.|[^\]\\])*\]\([^)\s\0]+(?:\s+"[^"]*")?\)'
    rf"|<https?://[^\s<>]+>|{AUTO_LINK}",
    re.S | re.I,
)
# 本文の `![{代替テキスト}]({パス})` の画像。後ろの `"{タイトル}"` はそのまま残す
IMAGE_LINK = re.compile(r'!\[(?P<alt>[^\]]*)\]\((?P<path>[^)\s\0]+)(?P<rest>(?:\s+"[^"]*")?)\)')
# 本文の `[{文字}]({パス})` のリンク（画像を除く）。文字はエスケープした `[`・`]` を含め、後ろの `"{タイトル}"` はそのまま残す
RELATIVE_LINK = re.compile(
    r'(?<!!)\[(?P<text>(?:\\.|[^\]\\])*)\]\((?P<path>[^)\s\0]+)(?P<rest>(?:\s+"[^"]*")?)\)'
)
# リンク・画像のパスを対象と後ろ（`#`・`?` 以降）に分ける
PATH_SUFFIX = re.compile(r"[#?]")
# 画像のパスのスキーム（`https:` など）。スキームを持つ画像は書き換えない
URL_SCHEME = re.compile(r"^[a-z][a-z0-9+.-]*:")
# 見出しのアンカーで落とす記号（mdmark の見出しの `id` と同じ）
ANCHOR_DROP = re.compile(r"[^\w\- ]")


def _choices(text: str, *, is_markdown: bool) -> str | None:
    """値の全体が値の選択肢なら、値ごとのバッジと説明の行を返却する。"""
    parts = text.split(CHOICE_SEPARATOR)
    matches = [CHOICE.match(part.strip()) for part in parts]
    if not all(matches):
        return None
    # Markdown と定めた値の記号は書式のまま残し、山括弧だけをエスケープする
    escape = escape_angle_brackets if is_markdown else escape_format_marks
    return "\n".join(f"- `badge:{m.group(1)}` {escape(m.group(2))}" for m in matches if m)


def _tree(match: re.Match[str]) -> str:
    """言語の無いコードブロックが罫線のファイルツリーなら、言語を `tree` にする。"""
    lines = match.group(1).splitlines()
    is_tree = (
        len(lines) >= TREE_MIN_LINES
        and all(TREE_LINE.match(line) for line in lines)
        and any(TREE_BRANCH.search(line) for line in lines)
    )
    return f"```tree\n{match.group(1)}\n```" if is_tree else match.group(0)


def _is_steps(text: str) -> bool:
    """値の全体が番号付きの箇条書き（字下げの続きの行を含む）かを返却する。"""
    lines = text.splitlines()
    if not lines or not STEP_LINE.match(lines[0]):
        return False
    return all(STEP_LINE.match(line) or line.startswith((" ", "\t")) for line in lines)


def _opening_mark(line: str) -> str | None:
    """コードブロックを開く行なら、囲みの記号の並びを返却する。"""
    matched = CODE_FENCE.match(line)
    if matched is None:
        return None
    mark = matched.group("mark")
    # バッククォートの囲みで後ろにもバッククォートがある: 行内のコード
    if mark[0] == "`" and "`" in matched.group("info"):
        return None
    return mark


def _split_code_blocks(text: str) -> Iterator[tuple[str, bool]]:
    """本文を、コードブロックの外と中の並びに分け、それぞれにコードブロックかを添える。"""
    part: list[str] = []
    fence: str | None = None
    for line in text.splitlines(keepends=True):
        content = line.rstrip("\r\n")
        # 囲みの外: 開きの行の前までを分ける
        if fence is None:
            mark = _opening_mark(content)
            if mark is not None:
                yield "".join(part), False
                part = []
                fence = mark
            part.append(line)
            continue
        part.append(line)
        closed = CODE_FENCE_END.match(content)
        # 囲みの中: 開きと同じ記号が同じ長さ以上続く行で閉じる
        if closed and closed.group("mark").startswith(fence):
            yield "".join(part), True
            part = []
            fence = None
    # 閉じの行が無い囲みは末尾まで
    yield "".join(part), fence is not None


def has_code_block(text: str) -> bool:
    """本文が、コードブロックを開く行を持つかを返却する。"""
    return any(_opening_mark(line) is not None for line in text.splitlines())


def _table_cells(line: str) -> list[str]:
    """字下げと記号を除いた行を、表のセルに分ける（両端の `|` は省ける）。"""
    cells = CELL_SEPARATOR.split(line.strip())
    # 両端の `|`: 外側の空の文字列を除く
    if len(cells) > 1 and not cells[0]:
        cells = cells[1:]
    if len(cells) > 1 and not cells[-1]:
        cells = cells[:-1]
    return cells


def _is_table_start(header: str, delimiter: str) -> bool:
    """続けて並ぶ 2 行が、表の見出しの行と区切りの行かを返却する。"""
    if "|" not in header:
        return False
    cells = _table_cells(re.sub(BLOCK_NEXT_PREFIX, "", delimiter))
    return all(DELIMITER_CELL.fullmatch(cell) for cell in cells) and len(cells) == len(
        _table_cells(re.sub(BLOCK_PREFIX, "", header))
    )


def has_table(text: str) -> bool:
    """本文が、コードブロックの外に Markdown の表を持つかを返却する。"""
    return any(
        _is_table_start(header, delimiter)
        for part, is_code in _split_code_blocks(text)
        if not is_code
        for header, delimiter in pairwise(part.splitlines())
    )


def _outside_blocks(text: str, rewrite: Callable[[str], str]) -> str:
    """コードブロックの外の部分だけを `rewrite` で書き換える。"""
    return "".join(part if is_code else rewrite(part) for part, is_code in _split_code_blocks(text))


def _outside_inline_code(text: str, rewrite: Callable[[str], str]) -> str:
    """行内のコードを 1 文字に置き換えて `rewrite` にかけ、書き換えた後に元へ戻す。

    リンクの名前に行内のコードがあっても、`rewrite` は 1 つのリンクとして扱える。
    `rewrite` は `CODE_MASK` の数と順番を変えない。
    """
    # 本文が置き換えに使用する文字を持つ: CommonMark と同じく U+FFFD にする
    text = text.replace(CODE_MASK, "\ufffd")
    codes = [code.group(0) for code in INLINE_CODE.finditer(text)]
    parts = rewrite(INLINE_CODE.sub(CODE_MASK, text)).split(CODE_MASK)
    # 部分の間に、行内のコードを 1 つずつ戻す
    return parts[0] + "".join(code + part for code, part in zip(codes, parts[1:], strict=True))


def _outside_code(text: str, rewrite: Callable[[str], str]) -> str:
    """コードブロック・行内のコードの外の部分だけを `rewrite` で書き換える。"""
    return _outside_blocks(text, lambda part: _outside_inline_code(part, rewrite))


def escape_angle_brackets(text: str) -> str:
    """HTML として解釈される山括弧の前に `\\` を付け、文字として表示する Markdown にする。"""

    def replace(match: re.Match[str]) -> str:
        slashes = match.group("slashes")
        # 変えない範囲か、直前の `\` が奇数個（エスケープ済み）: そのまま残す
        if slashes is None or len(slashes) % 2:
            return match.group(0)
        # HTML として解釈される `<`: 前に `\` を 1 つ加える
        return f"{slashes}\\<"

    return _outside_blocks(text, lambda block: ANGLE_BRACKET.sub(replace, block))


def _escape_symbol(match: re.Match[str]) -> str:
    """書式の記号の一致なら 1 文字ごとに前へ `\\` を付け、それ以外の一致はそのまま返却する。"""
    symbol: str | None = match.group("symbol")
    return match.group(0) if symbol is None else "".join(f"\\{char}" for char in symbol)


def _escape_format_mark(match: re.Match[str]) -> str:
    """`FORMAT_MARK` の一致 1 つをエスケープする。"""
    # リンクか画像: 文字の部分だけをエスケープする
    if match.group("open") is not None:
        text = LINK_TEXT_MARK.sub(_escape_symbol, match.group("text"))
        return f"{match.group('open')}{text}{match.group('close')}"
    return _escape_symbol(match)


def escape_format_marks(text: str) -> str:
    """書式の記号と山括弧の前に `\\` を付け、文字として表示する Markdown にする。"""
    escaped = _outside_code(text, lambda part: FORMAT_MARK.sub(_escape_format_mark, part))
    # 山括弧を後にかける（先にかけると、山括弧の前に付けた `\\` をもう一度エスケープする）
    return escape_angle_brackets(escaped)


def escape_format_lines(text: str) -> str:
    """ブロックとして配置しても文字が消えないように、書式の記号と記号だけの行をエスケープする。"""
    return _outside_blocks(
        escape_format_marks(text), lambda block: LINE_MARK.sub(r"\g<lead>\\", block)
    )


def heading_anchor(text: str) -> str:
    """見出しの文字列を、その見出しへ飛ぶアンカー（`#` を除く）にする。"""
    return ANCHOR_DROP.sub("", text.strip().lower()).replace(" ", "-")


def _foreign_link(document_id: str, context: RenderContext) -> tuple[str, DocumentLink] | None:
    """`{配信元の ID}/{文書の ID}` を、別の配信元の ID とその文書へのリンクにする（無ければ `None`）。"""
    source, separator, foreign_id = document_id.partition("/")
    links = context.foreign_links.get(source) if separator else None
    link = None if links is None else links.get(foreign_id)
    return None if link is None else (source, link)


def _link_title(document_id: str, context: RenderContext) -> str | None:
    """リンク先の文書のタイトル（同じ配信元にも別の配信元にも無ければ `None`）を返却する。"""
    link = context.links.get(document_id)
    if link is not None:
        return link.title
    foreign = _foreign_link(document_id, context)
    return None if foreign is None else foreign[1].title


def _target(document_id: str, item: str, context: RenderContext) -> str | None:
    """文書の ID と項目のパスから、リンク先のパスとアンカー（リンク先に無ければ `None`）を返却する。

    同じ配信元の文書は相対パス、別の配信元の文書は画面のパス `/{配信元の ID}/{パス}` にする。
    """
    link = context.links.get(document_id)
    if link is not None:
        converted = link.converted
        folder = posixpath.dirname(context.path) or "."
        path = quote(posixpath.relpath(link.path, folder), safe="/")
    else:
        foreign = _foreign_link(document_id, context)
        if foreign is None:
            return None
        source, foreign_document = foreign
        converted = foreign_document.converted
        path = f"/{quote(source, safe='')}/{quote(foreign_document.path, safe='/')}"
    # 変換スクリプトを使用する文書の項目: リンク先の画面が見出しに読み替えるため、項目のパスを付ける
    if converted and item:
        return f"{path}#{quote(item, safe='')}"
    anchor = context.item_anchor(document_id, item) if item else None
    # 項目が見出しになる: その見出しのアンカーを付ける
    return f"{path}#{anchor}" if anchor else path


def link_target(value: str, context: RenderContext) -> str | None:
    """`{文書の ID}#{項目のパス}` を、リンク先の文書のパスとアンカーにする（引き先に無ければ `None`）。

    文書の ID が同じ配信元に無く `{配信元の ID}/{文書の ID}` の形式なら、別の配信元の文書として引く。
    """
    document_id, _, item = value.partition("#")
    return _target(document_id, item, context)


def _link_ids(text: str, context: RenderContext) -> str:
    """`id:` のリンクを、リンク先の文書へのリンクにする（引き先に無ければそのまま）。"""

    def replace(match: re.Match[str]) -> str:
        target = _target(match.group("id"), match.group("item") or "", context)
        return match.group(0) if target is None else f"[{match.group('name')}]({target})"

    return ID_LINK.sub(replace, text)


def rewrite_text(text: str, context: RenderContext, head: DiagramHead, *, is_markdown: bool) -> str:
    """文字列の値の中の図・ファイルツリー・手順・Issue 番号・値の選択肢・id のリンクを mdmark の記法に書き換え、山括弧を文字にする。

    `is_markdown` が偽（スキーマが Markdown と定めていない値）なら、書式の記号も文字にする。
    """
    choices = _choices(text, is_markdown=is_markdown)
    if choices is not None:
        return choices
    text = MERMAID_BLOCK.sub(
        lambda match: render_mermaid(
            match.group(1), head, lambda value: link_target(value, context)
        ),
        text,
    )
    text = PLAIN_BLOCK.sub(_tree, text)
    if _is_steps(text):
        text = f"<!-- steps -->\n\n{text}\n\n<!-- /steps -->"
    issue_url = context.issue_url
    if issue_url is not None:
        text = _outside_code(text, lambda part: ISSUE_NUMBER.sub(rf"[#\1]({issue_url}\1)", part))
    # リンクを書き換えた後にかける（先にかけると、`id:` の項目のパスに `\` が入ってリンク先を特定できない）
    escape = escape_angle_brackets if is_markdown else escape_format_lines
    return escape(rewrite_links(text, context))


def _image_url(path: str, context: RenderContext) -> str | None:
    """画像の相対パスを本文の画像の取得の URL にする（書き換えない画像は `None`）。"""
    if URL_SCHEME.match(path) or path.startswith(("/", "#")):
        return None
    folder = posixpath.dirname(context.path)
    resolved = posixpath.normpath(posixpath.join(folder, unquote(path)))
    # 配信元のフォルダの外へ出るパスは書き換えない
    if resolved == ".." or resolved.startswith("../"):
        return None
    url = f"/_api/sources/{quote(context.source, safe='')}/files/{quote(resolved, safe='/')}"
    if context.image_ref is None:
        return url
    return f"{url}?ref={quote(context.image_ref, safe='')}"


def rewrite_images(text: str, context: RenderContext) -> str:
    """Markdown の本文の相対パスの画像を、本文の画像の取得の URL に書き換える。"""
    if not context.source:
        return text

    def replace(match: re.Match[str]) -> str:
        url = _image_url(match.group("path"), context)
        if url is None:
            return match.group(0)
        return f"![{match.group('alt')}]({url}{match.group('rest')})"

    return _outside_code(text, lambda part: IMAGE_LINK.sub(replace, part))


def _split_suffix(path: str) -> tuple[str, str]:
    """リンクのパスを、対象と後ろ（`#`・`?` 以降）に分ける。"""
    split = PATH_SUFFIX.search(path)
    return (path[: split.start()], path[split.start() :]) if split else (path, "")


def _resolve_link(path: str, base: str) -> str | None:
    """相対リンクのパスを、`base` のファイルのフォルダを基準に配信元の直下からのパスにする（書き換えないリンクは `None`）。"""
    if URL_SCHEME.match(path) or path.startswith(("/", "#")):
        return None
    target, _ = _split_suffix(path)
    resolved = posixpath.normpath(posixpath.join(posixpath.dirname(base), unquote(target)))
    # 配信元のフォルダの外へ出るパスは書き換えない
    if resolved == ".." or resolved.startswith("../"):
        return None
    return resolved


def _github_url(path: str, ref: str, context: RenderContext) -> str | None:
    """配信している文書を指さない相対リンクのパスを GitHub の URL にする（書き換えないリンクは `None`）。"""
    resolved = _resolve_link(path, context.path)
    if resolved is None:
        return None
    # 後ろ（`#`・`?` 以降）は URL の末尾にそのまま残す
    target, suffix = _split_suffix(path)
    # 配信している文書と、検討事項のリンクの書き換えが作るリンクは画面で開くため書き換えない
    if resolved in context.served_paths or resolved.startswith(DECISION_PAGE_PREFIX):
        return None
    kind = "tree" if target.endswith("/") else "blob"
    # リビジョンは URL のパスの一部になるため、`/` を残してセグメントごとにエンコードする
    base = f"https://github.com/{context.repository}/{kind}/{quote(ref, safe='/')}"
    # 配信元の直下（`.`）はパスを付けない
    if resolved == ".":
        return f"{base}{suffix}"
    return f"{base}/{quote(resolved, safe='/')}{suffix}"


def rewrite_unserved_links(text: str, context: RenderContext) -> str:
    """Markdown の本文の、配信している文書を指さない相対リンクを GitHub のファイル・フォルダの URL に書き換える。"""
    # 配信元・GitHub のリポジトリ・リビジョンのどれかが無い: 書き換えない
    ref = context.image_ref
    if not context.source or context.repository is None or ref is None:
        return text

    def replace(match: re.Match[str]) -> str:
        url = _github_url(match.group("path"), ref, context)
        if url is None:
            return match.group(0)
        return f"[{match.group('text')}]({url}{match.group('rest')})"

    return _outside_code(text, lambda part: RELATIVE_LINK.sub(replace, part))


def rewrite_links(text: str, context: RenderContext) -> str:
    """Markdown の id のリンク・相対パスの画像・配信していない先へのリンクを、画面で開ける URL に書き換える。"""
    text = _outside_code(text, lambda part: _link_ids(part, context))
    return rewrite_unserved_links(rewrite_images(text, context), context)


def rewrite_embedded_links(text: str, context: RenderContext, path: str) -> str:
    """埋め込む値のリンクと画像を、値を持つファイル `path` を基準に解決し、`context` の文書から開ける URL に書き換える。"""
    value_context = replace(context, path=path)
    text = rewrite_unserved_links(rewrite_images(text, value_context), value_context)
    folder = posixpath.dirname(context.path) or "."

    def rebase(match: re.Match[str]) -> str:
        """配信している文書を指す相対リンクを、`context` の文書のフォルダからの相対パスにする。"""
        resolved = _resolve_link(match.group("path"), path)
        if resolved is None or resolved not in context.served_paths:
            return match.group(0)
        _, suffix = _split_suffix(match.group("path"))
        relative = quote(posixpath.relpath(resolved, folder), safe="/")
        return f"[{match.group('text')}]({relative}{suffix}{match.group('rest')})"

    text = _outside_code(text, lambda part: RELATIVE_LINK.sub(rebase, part))
    # id のリンクを後に書き換える（先にかけると、`context` の文書からの相対パスを `path` を基準に解決し直す）
    return _outside_code(text, lambda part: _link_ids(part, context))


def _extend(cut: int, spans: Iterator[re.Match[str]]) -> int:
    """`cut` が途中になる範囲があれば、切る位置をその終わりにする。"""
    return next((span.end() for span in spans if span.start() < cut < span.end()), cut)


def cut_text(text: str, limit: int) -> str:
    """1 行の先頭の `limit` 文字を、リンク・画像・行内のコードの途中で切らずに取り出す。"""
    if len(text) <= limit:
        return text
    cut = _extend(limit, INLINE_CODE.finditer(text))
    # 行内のコードの中の記載をリンクとして扱わないように、位置を変えずに置き換える
    masked = INLINE_CODE.sub(lambda code: CODE_MASK * len(code.group(0)), text)
    return text[: _extend(cut, LINK_SPAN.finditer(masked))]


def _escape(text: str) -> str:
    """リンクの文字列の書式の記号・山括弧と `[`・`]` をエスケープする。"""
    return escape_format_marks(text).replace("[", "\\[").replace("]", "\\]")


def link_reference(value: str, context: RenderContext) -> str | None:
    """`{ID}#{項目のパス}` の参照の値を、引き先の文書のタイトル付きのリンクにする（引き先に無ければ `None`）。"""
    target = link_target(value, context)
    if target is None:
        return None
    document_id, _, item = value.partition("#")
    name = _link_title(document_id, context) or document_id
    title = f"{name} / {item}" if item else name
    return f"[{_escape(title)}]({target})"


def link_decisions(values: Sequence[PlainValue], context: RenderContext) -> list[PlainValue]:
    """`decisions` の並びのうち、文脈の `decisions` にある ID を検討事項の文書へのリンクの Markdown にする。"""
    folder = posixpath.dirname(context.path) or "."
    linked: list[PlainValue] = []
    for value in values:
        # リンク先の決まる ID: 文書のフォルダから検討事項の文書のパスへの相対パスのリンク
        if isinstance(value, str) and value in context.decisions:
            relative = quote(posixpath.relpath(f"{DECISION_PAGE_PREFIX}{value}", folder), safe="/")
            linked.append(f"[{value}]({relative})")
        else:
            linked.append(value)
    return linked
