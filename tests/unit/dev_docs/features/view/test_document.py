from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import datetime
from typing import TYPE_CHECKING, cast

import httpx
import pytest

from dev_docs.features.settings.types import resolve_timeouts
from dev_docs.features.view.document import (
    collect_foreign_sources,
    get_document,
    not_found_fields,
)
from dev_docs.features.view.types import DocumentResponse, NavItem
from dev_docs.integrations.project_index.client import ProjectIndexClient
from dev_docs.shared.errors import (
    DocumentNotFoundError,
    ProjectIndexUnreachableError,
    RefNotFoundError,
    UnknownSourceError,
)
from dev_docs.shared.plain_value import PlainDict, PlainValue

from ...conftest import (
    DEFAULT_TIMEOUTS,
    RULE_SCHEMA,
    FakeIndex,
    config_json,
    doc_json,
    problem_json,
)

if TYPE_CHECKING:
    from dev_docs.features.settings.types import TerminalConfig
    from dev_docs.main import Handlers


UPDATED = "2026-11-01T10:00:00+09:00"
LIST_VALUE = {"items": [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}]}


def _row(row_id: str, paths: list[str], **extra: PlainValue) -> PlainDict:
    """配信元の表示の設定の文書の行の JSON を作る。"""
    return {"id": row_id, "paths": paths, "schema": RULE_SCHEMA, **extra}


def _serve(fake_index: FakeIndex, docs: list[PlainDict], **config: object) -> None:
    """偽物の project-index に配信元 sample と既定のリビジョンの文書を配置する。"""
    build_config = cast("Callable[..., PlainDict]", config_json)
    fake_index.configs["sample"] = build_config("sample", **config)
    fake_index.docs["sample"] = {None: docs}


def _get(
    handlers: Handlers, path: str | None, *, ref: str | None = None, diff_ref: str | None = None
) -> DocumentResponse:
    """文書の取得を実行する。"""
    return asyncio.run(get_document("sample", path, handlers=handlers, ref=ref, diff_ref=diff_ref))


def _pages(items: list[NavItem]) -> list[NavItem]:
    """入れ子の項目から page だけを平らに集める。"""
    pages: list[NavItem] = []
    for item in items:
        if item.kind == "page":
            pages.append(item)
        pages.extend(_pages(item.items))
    return pages


def test_get_document(fake_index: FakeIndex, make_handlers: Callable[..., Handlers]) -> None:
    """配信元のトップ（正常系）。"""
    # 準備
    nav = {
        "tabs": [
            {"title": "規約", "items": [{"auto": {"document": "rules"}}]},
            {"title": "メモ", "items": [{"auto": {"document": "notes"}}]},
        ]
    }
    documents = [
        doc_json("a", "docs/a.yaml", name="A"),
        doc_json("n-1", "notes/files.yaml", kind="notes", record_index=0, name="N"),
    ]
    _serve(
        fake_index,
        documents,
        nav=nav,
        documents=[
            _row("rules", ["docs/*.yaml"]),
            _row("notes", ["notes/files.yaml"], records="files"),
        ],
    )
    # 実行
    response = _get(make_handlers(), None)
    # 検証
    assert response.path == "docs/a"
    assert response.markdown is not None
    assert "# A" in response.markdown
    assert [tab.title for tab in response.tabs] == ["規約", "メモ"]
    assert [tab.active for tab in response.tabs] == [True, False]


def test_get_document_when_diff(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """差分の結果とサイドバーの変化（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json("sample")
    fake_index.docs["sample"] = {
        "current": [
            doc_json("a", "docs/a.yaml", name="A2", version="v-a2"),
            doc_json("b", "docs/b.yaml", name="B"),
            doc_json("d", "docs/d.yaml", name="D"),
        ],
        "previous": [
            doc_json("a", "docs/a.yaml", name="A", version="v-a1"),
            doc_json("b", "docs/b.yaml", name="B"),
            doc_json("c", "docs/c.yaml", name="C"),
        ],
    }
    # 実行
    response = _get(make_handlers(), "docs/a", ref="current", diff_ref="previous")
    # 検証
    assert response.diff is not None
    assert response.diff.base == "previous"
    assert response.diff.change == "modified"
    assert response.diff.changed_items == ["name"]
    changes = {item.path: item.change for tab in response.tabs for item in _pages(tab.items)}
    assert changes["docs/a"] == "modified"
    assert changes["docs/d"] == "added"
    assert changes["docs/c"] == "deleted"


def test_get_document_when_convert_failed(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """project-index の変換の失敗（正常系）。"""
    # 準備
    _serve(fake_index, [doc_json("a", "docs/a.yaml")])
    fake_index.details[("sample", "docs/a.yaml")] = {
        "failure": {"reason": "timeout", "kind": "rules", "detail": "45 秒", "script": "conv"}
    }
    # 実行
    response = _get(make_handlers(), "docs/a")
    # 検証
    assert response.markdown is None
    assert response.link_ref is None
    assert response.conversion_error is not None
    assert response.conversion_error.reason == "timeout"


def test_get_document_when_yaml_unreadable(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """YAML を読み込めない（正常系）。"""
    # 準備
    _serve(fake_index, [doc_json("b", "docs/b.yaml")])
    fake_index.unreadable["sample"] = [
        {
            "reason": "invalid_yaml",
            "kind": "rules",
            "detail": "閉じていない",
            "file": "docs/a.yaml",
            "line": 1,
            "column": 4,
        }
    ]
    # 実行
    response = _get(make_handlers(), "docs/a")
    # 検証
    error = response.conversion_error
    paths = [request.url.path for request in fake_index.requests]
    assert "/sources/sample/docs/docs/a" in paths
    assert response.markdown is None
    assert response.link_ref is None
    assert error is not None
    assert (error.reason, error.file, error.line, error.column) == (
        "invalid_yaml",
        "docs/a.yaml",
        1,
        4,
    )


def test_get_document_when_missing(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """無い文書（異常系）。"""
    # 準備
    _serve(fake_index, [doc_json("a", "docs/a.yaml")])
    # 実行・検証
    with pytest.raises(DocumentNotFoundError, match="docs/none"):
        _get(make_handlers(), "docs/none")


def test_get_document_when_not_git(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """Git 管理外の更新日時と差分（正常系）。"""
    # 準備
    _serve(fake_index, [doc_json("a", "docs/a.yaml", updated=UPDATED)], git=False)
    # 実行
    response = _get(make_handlers(), "docs/a", diff_ref="main")
    # 検証
    assert response.updated_at == datetime.fromisoformat(UPDATED)
    assert response.diff is None
    assert response.ref is None


def test_get_document_when_aliases(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """エイリアスを返却する（正常系）。"""
    # 準備
    scope = {
        "id": "scope",
        "name": "作業範囲",
        "description": "触ってよい範囲",
        "aliases": ["scope", "担当範囲"],
        "avoid": ["担当領域"],
        "alias_type": "term",
    }
    settings = {
        "id": "settings",
        "name": "設定のリファレンス",
        "description": "設定のキーの一覧",
        "aliases": ["settings"],
        "alias_type": "doc",
    }
    _serve(
        fake_index,
        [
            doc_json("scope", "docs/term/scope.yaml", kind="terms", data=scope, metadata=scope),
            doc_json(
                "settings", "docs/ref/settings.yaml", kind="refs", data=settings, metadata=settings
            ),
        ],
        documents=[
            _row("terms", ["docs/term/*.yaml"], aliasType="term"),
            _row("refs", ["docs/ref/*.yaml"], aliasType="doc"),
        ],
    )
    # 実行
    response = _get(make_handlers(), "docs/term/scope")
    # 検証
    aliases = response.model_dump(mode="json")["aliases"]
    assert [item["id"] for item in aliases] == ["scope", "settings"]
    assert aliases[0]["avoid"] == ["担当領域"]
    assert "avoid" not in aliases[1]


def test_get_document_when_decision(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """検討事項の文書を返却する（正常系）。"""
    # 準備
    _serve(fake_index, [doc_json("a", "docs/a.yaml")], decisions=["tmp/a", "tmp/b"])
    fake_index.decision_texts[("sample", "D-1")] = "# D-1 の本文\n"
    # 実行
    response = _get(make_handlers(), "_decisions/D-1")
    # 検証
    assert response.markdown == "# D-1 の本文\n"
    assert response.path == "_decisions/D-1"
    assert response.diff is None
    assert response.body_path is None
    assert response.link_ref is None
    assert [tab.active for tab in response.tabs] == [False]


def test_get_document_when_decision_name(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """検討事項の文書の名前（正常系）。"""
    # 準備
    _serve(fake_index, [doc_json("a", "docs/a.yaml")], decisions=["tmp/a", "tmp/b"])
    fake_index.decision_texts[("sample", "D-1")] = "# D-1 の本文\n"
    # 実行
    response = _get(make_handlers(), "_decisions/D-1")
    # 検証
    assert response.name == "D-1"
    assert response.kind_title is None


def test_get_document_when_not_in_nav(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """nav に並べていない文書（正常系）。"""
    # 準備
    nav = {"tabs": [{"title": "規約", "items": [{"auto": {"document": "rules"}}]}]}
    documents = [
        doc_json("a", "docs/a.yaml", name="A"),
        doc_json("m1", "memo/m1.yaml", kind="memo", name="メモ 1"),
        doc_json("l1", "log/l1.yaml", kind="log", name="", metadata={"id": "l1", "name": ""}),
    ]
    _serve(
        fake_index,
        documents,
        nav=nav,
        documents=[
            _row("rules", ["docs/*.yaml"]),
            _row("memo", ["memo/*.yaml"], title="メモ"),
            _row("log", ["log/*.yaml"]),
        ],
    )
    handlers = make_handlers()
    # 実行
    memo = _get(handlers, "memo/m1")
    log = _get(handlers, "log/l1")
    # 検証
    assert (memo.name, memo.kind_title) == ("メモ 1", "メモ")
    assert (log.name, log.kind_title) == ("l1", "log")
    assert [tab.active for tab in memo.tabs] == [False]
    assert [tab.active for tab in log.tabs] == [False]


def test_get_document_when_decision_ambiguous(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """project-index が検討事項の文書を返却しない（異常系）。"""
    # 準備
    _serve(fake_index, [doc_json("a", "docs/a.yaml")], decisions=["tmp/a", "tmp/b"])
    # 実行・検証
    with pytest.raises(DocumentNotFoundError):
        _get(make_handlers(), "_decisions/D-2")


def test_get_document_when_body_path(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """管理用の YAML の行の文書の本文のファイルのパス（正常系）。"""
    # 準備
    _serve(
        fake_index,
        [
            doc_json("a", "docs/a.yaml", name="A"),
            doc_json(
                "notes/b.md",
                "notes/files.yaml",
                kind="notes",
                record_index=0,
                body_path="notes/b.md",
                body="# B\n",
                data={"path": "b.md"},
            ),
        ],
        documents=[
            _row("rules", ["docs/*.yaml"]),
            _row("notes", ["notes/files.yaml"], records="files"),
        ],
    )
    handlers = make_handlers()
    # 実行
    by_page = _get(handlers, "notes/files/notes/b.md")
    by_body_path = _get(handlers, "notes/b.md")
    plain = _get(handlers, "docs/a")
    # 検証
    assert (by_page.body_path, by_page.path) == ("notes/b.md", "notes/files/notes/b.md")
    assert (by_body_path.body_path, by_body_path.path) == ("notes/b.md", "notes/files/notes/b.md")
    assert plain.body_path is None


def test_get_document_when_embed(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """埋め込みの値を project-index から取る（正常系）。"""
    # 準備
    _serve(
        fake_index,
        [
            doc_json(
                "m",
                "docs/m.yaml",
                body_path="docs/m.md",
                body="# M\n\n<!-- embed: data/list.yaml#items -->\n",
            )
        ],
    )
    fake_index.details[("sample", "data/list.yaml")] = {
        "document": doc_json("list", "data/list.yaml", data=LIST_VALUE)
    }
    # 実行
    response = _get(make_handlers(), "docs/m.md")
    # 検証
    assert response.markdown is not None
    assert "| a | A |" in response.markdown
    assert "| b | B |" in response.markdown
    assert "embed:data/list.yaml#items" in response.table_keys


def test_get_document_when_unreachable(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """project-index につながらない（異常系）。"""
    # 準備
    fake_index.refused = True
    # 実行・検証
    with pytest.raises(ProjectIndexUnreachableError):
        _get(make_handlers(), "docs/a")


def test_not_found_fields() -> None:
    """例外ごとの値（正常系）。"""
    # 準備
    ref_error = RefNotFoundError(
        message="ref を解決できません: no-such-branch", argument="ref", value="no-such-branch"
    )
    doc_error = DocumentNotFoundError(
        message="文書がありません: no-such-doc", missing=["no-such-doc"]
    )
    # 実行
    ref_fields = not_found_fields(ref_error, None)
    doc_fields = not_found_fields(doc_error, "no-such-doc")
    # 検証
    assert ref_fields == {"missing": "ref", "value": "no-such-branch"}
    assert doc_fields == {"missing": "doc", "value": "no-such-doc"}


def _rules_source(fake_index: FakeIndex) -> None:
    """規約の種類の文書 1 件を持つ配信元 sample を配置する。"""
    _serve(
        fake_index,
        [doc_json("a", "docs/a.yaml", name="A")],
        documents=[_row("rules", ["docs/*.yaml"])],
    )


def test_get_document_when_requests_concurrent(
    fake_index: FakeIndex,
    make_handlers: Callable[..., Handlers],
    make_terminal_config: Callable[..., TerminalConfig],
) -> None:
    """配信元の設定とリビジョンの一覧を同時に問い合わせ、文書の一覧を配信元の設定の応答より前に問い合わせる（正常系）。"""
    # 準備
    _rules_source(fake_index)
    # 直列に問い合わせると終わらないため、テストの待ちを短くする
    terminal = make_terminal_config(
        timeouts=resolve_timeouts({"document": {"fetch_sec": 10}}, defaults=DEFAULT_TIMEOUTS)
    )
    waiting = {"refs", "docs"}
    arrived: set[str] = set()
    gate = asyncio.Event()

    async def handle(request: httpx.Request) -> httpx.Response:
        tail = request.url.path.rstrip("/").rsplit("/", 1)[-1]
        if tail in waiting:
            arrived.add(tail)
            if arrived == waiting:
                gate.set()
        if tail == "config":
            await gate.wait()
        return fake_index.handle(request)

    client = ProjectIndexClient(
        "http://127.0.0.1:8786",
        timeout=60,
        write_timeout=90,
        close_timeout=10,
        transport=httpx.MockTransport(handle),
    )
    # 実行
    response = _get(make_handlers(project_index=client, terminal=terminal), None)
    # 検証
    assert response.path == "docs/a"
    assert arrived == {"refs", "docs"}


def test_get_document_when_total_timeout(
    fake_index: FakeIndex,
    make_handlers: Callable[..., Handlers],
    make_terminal_config: Callable[..., TerminalConfig],
) -> None:
    """文書の取得の制限時間（異常系）。"""
    # 準備
    _rules_source(fake_index)
    terminal = make_terminal_config(
        timeouts=resolve_timeouts({"document": {"fetch_sec": 0.2}}, defaults=DEFAULT_TIMEOUTS)
    )

    async def handle(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/docs/docs/a.yaml"):
            await asyncio.sleep(0.15)
        await asyncio.sleep(0.15)
        return fake_index.handle(request)

    client = ProjectIndexClient(
        "http://127.0.0.1:8786",
        timeout=60,
        write_timeout=90,
        close_timeout=10,
        transport=httpx.MockTransport(handle),
    )
    # 実行
    with pytest.raises(ProjectIndexUnreachableError) as caught:
        _get(make_handlers(project_index=client, terminal=terminal), None)
    # 検証
    assert caught.value.kind == "timeout"
    assert "0.2 秒" in caught.value.reason
    assert "timeouts.document.fetch_sec" in caught.value.reason


def _refs(default_ref: str, branches: dict[str, str]) -> PlainDict:
    """リビジョンの一覧の応答（IF-29）を作る。"""
    return {
        "git": True,
        "defaultRef": default_ref,
        "branches": [{"name": name, "commit": commit} for name, commit in branches.items()],
        "tags": [],
        "commits": [],
    }


def _list_refs(fake_index: FakeIndex) -> list[str | None]:
    """偽物に届いた文書の一覧の要求の `ref` を、届いた順に並べる。"""
    return [
        request.url.params.get("ref")
        for request in fake_index.requests
        if request.url.path == "/sources/sample/docs"
    ]


def test_get_document_when_list_reused(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """同じ commit の文書の一覧を保持から使用する（正常系）。"""
    # 準備
    documents = [doc_json("a", "docs/a.yaml", name="A"), doc_json("b", "docs/b.yaml", name="B")]
    fake_index.configs["sample"] = config_json("sample")
    fake_index.docs["sample"] = {None: documents, "8b1d4e0": documents}
    fake_index.refs_results = _refs("main", {"main": "8b1d4e0"})
    handlers = make_handlers()
    # 実行
    first = _get(handlers, "docs/a")
    second = _get(handlers, "docs/b")
    # 検証
    assert _list_refs(fake_index) == ["8b1d4e0"]
    assert first.ref == "main"
    assert second.ref == "main"
    assert second.path == "docs/b"


def test_get_document_when_diff_list_reused(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """差分の比較元の文書の一覧も保持から使用する（正常系）。"""
    # 準備
    current = [
        doc_json("a", "docs/a.yaml", name="A2", version="v-a2"),
        doc_json("b", "docs/b.yaml", name="B"),
    ]
    previous = [
        doc_json("a", "docs/a.yaml", name="A", version="v-a1"),
        doc_json("b", "docs/b.yaml", name="B"),
        doc_json("c", "docs/c.yaml", name="C"),
    ]
    fake_index.configs["sample"] = config_json("sample")
    fake_index.docs["sample"] = {None: current, "aaaaaaa": current, "bbbbbbb": previous}
    fake_index.refs_results = _refs("main", {"main": "aaaaaaa"})
    handlers = make_handlers()
    # 実行
    _get(handlers, "docs/a", diff_ref="bbbbbbb")
    response = _get(handlers, "docs/b", diff_ref="bbbbbbb")
    _get(handlers, "docs/a", ref="bbbbbbb")
    # 検証
    changes = {item.path: item.change for tab in response.tabs for item in _pages(tab.items)}
    assert sorted(str(ref) for ref in _list_refs(fake_index)) == ["aaaaaaa", "bbbbbbb"]
    assert changes == {"docs/a": "modified", "docs/b": None, "docs/c": "deleted"}


def test_get_document_when_config_changed(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """配信元の設定が変わったら文書の一覧を取得し直す（正常系）。"""
    # 準備
    documents = [doc_json("a", "docs/a.yaml", name="A")]
    fake_index.configs["sample"] = config_json("sample")
    fake_index.docs["sample"] = {None: documents, "8b1d4e0": documents}
    fake_index.refs_results = _refs("main", {"main": "8b1d4e0"})
    handlers = make_handlers()
    _get(handlers, "docs/a")
    fake_index.configs["sample"]["nav"] = {
        "tabs": [{"title": "新しいタブ", "items": [{"auto": {"document": "rules"}}]}]
    }
    # 実行
    response = _get(handlers, "docs/a")
    # 検証
    assert _list_refs(fake_index) == ["8b1d4e0", "8b1d4e0"]
    assert [tab.title for tab in response.tabs] == ["新しいタブ"]


def test_get_document_when_list_not_cacheable(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """commit に解決できないと文書の一覧を保持しない（正常系）。"""
    # 準備
    _serve(fake_index, [doc_json("a", "docs/a.yaml")], git=False)
    handlers = make_handlers()
    # 実行
    _get(handlers, "docs/a")
    _get(handlers, "docs/a")
    # 検証
    assert _list_refs(fake_index) == [None, None]


def test_get_document_when_source_unknown(make_handlers: Callable[..., Handlers]) -> None:
    """タスクのグループの例外をそのまま送出する（異常系）。"""
    # 準備
    handlers = make_handlers()
    # 実行・検証
    with pytest.raises(UnknownSourceError):
        asyncio.run(get_document("unknown", None, handlers=handlers, ref=None, diff_ref=None))


HEAD_COMMIT = "1111111111111111111111111111111111111111"
OLD_COMMIT = "2222222222222222222222222222222222222222"


def _serve_editable(fake_index: FakeIndex) -> None:
    """既定のブランチの先頭と更新前の commit に `docs/a` を配置し、種類 rules を書き込みの API から直コミットできる配信元にする。"""
    fake_index.configs["sample"] = config_json("sample")
    document = doc_json("a", "docs/a.yaml", name="A", version="v-a")
    fake_index.docs["sample"] = {None: [document], HEAD_COMMIT: [document], OLD_COMMIT: [document]}
    fake_index.refs_results = {
        "git": True,
        "defaultRef": "develop",
        "branches": [{"name": "develop", "commit": HEAD_COMMIT}],
        "tags": [],
        "commits": [],
    }
    fake_index.settings = {
        "settingsPath": "/pi/settings.yaml",
        "version": "v1",
        "sources": [
            {
                "id": "sample",
                "config": ["/repo/project-index.yaml"],
                "enabled": True,
                "scope": {"read": [], "write": None},
                "outsideRead": True,
                "status": "serving",
                "errors": [],
                "configVersion": None,
                "directCommit": {
                    "scope": [],
                    "kinds": {},
                    "writeApiKinds": ["rules"],
                    "writeApiConfig": False,
                },
            }
        ],
    }


def test_get_document_when_edit(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """本文の編集の情報（正常系）。"""
    # 準備
    _serve_editable(fake_index)
    # 実行
    response = _get(make_handlers(), "docs/a")
    # 検証
    assert response.edit is not None
    assert response.edit.base_commit == HEAD_COMMIT
    assert response.edit.version == "v-a"
    detail = next(item for item in fake_index.requests if item.url.path.endswith("docs/a.yaml"))
    assert detail.url.params.get("ref") == HEAD_COMMIT


def test_get_document_when_edit_other_ref(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """既定のブランチでないリビジョン（正常系）。"""
    # 準備
    _serve_editable(fake_index)
    # 実行
    response = _get(make_handlers(), "docs/a", ref=OLD_COMMIT)
    # 検証
    assert response.edit is None
    assert not any(item.url.path == "/settings/sources" for item in fake_index.requests)


# 設定の設計書の行のスキーマ（`default` を定義しない）
CONFIG_SCHEMA: PlainDict = {
    "title": "config",
    "x-kind": "config",
    "type": "object",
    "properties": {
        "id": {"type": "string"},
        "name": {"type": "string"},
        "settings": {
            "type": "array",
            "title": "キー一覧",
            "x-heading": "キー一覧",
            "x-shape": "table",
            "items": {
                "type": "object",
                "properties": {
                    "key": {"type": "string", "title": "キー"},
                    "file": {"type": "string", "title": "ファイル"},
                    "description": {"type": "string", "title": "説明"},
                },
            },
        },
    },
}
CONFIG_VALUE: PlainDict = {
    "id": "a",
    "name": "A",
    "settings": [{"key": "port", "file": "config/a.yaml", "description": "待ち受け"}],
}


def _serve_config(fake_index: FakeIndex) -> None:
    """既定のブランチの先頭に、本文を編集できる設定の設計書を配置する。"""
    _serve_editable(fake_index)
    fake_index.configs["sample"] = config_json(
        "sample", documents=[{"id": "rules", "paths": ["docs/*.yaml"], "schema": CONFIG_SCHEMA}]
    )
    document = doc_json("a", "docs/a.yaml", name="A", data=CONFIG_VALUE, version="v-a")
    fake_index.docs["sample"] = {None: [document], HEAD_COMMIT: [document]}
    fake_index.details["sample", "docs/a.yaml"] = {"content": "id: a\nname: A\n"}


def test_get_document_when_config_defaults(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """設定の設計書の既定値（正常系）。"""
    # 準備
    _serve_config(fake_index)
    fake_index.files["sample", "config/a.yaml", HEAD_COMMIT] = (b"port: 48080\n", "text/plain")
    # 実行
    response = _get(make_handlers(), "docs/a")
    # 検証
    assert response.markdown is not None
    assert "| キー | ファイル | 既定値 | 説明 |" in response.markdown
    assert "| port | config/a.yaml | 48080 | 待ち受け |" in response.markdown
    assert response.edit is not None
    assert response.edit.source == "id: a\nname: A\n"
    block = next(item for item in response.edit.blocks if item.path == "settings")
    assert block.value == [{"key": "port", "file": "config/a.yaml", "description": "待ち受け"}]
    assert block.columns == ["key", "file", "description"]
    file = next(item for item in fake_index.requests if item.url.path.endswith("config/a.yaml"))
    assert file.url.params.get("ref") == HEAD_COMMIT


def test_get_document_when_config_defaults_unreachable(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """設定ファイルの取得で project-index につながらない（異常系）。"""
    # 準備
    _serve_config(fake_index)

    def handle(request: httpx.Request) -> httpx.Response:
        if "/files/" in request.url.path:
            raise httpx.ConnectError("refused", request=request)
        return fake_index.handle(request)

    client = ProjectIndexClient(
        "http://127.0.0.1:8786",
        timeout=60,
        write_timeout=90,
        close_timeout=10,
        transport=httpx.MockTransport(handle),
    )
    # 実行・検証
    with pytest.raises(ProjectIndexUnreachableError, match="refused"):
        _get(make_handlers(project_index=client), "docs/a")


# 本文の `body` を持つ文書の行のスキーマ
BODY_SCHEMA: PlainDict = {
    "title": "rule",
    "type": "object",
    "properties": {
        "id": {"type": "string"},
        "name": {"type": "string"},
        "body": {"type": "string", "title": "本文"},
    },
    "required": ["id", "name"],
}
COMMIT = "0123456789abcdef0123456789abcdef01234567"


def _serve_other(fake_index: FakeIndex, source: str, documents: list[PlainDict]) -> None:
    """偽物の project-index に、リンク先にする配信元と既定のリビジョンの文書を配置する。"""
    fake_index.configs[source] = config_json(source)
    fake_index.docs[source] = {None: documents}


def test_collect_foreign_sources(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """配信元をまたぐ `id:` の配信元（正常系）。"""
    # 準備
    fake_index.sources = [
        {"id": "sample", "status": "serving"},
        {"id": "plain", "status": "serving"},
        {"id": "other", "status": "serving"},
    ]
    _serve(fake_index, [doc_json("a", "docs/a.yaml")])
    _serve_other(fake_index, "plain", [doc_json("p1", "docs/p1.yaml")])
    _serve_other(fake_index, "other", [doc_json("o1", "docs/o1.yaml")])
    value: PlainDict = {
        "body": '[P](id:plain/p1) と click A "id:other/o1" と [N](id:no-such/n1) と [S](id:a)'
    }
    # 実行
    result = asyncio.run(collect_foreign_sources(make_handlers(), "sample", value))
    # 検証
    assert sorted(result) == ["other", "plain"]
    assert [document.id for document in result["plain"].documents] == ["p1"]
    assert [
        request.url.params.get("ref")
        for request in fake_index.requests
        if request.url.path == "/sources/plain/docs"
    ] == [None]


def test_collect_foreign_sources_when_none(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """配信元をまたぐ `id:` が無い（正常系）。"""
    # 準備
    value: PlainDict = {"body": "[S](id:a)"}
    # 実行
    result = asyncio.run(collect_foreign_sources(make_handlers(), "sample", value))
    # 検証
    assert result == {}
    assert fake_index.requests == []


def test_collect_foreign_sources_when_failed(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """リンク先の配信元の取得に失敗する（異常系）。"""
    # 準備
    fake_index.sources = [
        {"id": "sample", "status": "serving"},
        {"id": "plain", "status": "serving"},
        {"id": "other", "status": "serving"},
    ]
    _serve_other(fake_index, "plain", [doc_json("p1", "docs/p1.yaml")])
    _serve_other(fake_index, "other", [doc_json("o1", "docs/o1.yaml")])
    fake_index.responses[("GET", "/sources/other/docs")] = (
        404,
        problem_json(404, "RefNotFoundError", missing="ref", value="develop"),
    )
    value: PlainDict = {"body": "[P](id:plain/p1) と [O](id:other/o1)"}
    # 実行
    result = asyncio.run(collect_foreign_sources(make_handlers(), "sample", value))
    # 検証
    assert sorted(result) == ["plain"]


def test_get_document_when_foreign_link_and_image(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """配信元をまたぐリンクと本文の画像（正常系）。"""
    # 準備
    fake_index.sources = [
        {"id": "sample", "status": "serving"},
        {"id": "plain", "status": "serving"},
    ]
    document = doc_json(
        "a",
        "docs/a.yaml",
        data={"id": "a", "name": "A", "body": "[P](id:plain/p1) と ![x](./x.png)"},
    )
    fake_index.configs["sample"] = config_json(
        "sample", documents=[{"id": "rules", "paths": ["docs/*.yaml"], "schema": BODY_SCHEMA}]
    )
    fake_index.docs["sample"] = {None: [document], COMMIT: [document], "main": [document]}
    fake_index.configs["plain"] = config_json("plain")
    plain_document = doc_json("p1", "docs/p1.yaml")
    fake_index.docs["plain"] = {None: [plain_document], COMMIT: [plain_document]}
    fake_index.refs_results = _refs("main", {"main": COMMIT})
    # 実行
    response = _get(make_handlers(), "docs/a", ref="main")
    # 検証
    assert response.markdown is not None
    assert "[P](/plain/docs/p1.yaml)" in response.markdown
    assert f"![x](/_api/sources/sample/files/docs/x.png?ref={COMMIT})" in response.markdown


def test_get_document_when_image_not_git(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """Git 管理外の配信元の本文の画像（正常系）。"""
    # 準備
    document = doc_json("a", "docs/a.yaml", data={"id": "a", "name": "A", "body": "![x](./x.png)"})
    fake_index.configs["sample"] = config_json(
        "sample",
        documents=[{"id": "rules", "paths": ["docs/*.yaml"], "schema": BODY_SCHEMA}],
        git=False,
    )
    fake_index.docs["sample"] = {None: [document]}
    # 実行
    response = _get(make_handlers(), "docs/a")
    # 検証
    assert response.markdown is not None
    assert "![x](/_api/sources/sample/files/docs/x.png)" in response.markdown
    assert response.link_ref is None


@pytest.mark.parametrize(
    ("ref", "link_ref"),
    [
        pytest.param("main", COMMIT, id="resolved"),
        pytest.param("main~1", "main~1", id="unresolved"),
    ],
)
def test_get_document_when_link_ref(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers], ref: str, link_ref: str
) -> None:
    """本文の URL に入れたリビジョン（正常系）。"""
    # 準備
    document = doc_json("a", "docs/a.yaml", data={"id": "a", "name": "A", "body": "![x](./x.png)"})
    fake_index.configs["sample"] = config_json(
        "sample", documents=[{"id": "rules", "paths": ["docs/*.yaml"], "schema": BODY_SCHEMA}]
    )
    fake_index.docs["sample"] = {
        None: [document],
        COMMIT: [document],
        "main": [document],
        "main~1": [document],
    }
    fake_index.refs_results = _refs("main", {"main": COMMIT})
    # 実行
    response = _get(make_handlers(), "docs/a", ref=ref)
    # 検証
    assert response.link_ref == link_ref
    assert response.markdown is not None
    assert f"![x](/_api/sources/sample/files/docs/x.png?ref={link_ref})" in response.markdown


def test_get_document_when_converter_foreign_link(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """変換スクリプトが組み立てた別の配信元へのリンク（正常系）。"""
    # 準備
    fake_index.sources = [
        {"id": "sample", "status": "serving"},
        {"id": "plain", "status": "serving"},
    ]
    _serve(
        fake_index,
        [doc_json("a", "docs/a.yaml", data={"id": "a", "name": "A", "related": ["plain/p1"]})],
        documents=[
            {
                "id": "rules",
                "paths": ["docs/*.yaml"],
                "schema": BODY_SCHEMA,
                "converter": "c",
            }
        ],
    )
    _serve_other(fake_index, "plain", [doc_json("p1", "docs/p1.yaml")])
    fake_index.details["sample", "docs/a.yaml"] = {"markdown": "[plain/p1](id:plain/p1)\n"}
    # 実行
    response = _get(make_handlers(), "docs/a")
    # 検証
    assert response.markdown == "[plain/p1](/plain/docs/p1.yaml)\n"


def test_get_document_when_item_anchors(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """変換スクリプトを使用する文書の項目の見出し（正常系）。"""
    # 準備
    schema: PlainDict = {
        "title": "rule",
        "type": "object",
        "properties": {"items": {"type": "array", "x-shape": "sections", "x-key": "name"}},
    }
    data: PlainDict = {"id": "a", "name": "A", "items": [{"id": "step-01", "name": "手順"}]}
    _serve(
        fake_index,
        [doc_json("a", "docs/a.yaml", data=data)],
        documents=[{"id": "rules", "paths": ["docs/*.yaml"], "schema": schema, "converter": "c"}],
    )
    fake_index.details["sample", "docs/a.yaml"] = {"markdown": "## 手順\n"}
    # 実行
    response = _get(make_handlers(), "docs/a")
    # 検証
    assert response.item_anchors == {"step-01": "手順"}


def test_collect_foreign_sources_when_known(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """取得済みの配信元を除く（正常系）。"""
    # 準備
    fake_index.sources = [
        {"id": "sample", "status": "serving"},
        {"id": "plain", "status": "serving"},
        {"id": "other", "status": "serving"},
    ]
    _serve_other(fake_index, "plain", [doc_json("p1", "docs/p1.yaml")])
    _serve_other(fake_index, "other", [doc_json("o1", "docs/o1.yaml")])
    handlers = make_handlers()
    # 実行
    known_only = asyncio.run(
        collect_foreign_sources(handlers, "sample", "[P](id:plain/p1)", known={"plain"})
    )
    requests_for_known = list(fake_index.requests)
    mixed = asyncio.run(
        collect_foreign_sources(
            handlers, "sample", "[P](id:plain/p1) と [O](id:other/o1)", known={"plain"}
        )
    )
    # 検証
    assert known_only == {}
    assert requests_for_known == []
    assert list(mixed) == ["other"]


def test_get_document_when_embedded_link(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """埋め込みの値の別の配信元へのリンクと画像（正常系）。"""
    # 準備
    fake_index.sources = [
        {"id": "sample", "status": "serving"},
        {"id": "plain", "status": "serving"},
    ]
    document = doc_json(
        "m",
        "docs/m.yaml",
        body_path="guide/a.md",
        body="# M\n\n<!-- embed: data/rows.yaml#rows -->\n",
    )
    fake_index.configs["sample"] = config_json("sample")
    fake_index.docs["sample"] = {None: [document], COMMIT: [document], "main": [document]}
    fake_index.details["sample", "data/rows.yaml"] = {
        "document": doc_json(
            "rows",
            "data/rows.yaml",
            data={"rows": [{"link": "[P](id:plain/p1)", "image": "![x](./x.png)"}]},
        )
    }
    plain_document = doc_json("p1", "docs/p1.yaml")
    fake_index.configs["plain"] = config_json("plain")
    fake_index.docs["plain"] = {None: [plain_document], COMMIT: [plain_document]}
    fake_index.refs_results = _refs("main", {"main": COMMIT})
    # 実行
    response = _get(make_handlers(), "guide/a.md", ref="main")
    # 検証
    assert response.markdown is not None
    assert (
        "| [P](/plain/docs/p1.yaml)"
        f" | ![x](/_api/sources/sample/files/data/x.png?ref={COMMIT}) |" in response.markdown
    )


def test_get_document_when_embedded_link_editable(
    fake_index: FakeIndex, make_handlers: Callable[..., Handlers]
) -> None:
    """埋め込みの値を含む項目の範囲（正常系）。"""
    # 準備
    _serve_editable(fake_index)
    schema: PlainDict = {
        "title": "rule",
        "type": "object",
        "properties": {
            "name": {"type": "string"},
            "body": {"type": "string", "title": "本文", "contentMediaType": "text/markdown"},
        },
    }
    document = doc_json(
        "a",
        "docs/a.yaml",
        data={"id": "a", "name": "A", "body": "<!-- embed: data/rows.yaml#rows -->"},
    )
    fake_index.configs["sample"] = config_json(
        "sample", documents=[{"id": "rules", "paths": ["docs/*.yaml"], "schema": schema}]
    )
    fake_index.docs["sample"] = {None: [document], HEAD_COMMIT: [document]}
    fake_index.details["sample", "data/rows.yaml"] = {
        "document": doc_json("rows", "data/rows.yaml", data={"rows": [{"link": "[A](id:a)"}]})
    }
    # 実行
    response = _get(make_handlers(), "docs/a")
    # 検証
    assert response.markdown is not None
    assert response.edit is not None
    block = next(block for block in response.edit.blocks if block.path == "body")
    assert "| [A](a.yaml) |" in block.markdown
    assert block.markdown in response.markdown
