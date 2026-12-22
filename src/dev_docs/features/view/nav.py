"""タブとサイドバーの組み立て。"""

from __future__ import annotations

import posixpath
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from pathlib import PurePosixPath

from pydantic import TypeAdapter, ValidationError

from dev_docs.features.documents.fields import METADATA_KEYS, get_field
from dev_docs.features.filter.fields import known_fields
from dev_docs.features.filter.filters import check_filter, match_filter
from dev_docs.features.filter.types import Condition, Group
from dev_docs.features.view.paths import page_path
from dev_docs.features.view.types import NavItem, NavTab
from dev_docs.integrations.project_index.types import DocumentRow, IndexedDocument, SourceView
from dev_docs.shared.errors import InvalidArgumentError
from dev_docs.shared.plain_value import (
    PlainMapping,
    PlainValue,
    mapping_of,
    mappings_of,
    text_of,
)

OTHER_GROUP = "その他"
FOLDER_GROUP_BY = "@folder"
# メタデータの文字列のタグを `{接頭辞}:` の値でまとめる `group_by` の頭
TAG_PREFIX_GROUP_BY = "tags."
# 主題のタグを指す共通のキー
MAIN_TAGS_KEY = "main_tags"
INDEX_FILE = "index.yaml"
GLOB_CHARS = ("*", "?", "[")


def _link(document: IndexedDocument, title: str | None = None) -> NavItem:
    """文書をサイドバーの `page` の項目にする。"""
    return NavItem(
        kind="page",
        title=title or document.name,
        path=page_path(document),
        excluded=document.excluded,
    )


def _documents_of(documents: Sequence[IndexedDocument], kind: str) -> list[IndexedDocument]:
    """文書の行の文書を、文書のページのパスの昇順で返却する。"""
    return sorted((d for d in documents if d.kind == kind), key=page_path)


def _filter_of(spec: PlainMapping) -> Condition | Group | None:
    """`auto.filter` を条件の木にする（読み取れない条件は `ValidationError`）。"""
    raw = spec.get("filter")
    if raw is None:
        return None
    node: Condition | Group = TypeAdapter(Condition | Group).validate_python(raw)
    return node


def _select(
    documents: Sequence[IndexedDocument],
    spec: PlainMapping,
    *,
    fields: Mapping[str, str],
    today: date,
    rows: Mapping[str, DocumentRow],
) -> list[IndexedDocument]:
    """`auto` の `document` と `filter` に該当する文書を、文書のページのパスの昇順で返却する。"""
    kind = spec.get("document")
    found = sorted((d for d in documents if kind is None or d.kind == str(kind)), key=page_path)
    try:
        node = _filter_of(spec)
    except ValidationError:
        return []
    if node is None:
        return found
    # 使用できない項目・値の条件はタブを空にする（検査は project-index が警告する）
    if check_filter(node, fields):
        return []
    return [
        d
        for d in found
        if match_filter(node, d, fields=fields, today=today, columns=_columns(rows, d.kind))
    ]


def _columns(rows: Mapping[str, DocumentRow], kind: str) -> Mapping[str, str]:
    """文書の行の `metadata`（共通のキー → 列名）。行が無ければ空。"""
    row = rows.get(kind)
    return row.metadata if row is not None else {}


def _tag_titles(value: PlainValue) -> list[PlainValue]:
    """主題のタグの値を、最初の `:` までの接頭辞を除いた名前の並びにする。"""
    tags = value if isinstance(value, list) else [value]
    # 接頭辞の無いタグはそのまま残し、値が無いか、接頭辞の後ろが空のタグは除く
    titles = [str(tag).split(":", 1)[-1] for tag in tags if tag]
    return [title for title in titles if title]


def _group_value(document: IndexedDocument, key: str, columns: Mapping[str, str]) -> PlainValue:
    """`group_by` の値を、共通のキー・対応付けた列・文書の YAML の項目のパスの順で取得する。"""
    # 主題のタグの共通のキー: 文書のメタデータの値から接頭辞を除く
    if key == MAIN_TAGS_KEY:
        return _tag_titles(document.metadata.get(key))
    # ほかの共通のキー: project-index が組み立てた文書のメタデータから取得する
    if key in METADATA_KEYS:
        return document.metadata.get(key)
    # 行の metadata で対応付けたキー: 対応付けた列から取得する
    path = columns.get(key, key)
    try:
        value = get_field(document.data, path)
    except InvalidArgumentError:
        # 項目のパスが誤っている: 値なしとして扱う
        value = None
    # 行の metadata で主題のタグに対応付けた項目のパス: 値から接頭辞を除く
    if path == columns.get(MAIN_TAGS_KEY):
        return _tag_titles(value)
    # `tags.{接頭辞}` で項目のパスの値が無い: メタデータの文字列のタグのうち
    # `{接頭辞}:` で始まるものの、最初の `:` より後ろの値を並べる
    if value is None and key.startswith(TAG_PREFIX_GROUP_BY):
        prefix = f"{key.removeprefix(TAG_PREFIX_GROUP_BY)}:"
        tags = document.metadata.get("tags")
        names = [str(tag) for tag in tags] if isinstance(tags, list) else []
        values = [name.removeprefix(prefix) for name in names if name.startswith(prefix)]
        # 値が空のタグ（`{接頭辞}:` だけ）は group にしない
        return [value for value in values if value]
    # それ以外: 項目のパスの値（無ければ「その他」に入る）
    return value


def _folder_depth(spec: PlainMapping) -> int | None:
    """`auto.folder_depth`（group の階層の数の上限）を取得する。1 以上の整数でなければ `None`。"""
    value = spec.get("folder_depth")
    # bool は int の派生のため、整数として扱わない
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        return None
    return value


def _auto(
    documents: Sequence[IndexedDocument],
    spec: PlainMapping,
    *,
    fields: Mapping[str, str],
    today: date,
    rows: Mapping[str, DocumentRow],
    excluded: Collection[str] = (),
) -> list[NavItem]:
    """`auto` の文書を並べる（`group_by` があれば値ごと・フォルダごとの `group` の項目にする）。

    `excluded` は同じタブで手で記載した `page` が指す文書のページのパスで、結果から除く。
    """
    found = [
        document
        for document in _select(documents, spec, fields=fields, today=today, rows=rows)
        if page_path(document) not in excluded
    ]
    group_by = spec.get("group_by")
    if not group_by:
        return [_link(document) for document in found]
    if group_by == FOLDER_GROUP_BY:
        return folder_items(found, rows=rows, depth=_folder_depth(spec))
    buckets: dict[str, list[NavItem]] = {}
    for document in found:
        value = _group_value(document, str(group_by), _columns(rows, document.kind))
        names = (
            [str(item) for item in value]
            if isinstance(value, list)
            else [str(value)]
            if value
            else [OTHER_GROUP]
        )
        for name in dict.fromkeys(names or [OTHER_GROUP]):
            buckets.setdefault(name, []).append(_link(document))
    return [NavItem(kind="group", title=name, items=links) for name, links in buckets.items()]


def _page(
    view: SourceView, documents: Sequence[IndexedDocument], value: str
) -> IndexedDocument | None:
    """`page` の値（行の id か `{行の id}/{文書の ID}`）が指す文書を探す。"""
    kind, _, doc_id = value.partition("/")
    rows = {row.id: row for row in view.documents}
    if kind not in rows:
        return None
    found = _documents_of(documents, kind)
    if not doc_id:
        return found[0] if len(found) == 1 else None
    return next((d for d in found if d.id == doc_id), None)


@dataclass
class _Folder:
    """フォルダのグループ化の木の 1 階層。"""

    pages: list[IndexedDocument] = field(default_factory=list)
    # このフォルダの直下にある `index.yaml` の文書（階層の上限で入った深いフォルダのものは含めない）
    index_pages: list[IndexedDocument] = field(default_factory=list)
    children: dict[str, _Folder] = field(default_factory=dict)


def _file_path(document: IndexedDocument) -> str | None:
    """フォルダ分けに使用するファイルのパス（管理用の YAML の行の文書は本文のファイル）を返却する。"""
    return document.path if document.record_index is None else document.body_path


def _common_folders(documents: Sequence[IndexedDocument]) -> dict[str, PurePosixPath]:
    """管理用の YAML の行ごとに、本文のファイルの全てに共通する最も深いフォルダを返却する。"""
    parents: dict[str, list[str]] = {}
    for document in documents:
        if document.record_index is not None and document.body_path is not None:
            parent = PurePosixPath(document.body_path).parent.as_posix()
            parents.setdefault(document.kind, []).append(parent)
    return {kind: PurePosixPath(posixpath.commonpath(paths)) for kind, paths in parents.items()}


def _folder_parts(
    document: IndexedDocument,
    rows: Mapping[str, DocumentRow],
    common_folders: Mapping[str, PurePosixPath],
) -> tuple[str, ...]:
    """文書が属する、起点からのフォルダの並びを返却する。"""
    # 管理用の YAML の行の文書: 同じ行の文書に共通するフォルダを起点にする
    if document.record_index is not None:
        if document.body_path is None:
            return ()
        body_path = PurePosixPath(document.body_path)
        return body_path.relative_to(common_folders[document.kind]).parts[:-1]
    row = rows.get(document.kind)
    if row is None:
        return ()
    # ファイル 1 つが 1 文書: 該当する glob のワイルドカードより前のフォルダを起点にする
    path = PurePosixPath(document.path)
    for pattern in row.paths:
        if not path.full_match(pattern):
            continue
        parts = PurePosixPath(pattern).parts
        base = next(
            (index for index, part in enumerate(parts) if any(c in part for c in GLOB_CHARS)),
            len(parts),
        )
        return path.parts[base:-1]
    return ()


def _folder_nav(folder: _Folder) -> list[NavItem]:
    """1 階層を、page（直下の `index.yaml` が先頭）・入れ子の group（フォルダ名の順）の順の項目にする。"""
    pages = [*sorted(folder.index_pages, key=page_path), *sorted(folder.pages, key=page_path)]
    groups = [
        NavItem(kind="group", title=name, items=_folder_nav(folder.children[name]))
        for name in sorted(folder.children)
    ]
    return [*(_link(document) for document in pages), *groups]


def folder_items(
    documents: Sequence[IndexedDocument],
    *,
    rows: Mapping[str, DocumentRow],
    depth: int | None = None,
) -> list[NavItem]:
    """`auto` が選んだ文書を、起点からのフォルダごとの入れ子の `group` にする。

    `depth` は起点から数えて作る `group` の階層の数の上限で、`None` なら制限しない。
    """
    root = _Folder()
    common_folders = _common_folders(documents)
    for document in documents:
        parts = _folder_parts(document, rows, common_folders)
        # 上限より深いフォルダの文書は、上限の階層の group に入れる
        kept = parts[:depth]
        node = root
        for part in kept:
            node = node.children.setdefault(part, _Folder())
        file_path = _file_path(document)
        is_index = file_path is not None and PurePosixPath(file_path).name == INDEX_FILE
        if is_index and kept == parts:
            node.index_pages.append(document)
        else:
            node.pages.append(document)
    return _folder_nav(root)


def _manual_pages(
    view: SourceView, documents: Sequence[IndexedDocument], items: Sequence[PlainMapping]
) -> set[str]:
    """`items[]` を `group` の入れ子までたどり、手で記載した `page` が指す文書のページのパスを集める。"""
    found: set[str] = set()
    for item in items:
        if "group" in item:
            found |= _manual_pages(view, documents, mappings_of(item.get("items")))
        elif "page" in item:
            document = _page(view, documents, str(item["page"]))
            if document is not None:
                found.add(page_path(document))
    return found


def _items(
    view: SourceView,
    documents: Sequence[IndexedDocument],
    items: Sequence[PlainMapping],
    *,
    fields: Mapping[str, str],
    today: date,
    excluded: Collection[str] = (),
) -> list[NavItem]:
    """`items[]` を上から読み取り、サイドバーの項目の並びを作る。"""
    result: list[NavItem] = []
    for item in items:
        if "group" in item:
            children = _items(
                view,
                documents,
                mappings_of(item.get("items")),
                fields=fields,
                today=today,
                excluded=excluded,
            )
            result.append(NavItem(kind="group", title=str(item["group"]), items=children))
        elif "page" in item:
            document = _page(view, documents, str(item["page"]))
            # 無い文書は飛ばす（nav の検査は project-index が行う）
            if document is None:
                continue
            result.append(_link(document, text_of(item, "title")))
        elif "auto" in item:
            auto = _auto(
                documents,
                mapping_of(item["auto"]),
                fields=fields,
                today=today,
                rows={row.id: row for row in view.documents},
                excluded=excluded,
            )
            title = text_of(item, "title")
            # 見出しを持たない並びは、title があれば各行の名前を上書きする
            if title and all(entry.kind == "page" for entry in auto):
                auto = [_link_titled(entry, title) for entry in auto]
            result.extend(auto)
    return result


def _link_titled(entry: NavItem, title: str) -> NavItem:
    """`page` の項目の名前を上書きする。"""
    return NavItem(kind="page", title=title, path=entry.path, excluded=entry.excluded)


def row_title(row: DocumentRow) -> str:
    """文書の行の名前（行の `title`、無ければ `id`）。nav が無いときのタブの名前にもする。"""
    return row.title or row.id


def _source_fields(view: SourceView) -> dict[str, str]:
    """配信元の行のスキーマ（`records` を持つ行は 1 要素のスキーマ）から使用できる項目を作る。

    行の `metadata` で対応付けたキーは、対応付けた列の型（列がスキーマに無ければ `string`）で加える。
    """
    fields = known_fields(row.schema for row in view.documents)
    for row in view.documents:
        row_fields = known_fields([row.schema])
        for key, column in row.metadata.items():
            # 既に使用できる項目（共通のキー・スキーマの項目）はそのまま
            if key in fields:
                continue
            fields[key] = row_fields.get(column, "string")
    return fields


def build_nav(view: SourceView, documents: Sequence[IndexedDocument]) -> list[NavTab]:
    """配信元の `nav` と文書から、上のタブとサイドバーを作る（`active` は全て `False`）。"""
    nav = view.nav
    fields = _source_fields(view)
    today = date.today()  # noqa: DTZ011
    # nav が無い: 有効な文書の行ごとに 1 つのタブを作る
    if not nav:
        return [
            NavTab(
                title=row_title(row),
                active=False,
                items=_auto(
                    documents,
                    {"document": row.id, "group_by": FOLDER_GROUP_BY},
                    fields=fields,
                    today=today,
                    rows={row.id: row},
                ),
            )
            for row in view.documents
        ]
    return [
        NavTab(
            title=str(tab["title"]),
            active=False,
            items=_items(
                view,
                documents,
                mappings_of(tab.get("items")),
                fields=fields,
                today=today,
                excluded=_manual_pages(view, documents, mappings_of(tab.get("items"))),
            ),
        )
        for tab in mappings_of(nav.get("tabs"))
    ]


def first_page(tab: NavTab) -> str | None:
    """タブのサイドバーの一番上の文書のページのパスを返却する。"""

    def walk(items: Sequence[NavItem]) -> str | None:
        for item in items:
            # 文書の項目: そのパス
            if item.kind == "page":
                return item.path
            # 見出しの項目: 下を深さ優先でたどる
            found = walk(item.items)
            if found is not None:
                return found
        return None

    return walk(tab.items)


def _page_items(items: Sequence[NavItem]) -> list[NavItem]:
    """入れ子の項目から page を並び順に平らに集める。"""
    pages: list[NavItem] = []
    for item in items:
        if item.kind == "page":
            pages.append(item)
        pages.extend(_page_items(item.items))
    return pages


def _mark_items(
    items: Sequence[NavItem], versions: Mapping[str, str], base_versions: Mapping[str, str]
) -> list[NavItem]:
    """項目を複製し、page に比較元からの変化を付ける。"""
    result: list[NavItem] = []
    for item in items:
        if item.kind == "group":
            children = _mark_items(item.items, versions, base_versions)
            result.append(item.model_copy(update={"items": children}))
            continue
        path = item.path or ""
        if path not in base_versions:
            change = "added"
        elif versions.get(path) != base_versions[path]:
            change = "modified"
        else:
            change = None
        result.append(item.model_copy(update={"change": change}))
    return result


def _same(a: NavItem, b: NavItem) -> bool:
    """比較元と開いているリビジョンで同じ項目か（`path` か `title` が同じ）。"""
    if a.kind != b.kind:
        return False
    return a.path == b.path if a.kind == "page" else a.title == b.title


def _insert_deleted(
    items: list[NavItem], base_items: Sequence[NavItem], deleted: Mapping[str, NavItem]
) -> list[NavItem]:
    """比較元の並びに合わせて、削除された page を差し込む（見つからない group は先頭の兄弟として扱う）。"""
    result = list(items)
    previous: NavItem | None = None
    for base_item in base_items:
        if base_item.kind == "group":
            match = next((i for i in result if _same(i, base_item)), None)
            if match is not None:
                index = result.index(match)
                result[index] = match.model_copy(
                    update={"items": _insert_deleted(match.items, base_item.items, deleted)}
                )
        elif base_item.path in deleted:
            marker = deleted[base_item.path or ""]
            anchor = next((i for i in result if previous is not None and _same(i, previous)), None)
            index = result.index(anchor) + 1 if anchor is not None else 0
            result.insert(index, marker)
        previous = base_item
    return result


def mark_nav_changes(
    tabs: Sequence[NavTab],
    base_tabs: Sequence[NavTab],
    *,
    versions: Mapping[str, str],
    base_versions: Mapping[str, str],
) -> list[NavTab]:
    """タブの page に比較元からの変化を付け、比較元にだけある文書を比較元の位置に差し込む。"""
    marked = [
        tab.model_copy(update={"items": _mark_items(tab.items, versions, base_versions)})
        for tab in tabs
    ]
    deleted = {
        item.path: item.model_copy(update={"change": "deleted", "excluded": False})
        for base_tab in base_tabs
        for item in _page_items(base_tab.items)
        if item.path is not None and item.path not in versions
    }
    if not deleted:
        return marked
    # 比較元のタブごとに、同じ title のタブへ差し込む。無ければ一番左のタブの末尾に配置する
    for base_tab in base_tabs:
        target_index = next(
            (i for i, tab in enumerate(marked) if tab.title == base_tab.title), None
        )
        base_deleted = {
            path: item
            for path, item in deleted.items()
            if path in {p.path for p in _page_items(base_tab.items)}
        }
        if not base_deleted:
            continue
        if target_index is None:
            if not marked:
                continue
            target_index = 0
            tab = marked[0]
            marked[0] = tab.model_copy(update={"items": [*tab.items, *base_deleted.values()]})
        else:
            tab = marked[target_index]
            inserted = _insert_deleted(tab.items, base_tab.items, base_deleted)
            present = {p.path for p in _page_items(inserted)}
            missing = [item for path, item in base_deleted.items() if path not in present]
            marked[target_index] = tab.model_copy(update={"items": [*inserted, *missing]})
    return marked
