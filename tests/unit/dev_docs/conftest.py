from __future__ import annotations

import json
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, cast
from urllib.parse import unquote

import httpx
import pytest

from dev_docs.features.settings.types import (
    DefaultTimeouts,
    TerminalConfig,
    resolve_timeouts,
)
from dev_docs.integrations.project_index.client import ProjectIndexClient
from dev_docs.integrations.project_index.types import DocumentRow, IndexedDocument, SourceView
from dev_docs.shared.plain_value import PlainDict, PlainMapping, PlainValue, as_mapping, as_sequence

if TYPE_CHECKING:
    from dev_docs.features.prompt_doc.runtime import PromptSet
    from dev_docs.main import Handlers

# テストで使用する制限時間の既定値（秒）
DEFAULT_TIMEOUTS = DefaultTimeouts.model_validate(
    {
        "project_index": {"read_sec": 60, "write_sec": 90, "close_sec": 10},
        "document": {"fetch_sec": 60},
        "update": {"command_sec": 600},
        "screen": {"mdmark_sec": 15},
    }
)

RULE_SCHEMA: PlainDict = {
    "title": "rule",
    "type": "object",
    "properties": {"id": {"type": "string"}, "name": {"type": "string"}},
    "required": ["id", "name"],
}


def doc_json(
    doc_id: str,
    path: str,
    *,
    kind: str = "rules",
    name: str | None = None,
    data: PlainMapping | None = None,
    metadata: PlainMapping | None = None,
    version: str | None = None,
    record_index: int | None = None,
    body_path: str | None = None,
    body: str = "",
    updated: str | None = "2026-11-01T10:00:00+09:00",
) -> PlainDict:
    """偽物の project-index に配置する文書 1 件を作る。

    `record_index` は使用しない（行の文書の添字は、配信元の設定の `records` の行から呼び出し側が決める）。
    `body`・`updated` は文書の取得でだけ返却する。
    共通のキー（`commonKeys`）は、`metadata` のうち値のあるキーにする。
    """
    del record_index
    label = name if name is not None else doc_id.upper()
    meta = metadata if metadata is not None else {"id": doc_id, "name": label}
    return {
        "id": doc_id,
        "path": path,
        "kind": kind,
        "name": meta.get("name", label),
        "description": meta.get("description"),
        "tags": list(as_sequence(meta.get("tags") or [])),
        "visibility": meta.get("visibility"),
        "bodyPath": body_path,
        "version": version if version is not None else f"v-{doc_id}",
        "value": data if data is not None else {"id": doc_id, "name": label},
        "_body": body,
        "_updated": updated,
        "_common": {key: value for key, value in meta.items() if value is not None},
    }


def list_entry(document: PlainMapping, *, values: bool, common_keys: bool = False) -> PlainDict:
    """偽物に配置した文書を、文書の一覧の 1 件（IF-24）にする。"""
    entry = {key: value for key, value in document.items() if not key.startswith("_")}
    if not values:
        entry["value"] = None
    entry["commonKeys"] = (document.get("_common") or {}) if common_keys else None
    return entry


def value_json(
    path: str,
    *,
    item_versions: dict[str, str] | None,
    content: str | None = None,
    source: str = "sample",
    ref: str = "develop",
) -> PlainDict:
    """文書の取得（IF-25）の応答のうち、項目ごとのバージョンとファイルの本文だけを使用する本文を作る。

    `item_versions` が `None` のときは `itemVersions` を持たない応答にする。
    `content` は 1 ファイル 1 文書の YAML の文書のファイルの本文（`records` の行の文書は `None`）。
    """
    body: PlainDict = {
        "source": source,
        "ref": ref,
        "path": path,
        "value": None,
        "schema": None,
        "metadata": None,
        "updatedAt": "2026-11-01T10:00:00+09:00",
        "content": content,
    }
    if item_versions is not None:
        body["itemVersions"] = item_versions
    return body


def problem_json(status: int, error: str, detail: str = "", **keys: PlainValue) -> PlainDict:
    """project-index の失敗の応答の本文（`error` の例外ごとのモデルの problem+json）を作る。"""
    return {
        "type": f"urn:project-index:error:{error}",
        "title": error,
        "status": status,
        "detail": detail,
        **keys,
    }


# project-index の失敗の応答の `Content-Type`
PROBLEM_JSON = "application/problem+json"

# 偽物の project-index が 404 で返却する例外の名前（見つからないものごと）
NOT_FOUND_ERRORS: dict[str, str] = {
    "source": "UnknownSourceError",
    "not_served": "SourceNotServedError",
    "ref": "RefNotFoundError",
    "doc": "DocumentNotFoundError",
    "file": "SourceFileNotFoundError",
}


def config_json(
    source: str = "sample",
    *,
    documents: Sequence[PlainMapping] | None = None,
    nav: PlainMapping | None = None,
    git: bool = True,
    decisions: list[str] | None = None,
    github: PlainMapping | None = None,
) -> PlainDict:
    """偽物の project-index に配置する配信元の設定を作る。

    `documents[].schema` には解いた種類のスキーマを格納する（偽物が `schemas` に分けて返却する）。
    """
    return {
        "_source": source,
        "_git": git,
        "nav": nav,
        "documents": documents
        if documents is not None
        else [{"id": "rules", "paths": ["docs/*.yaml"], "schema": RULE_SCHEMA}],
        "decisions": {"folders": decisions or []},
        "github": github,
        "diff": {"ignore_keys": ["updated"]},
        "directCommit": {"metadataOnlyKinds": []},
    }


def _config_response(config: PlainMapping, *, schemas: bool) -> PlainDict:
    """偽物に配置した配信元の設定を、配信元の設定の取得の応答（IF-23）にする。"""
    documents = [as_mapping(row) for row in as_sequence(config["documents"])]
    rows = [{**row, "schema": f"schemas/{row['id']}.schema.yaml"} for row in documents]
    body = {key: value for key, value in config.items() if not key.startswith("_")}
    body["documents"] = rows
    body["schemas"] = (
        {str(row["id"]): dict(as_mapping(row.get("schema") or {})) for row in documents}
        if schemas
        else None
    )
    return body


@dataclass
class FakeIndex:
    """project-index の読み取り API と端末の設定の API の偽物（`httpx.MockTransport` の受け手）。

    入出力は shuhei1101/project-index の develop の `2588d67` の IF-22〜IF-32 に沿う。

    `docs` は配信元 → リビジョン（`None` は既定）→ 文書の並び、
    `details` は（配信元・パス）→ 文書の取得に追加する値（`markdown`・`content`・`failure`・`document`）、
    `unreadable` は配信元 → YAML として読み込めないファイル（文書の取得の `conversionError`）、
    `responses` は（メソッド・パス）→（ステータス・本文）の上書き、
    `files` は（配信元・パス・リビジョン（`None` は既定））→（中身・`Content-Type`）。
    """

    configs: dict[str, PlainDict] = field(default_factory=dict)
    docs: dict[str, dict[str | None, list[PlainDict]]] = field(default_factory=dict)
    unreadable: dict[str, list[PlainDict]] = field(default_factory=dict)
    details: dict[tuple[str, str], PlainDict] = field(default_factory=dict)
    decisions: dict[str, dict[str, int]] = field(default_factory=dict)
    decision_texts: dict[tuple[str, str], str] = field(default_factory=dict)
    sources: list[PlainDict] = field(default_factory=list)
    search_results: PlainDict = field(default_factory=dict)
    refs_results: PlainDict = field(default_factory=dict)
    settings: PlainDict = field(
        default_factory=lambda: {
            "settingsPath": "/pi/settings.yaml",
            "sources": [],
            "version": "v-settings",
        }
    )
    responses: dict[tuple[str, str], tuple[int, PlainValue]] = field(default_factory=dict)
    files: dict[tuple[str, str, str | None], tuple[bytes, str]] = field(default_factory=dict)
    refused: bool = False
    requests: list[httpx.Request] = field(default_factory=list)

    def _not_found(self, missing: str, value: str) -> httpx.Response:
        error = NOT_FOUND_ERRORS[missing]
        return httpx.Response(
            404,
            json=problem_json(404, error, missing=missing, value=value),
            headers={"Content-Type": PROBLEM_JSON},
        )

    def _default_ref(self, source: str) -> str:
        return "develop" if self.configs[source]["_git"] else ""

    def _detail(self, source: str, file: str, request: httpx.Request) -> httpx.Response:
        """文書の取得（IF-25）に応答する。"""
        ref = request.url.params.get("ref")
        doc_id = request.url.params.get("id")
        found = next(
            (
                item
                for item in self.docs.get(source, {}).get(ref, [])
                if file in (item["path"], item.get("bodyPath"))
                and (doc_id is None or item["id"] == doc_id)
            ),
            None,
        )
        extra = dict(self.details.get((source, file)) or {})
        picked = extra.pop("document", None) or found
        document = None if picked is None else as_mapping(picked)
        broken = next(
            (
                problem
                for problem in self.unreadable.get(source, [])
                if file in (problem["file"], str(problem["file"]).rsplit(".", 1)[0])
            ),
            None,
        )
        if document is None and not extra and broken is None:
            return self._not_found("doc", file)
        failure = extra.get("failure") or broken
        metadata = (
            None
            if document is None
            else {
                **{
                    key: document[key]
                    for key in ("id", "path", "kind", "name", "description", "tags", "visibility")
                },
                "commonKeys": document.get("_common") or {},
            }
        )
        return httpx.Response(
            200,
            json={
                "source": source,
                "ref": ref or self._default_ref(source),
                "path": document["path"] if document is not None else file,
                "value": None if document is None or broken is not None else document["value"],
                "schema": None,
                "metadata": metadata,
                "body": None if document is None else document["_body"] or None,
                "bodyPath": None if document is None else document["bodyPath"],
                "markdown": extra.get("markdown"),
                "content": extra.get("content"),
                "conversionError": failure,
                "updatedAt": (document or {}).get("_updated") or "2026-11-01T10:00:00+09:00",
            },
        )

    def _source(self, parts: list[str], request: httpx.Request) -> httpx.Response:
        """`/sources/{source}/...` に応答する。"""
        source = parts[1]
        if source not in self.configs:
            return self._not_found("source", source)
        ref = request.url.params.get("ref")
        if parts[2] == "config":
            schemas = request.url.params.get("schemas") == "true"
            return httpx.Response(200, json=_config_response(self.configs[source], schemas=schemas))
        if parts[2] == "docs" and len(parts) == 3:
            by_ref = self.docs.get(source, {})
            if ref is not None and ref not in by_ref:
                return self._not_found("ref", ref)
            values = request.url.params.get("values") == "true"
            common_keys = request.url.params.get("common_keys") == "true"
            return httpx.Response(
                200,
                json={
                    "ref": ref or self._default_ref(source),
                    "documents": [
                        list_entry(item, values=values, common_keys=common_keys)
                        for item in by_ref.get(ref, [])
                    ],
                },
            )
        if parts[2] == "docs":
            return self._detail(source, "/".join(parts[3:]), request)
        if parts[2] == "decisions" and len(parts) == 3:
            counts = self.decisions.get(source, {})
            return httpx.Response(
                200,
                json={
                    "decisions": [{"id": key, "folders": value} for key, value in counts.items()]
                },
            )
        if parts[2] == "decisions":
            text = self.decision_texts.get((source, parts[3]))
            if text is None:
                return self._not_found("doc", parts[3])
            return httpx.Response(200, json={"id": parts[3], "folder": "/talks", "body": text})
        if parts[2] == "search":
            return httpx.Response(200, json=self.search_results)
        if parts[2] == "files":
            file = "/".join(parts[3:])
            found = self.files.get((source, file, ref))
            if found is None:
                return self._not_found("file", file)
            content, media_type = found
            return httpx.Response(
                200,
                content=content,
                headers={
                    "Content-Type": media_type,
                    "X-Content-Type-Options": "nosniff",
                    "Content-Security-Policy": "sandbox",
                },
            )
        if self.refs_results:
            return httpx.Response(200, json=self.refs_results)
        git = self.configs[source]["_git"]
        return httpx.Response(
            200,
            json={
                "git": git,
                "defaultRef": self._default_ref(source),
                "branches": [],
                "tags": [],
                "commits": [],
            },
        )

    def _settings(self, request: httpx.Request) -> httpx.Response:
        """端末の設定の API（IF-30〜IF-32）に応答する。"""
        if request.method == "POST":
            return httpx.Response(
                201,
                json={
                    "result": "added",
                    "same": None,
                    "sources": [],
                    "version": self.settings.get("version", "v-settings"),
                },
            )
        if request.method == "PUT":
            rows = json.loads(request.content)["sources"]
            self.settings = {
                **self.settings,
                "sources": [
                    {
                        "id": row.get("id"),
                        "config": row["config"]
                        if isinstance(row["config"], list)
                        else [row["config"]],
                        "enabled": row.get("enabled", True),
                        "scope": {
                            "read": row.get("scope", {}).get("read", []),
                            "write": row.get("scope", {}).get("write"),
                        },
                        "outsideRead": row.get("outside_read", True),
                        "status": "serving" if row.get("enabled", True) else "disabled",
                        "errors": [],
                        "configVersion": None,
                    }
                    for row in rows
                ],
            }
            return httpx.Response(
                200,
                json={
                    "sources": [
                        {"id": item["id"], "status": item["status"]}
                        for item in map(as_mapping, as_sequence(self.settings["sources"]))
                    ],
                    "version": self.settings.get("version", "v-settings"),
                },
            )
        return httpx.Response(200, json=self.settings)

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.refused:
            raise httpx.ConnectError("refused", request=request) from ConnectionRefusedError(
                111, "Connection refused"
            )
        path = unquote(request.url.path)
        override = self.responses.get((request.method, path))
        if override is not None:
            status, body = override
            if isinstance(body, str):
                return httpx.Response(status, text=body)
            # project-index の失敗の本文（`type` を持つ）は problem+json で返却する
            is_problem = isinstance(body, dict) and "type" in body
            headers = {"Content-Type": PROBLEM_JSON} if is_problem else None
            return httpx.Response(status, json=body, headers=headers)
        parts = path.strip("/").split("/")
        if parts == ["sources"]:
            return httpx.Response(200, json={"sources": self.sources})
        if parts == ["settings", "sources"]:
            return self._settings(request)
        return self._source(parts, request)


@pytest.fixture
def fake_index() -> FakeIndex:
    """project-index の偽物を返却する。"""
    return FakeIndex()


@pytest.fixture
def make_client(fake_index: FakeIndex) -> Callable[..., ProjectIndexClient]:
    """偽物の project-index を `httpx.MockTransport` で呼ぶ project-indexの呼び出しを作る関数を返却する。"""

    def _make(*, timeout: float = 60) -> ProjectIndexClient:
        return ProjectIndexClient(
            "http://127.0.0.1:8786",
            timeout=timeout,
            write_timeout=90,
            close_timeout=10,
            transport=httpx.MockTransport(fake_index.handle),
        )

    return _make


@pytest.fixture
def make_terminal_config(tmp_path: Path) -> Callable[..., TerminalConfig]:
    """端末の設定を作る関数を返却する。"""

    def _make(**overrides: object) -> TerminalConfig:
        state_dir = overrides.pop("state_dir", tmp_path / "state")
        if not isinstance(state_dir, Path):
            raise TypeError("state_dir は Path で指定する")
        values: dict[str, object] = {
            "file": tmp_path / "settings.yaml",
            "version": "2",
            "clone": tmp_path / "clone",
            "state_dir": state_dir,
            "log_dir": state_dir / "logs",
            "mdmark_version": "v0.16.0",
            "port": 8781,
            "bind": "127.0.0.1",
            "project_index": "http://127.0.0.1:8786",
            "timeouts": resolve_timeouts({}, defaults=DEFAULT_TIMEOUTS),
        }
        values.update(overrides)
        return TerminalConfig.model_validate(values)

    return _make


@pytest.fixture
def make_handlers(
    tmp_path: Path,
    make_terminal_config: Callable[..., TerminalConfig],
    make_client: Callable[..., ProjectIndexClient],
) -> Callable[..., Handlers]:
    """偽物の project-index を呼ぶ配線済みの関数を作る関数を返却する（指定した部品だけ差し替える）。"""
    import dataclasses

    from dev_docs.features.convert.service import ConvertService
    from dev_docs.features.lifecycle.control import RestartControl
    from dev_docs.features.view.columns import ColumnSettings
    from dev_docs.features.view.document_lists import DOCUMENT_LIST_CACHE_SIZE, DocumentListCache
    from dev_docs.main import Handlers

    def _make(**overrides: object) -> Handlers:
        values: dict[str, object] = {item.name: None for item in dataclasses.fields(Handlers)}
        values.update(
            {
                "terminal": make_terminal_config(),
                "project_index": make_client(),
                "converter": ConvertService(),
                "columns": ColumnSettings(tmp_path / "columns"),
                "document_lists": DocumentListCache(max_entries=DOCUMENT_LIST_CACHE_SIZE),
                "restart": RestartControl(),
            }
        )
        values.update(overrides)
        # 指定しない部品は None のまま組み立てる（型を持たない引数の並びで呼ぶ）
        construct = cast("Callable[..., Handlers]", Handlers)
        return construct(**values)

    return _make


@pytest.fixture
def bundled_prompts() -> PromptSet:
    """同梱したプロンプトの YAML を、サーバーが描画する全ての ID で読み込んだ一式を返却する。"""
    from dev_docs.features.prompt_doc.runtime import DEFAULT_PROMPTS_DIR, load_prompts
    from dev_docs.server.mcp.result import mcp_prompt_ids

    return load_prompts(DEFAULT_PROMPTS_DIR, required=mcp_prompt_ids())


@pytest.fixture
def make_mcp_handlers(
    make_handlers: Callable[..., Handlers], bundled_prompts: PromptSet
) -> Callable[..., Handlers]:
    """同梱したプロンプトの一式を持たせた配線済みの関数を作る関数を返却する。"""

    def _make(**overrides: object) -> Handlers:
        return make_handlers(**{"prompts": bundled_prompts, **overrides})

    return _make


@pytest.fixture
def make_document() -> Callable[..., IndexedDocument]:
    """文書を作る関数を返却する。"""

    def _make(**overrides: object) -> IndexedDocument:
        values: dict[str, object] = {
            "id": "doc-1",
            "kind": "rules",
            "source_id": "sample",
            "path": "rules/doc-1.yaml",
            "record_index": None,
            "data": {"id": "doc-1", "name": "文書 1"},
            "body": "id: doc-1\nname: 文書 1\n",
            "body_path": None,
            "metadata": {"id": "doc-1", "name": "文書 1"},
            "version": "9d0e11",
            "updated": None,
        }
        values.update(overrides)
        construct = cast("Callable[..., IndexedDocument]", IndexedDocument)
        return construct(**values)

    return _make


@pytest.fixture
def make_view() -> Callable[..., SourceView]:
    """配信元の表示の設定を作る関数を返却する。"""

    def _make(**overrides: object) -> SourceView:
        values: dict[str, object] = {
            "id": "sample",
            "git": True,
            "default_ref": "develop",
            "documents": [DocumentRow(id="rules", paths=["docs/*.yaml"], schema=RULE_SCHEMA)],
            "diff_ignore_keys": ["updated"],
        }
        values.update(overrides)
        construct = cast("Callable[..., SourceView]", SourceView)
        return construct(**values)

    return _make


@pytest.fixture
def write_settings(tmp_path: Path) -> Callable[..., Path]:
    """端末の設定をファイルに書き込み、そのパスを返却する関数を返却する（JSON は YAML として読み込める）。"""

    def _write(**top: PlainValue) -> Path:
        values: PlainDict = {
            "version": "2",
            "clone": str(tmp_path / "clone"),
            "state_dir": str(tmp_path / "state"),
        }
        values.update(top)
        path = tmp_path / "settings.yaml"
        path.write_text(json.dumps(values, ensure_ascii=False), encoding="utf-8")
        return path

    return _write


@pytest.fixture
def migrations_root(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """移し替えの手順の配置先を一時のフォルダに差し替え、そのフォルダを返却する。

    絶対パスを手順のフォルダの名前に差し替えると、パッケージのフォルダにつないでも絶対パスが残る。
    """
    root = tmp_path / "migrations"
    root.mkdir()
    monkeypatch.setattr("dev_docs.features.migrate.types.MIGRATIONS_DIR", str(root))
    monkeypatch.setattr("dev_docs.features.migrate.steps.MIGRATIONS_DIR", str(root), raising=False)
    return root


@pytest.fixture
def write_steps(migrations_root: Path) -> Callable[..., None]:
    """移し替えの手順のファイル（`{kind}/{バージョン}/steps.yaml`）を書き込む関数を返却する。"""

    def _write(kind: str, version: str, steps: list[PlainDict]) -> None:
        target = migrations_root / kind / version / "steps.yaml"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps({"steps": steps}, ensure_ascii=False), encoding="utf-8")

    return _write
