"""変換の選択と、表のキーの取り出し。"""

from __future__ import annotations

import re
from collections.abc import Collection, Mapping, Sequence
from dataclasses import replace

from dev_docs.features.convert.embed import expand_embeds
from dev_docs.features.convert.headings import FENCE, match_item_anchors
from dev_docs.features.convert.inline import (
    rewrite_images,
    rewrite_links,
    rewrite_unserved_links,
)
from dev_docs.features.convert.markdown import heading_anchors, item_heading, schema_to_markdown
from dev_docs.features.convert.types import (
    Converted,
    ConvertFailure,
    DocumentLink,
    ForeignSource,
    RenderContext,
)
from dev_docs.features.documents.fields import is_markdown_body
from dev_docs.integrations.project_index.types import (
    DocumentDetail,
    IndexedDocument,
    SourceView,
)
from dev_docs.shared.plain_value import PlainMapping, PlainValue

TABLE_KEY_PATTERN = r"^<!-- dev-docs-table: (?P<key>.+) -->$"

TABLE_MARKER_PATTERN = r"^<!-- table:.*-->$"
SEPARATOR_ROW = re.compile(r"^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$")


def _strip_table_keys(markdown: str, kind: str) -> tuple[str, list[str]]:
    """表のキーのマーカーを取り除き、本文の表を出る順に表のキーと並べる。"""
    key_pattern = re.compile(TABLE_KEY_PATTERN)
    marker_pattern = re.compile(TABLE_MARKER_PATTERN)
    lines = markdown.splitlines(keepends=True)
    kept: list[str] = []
    keys: list[str] = []
    fence: str | None = None
    pending: str | None = None
    in_table = False
    for index, line in enumerate(lines):
        text = line.rstrip("\r\n")
        opened = FENCE.match(line)
        if fence is None and opened:
            fence = opened.group("mark")
            pending, in_table = None, False
        elif fence is not None:
            if (
                opened
                and opened.group("mark")[0] == fence[0]
                and len(opened.group("mark")) >= len(fence)
            ):
                fence = None
        else:
            matched = key_pattern.match(text)
            if matched:
                pending = matched.group("key")
                continue
            is_row = text.lstrip().startswith("|")
            if is_row and not in_table:
                following = lines[index + 1].rstrip("\r\n") if index + 1 < len(lines) else ""
                if SEPARATOR_ROW.match(following):
                    keys.append(pending or f"{kind}:table[{len(keys)}]")
                    pending, in_table = None, True
            elif not is_row:
                in_table = False
                if text.strip() and not marker_pattern.match(text):
                    pending = None
        kept.append(line)
    return "".join(kept), keys


def _links(
    view: SourceView,
    documents: Sequence[IndexedDocument],
) -> tuple[dict[str, DocumentLink], dict[str, IndexedDocument]]:
    """文書の ID・ファイルのパス・本文のファイルのパスからリンクの辞書と、ID から文書の辞書を作る。"""
    links: dict[str, DocumentLink] = {}
    by_id: dict[str, IndexedDocument] = {}
    # 変換スクリプトを使用する種類
    converted_kinds = {row.id for row in view.documents if row.converter is not None}
    for found in documents:
        link = DocumentLink(
            title=found.name, path=found.path, converted=found.kind in converted_kinds
        )
        by_id.setdefault(found.id, found)
        for key in (found.id, found.path, found.body_path):
            if key is not None:
                links.setdefault(key, link)
    return links, by_id


def _served_paths(documents: Sequence[IndexedDocument]) -> frozenset[str]:
    """同じリビジョンの文書の、文書のファイルと本文のファイルのパスの集合を作る。"""
    paths = {found.path for found in documents}
    paths.update(found.body_path for found in documents if found.body_path is not None)
    return frozenset(paths)


class ConvertService:
    """文書の行の設定で変換を選んで Markdown を描き、埋め込みを展開して表のキーを取り出す。

    `converters[]` のスクリプトは project-index が実行して結果を返却するため、状態を持たない。
    """

    def _context(
        self,
        view: SourceView,
        document: IndexedDocument,
        documents: Sequence[IndexedDocument],
        linkable: Collection[str],
        foreign: Mapping[str, ForeignSource],
        image_ref: str | None,
    ) -> RenderContext:
        """同じリビジョンと別の配信元の文書を ID・パスで参照するリンクのリンク先と、Issue の URL を集める。"""
        links, by_id = _links(view, documents)
        foreign_links: dict[str, Mapping[str, DocumentLink]] = {}
        foreign_by_id: dict[str, dict[str, IndexedDocument]] = {}
        for source, found_source in foreign.items():
            foreign_links[source], foreign_by_id[source] = _links(
                found_source.view, found_source.documents
            )

        # 文書の ID から見出しのアンカーの一覧。描画する 1 件の中で文書ごとに 1 回だけ作る
        anchors_by_id: dict[str, dict[str, str]] = {}

        def lookup(document_id: str) -> tuple[IndexedDocument, SourceView] | None:
            """同じ配信元か、`{配信元の ID}/{文書の ID}` の別の配信元の文書と表示の設定を検索する。"""
            found = by_id.get(document_id)
            if found is not None:
                return found, view
            source, _, foreign_id = document_id.partition("/")
            found = foreign_by_id.get(source, {}).get(foreign_id)
            return None if found is None else (found, foreign[source].view)

        def anchor(document_id: str, item: str) -> str | None:
            """ID の文書の値と行のスキーマで、項目の見出しのアンカーを検索する。"""
            pair = lookup(document_id)
            if pair is None:
                return None
            found, found_view = pair
            row = found_view.row(found.kind)
            if row is None:
                return None
            heading = item_heading(found.data, row.schema, item)
            if heading is None:
                return None
            # 見出しのアンカーの一覧がまだ無い文書: 変換と同じ組み立てで作って記録する
            if document_id not in anchors_by_id:
                anchors_by_id[document_id] = heading_anchors(found, row.schema)
            return anchors_by_id[document_id].get(heading.path)

        repository = view.github_repository
        return RenderContext(
            links=links,
            issue_url=f"https://github.com/{repository}/issues/" if repository else None,
            path=document.path,
            item_anchor=anchor,
            decisions=frozenset(linkable),
            foreign_links=foreign_links,
            source=view.id,
            image_ref=image_ref,
            repository=repository,
            served_paths=_served_paths(documents),
        )

    def render(
        self,
        view: SourceView,
        detail: DocumentDetail,
        documents: Sequence[IndexedDocument],
        *,
        linkable: Collection[str],
        item_ranges: list[tuple[str, str]] | None = None,
        foreign: Mapping[str, ForeignSource] | None = None,
        image_ref: str | None = None,
    ) -> str | ConvertFailure:
        """1 件の文書を、埋め込みのマーカーを残した Markdown にする。

        `item_ranges` を指定すると、スキーマ駆動の変換が項目のパスと Markdown の組を入れる。
        `foreign` は配信元をまたぐ id のリンクの引き先、`image_ref` は本文の画像の URL の `?ref=`。
        """
        failure = detail.failure
        if failure is not None:
            return ConvertFailure(
                reason=failure.reason,
                kind=failure.kind,
                script=failure.script,
                detail=failure.detail,
                file=failure.file,
                line=failure.line,
                column=failure.column,
            )
        document = detail.document
        # 変換スクリプトの出力: リンクと画像だけを書き換える（相対パスの起点は本文のファイル）
        if detail.markdown is not None:
            if document is None:
                return detail.markdown
            converted_context = replace(
                self._context(view, document, documents, linkable, foreign or {}, image_ref),
                path=document.body_path or document.path,
            )
            return rewrite_links(detail.markdown, converted_context)
        if document is None:
            return ConvertFailure(reason="invalid_yaml", kind="", detail="文書がありません")
        if is_markdown_body(document):
            body_context = RenderContext(
                links={},
                issue_url=None,
                path=document.body_path or document.path,
                source=view.id,
                image_ref=image_ref,
                repository=view.github_repository,
                served_paths=_served_paths(documents),
            )
            return rewrite_unserved_links(rewrite_images(document.body, body_context), body_context)
        row = view.row(document.kind)
        schema: PlainMapping = row.schema if row is not None else {}
        context = replace(
            self._context(view, document, documents, linkable, foreign or {}, image_ref),
            item_ranges=item_ranges,
        )
        return schema_to_markdown(document, schema, context)

    def embed_context(
        self,
        view: SourceView,
        document: IndexedDocument,
        documents: Sequence[IndexedDocument],
        *,
        foreign: Mapping[str, ForeignSource],
        image_ref: str | None,
    ) -> RenderContext:
        """埋め込みの値のリンクと画像の書き換えに使用する、マーカーを持つ文書の描画の文脈を作る。"""
        return replace(
            self._context(view, document, documents, (), foreign, image_ref),
            path=document.body_path or document.path,
        )

    def finish(
        self,
        markdown: str,
        kind: str,
        embedded: Mapping[str, PlainValue],
        *,
        context: RenderContext,
    ) -> Converted:
        """埋め込みを展開し、表のキーを取り出した変換の結果にする。"""
        expanded = expand_embeds(markdown, embedded, context=context)
        stripped, keys = _strip_table_keys(expanded, kind)
        return Converted(markdown=stripped, table_keys=keys)

    def item_anchors(
        self, view: SourceView, detail: DocumentDetail, markdown: str
    ) -> dict[str, str]:
        """変換スクリプトを使用する文書の、項目の `id` から本文の見出しの ID への対応を返却する。"""
        document = detail.document
        # スキーマ駆動の変換の文書: リンク元が見出しのアンカーを付けるため、対応を返却しない
        if detail.markdown is None or document is None:
            return {}
        row = view.row(document.kind)
        return {} if row is None else match_item_anchors(markdown, document.data, row.schema)
