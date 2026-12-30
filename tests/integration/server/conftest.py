from __future__ import annotations

import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterator, Sequence
from contextlib import ExitStack
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import TextIO, cast, override
from urllib.parse import parse_qs, unquote, urlsplit

import pytest
from fastapi.testclient import TestClient

from dev_docs.features.settings.query import load_terminal_config, load_terminal_defaults
from dev_docs.features.settings.types import resolve_timeouts
from dev_docs.main import Handlers, build_handlers
from dev_docs.server.app import build_app
from dev_docs.shared.plain_value import PlainDict, PlainMapping, PlainValue, as_mapping, as_sequence
from dev_docs.shared.yaml_io import dump_yaml

LOCAL_BASE_URL = "http://127.0.0.1:8781"
MCP_HEADERS = {
    "Accept": "application/json, text/event-stream",
    "Content-Type": "application/json",
}
SAME_ORIGIN = {"Sec-Fetch-Site": "same-origin"}
# 起動の待ち受けを待つ上限。2026-11-12 の実測で、負荷の低いときは 1 回 18 秒、
# ロードアベレージ 20 では 30 秒を超えたため、30 秒 + 50% の余裕を持たせて 60 秒にする
SERVE_WAIT_SEC = 60
# 保留した応答を待つ上限
HOLD_WAIT_SEC = 60
# 起動したサーバーの応答を待つ上限
HTTP_WAIT_SEC = 60
# 相手が閉じた接続を、偽物のサーバーが閉じ終えるまで待つ上限
CLOSE_WAIT_SEC = 5
# HTTP の要求を送信したスレッドの終了を待つ上限（内側の HTTP_WAIT_SEC + 50%）
THREAD_WAIT_SEC = 90
# 一時リポジトリへの git の操作など、短いコマンドの終了を待つ上限
COMMAND_WAIT_SEC = 60
# 依存の取得やリポジトリの複製など、ネットワークを使用するコマンドの終了を待つ上限
DOWNLOAD_WAIT_SEC = 600
SETTINGS_PATH = "/home/u/.config/project-index/settings.yaml"

# 名前・概要・タグ・項目の表を持つ種類のスキーマ（project-index が解いて返却する値）
SAMPLE_SCHEMA: PlainDict = {
    "type": "object",
    "title": "サンプル",
    "properties": {
        "id": {"type": "string", "title": "ID"},
        "name": {"type": "string", "title": "名前"},
        "description": {"type": "string", "title": "概要"},
        "tags": {"type": "array", "title": "タグ", "items": {"type": "string"}},
        "items": {
            "type": "array",
            "title": "項目",
            "x-heading": "項目",
            "items": {
                "type": "object",
                "properties": {
                    "key": {"type": "string", "title": "キー"},
                    "label": {"type": "string", "title": "名称"},
                    "notes": {"type": "string", "title": "備考"},
                },
            },
        },
    },
    "required": ["id", "name"],
}


def row(
    row_id: str, paths: list[str], schema: PlainMapping | None = None, **extra: PlainValue
) -> PlainDict:
    """配信元の設定の文書の行の JSON を作る。"""
    return {"id": row_id, "paths": paths, "schema": schema or SAMPLE_SCHEMA, **extra}


def doc(
    doc_id: str,
    path: str,
    *,
    kind: str = "sample",
    data: PlainMapping | None = None,
    metadata: PlainMapping | None = None,
    version: str | None = None,
    record_index: int | None = None,
    body_path: str | None = None,
    body: str = "",
    updated: str = "2026-11-01T10:00:00+09:00",
) -> PlainDict:
    """偽物・本物の project-index に配置する文書 1 件を作る（`data` を省くと `id` と `name` だけ）。

    `record_index` は使用しない（行の文書の添字は、配信元の設定の `records` の行から呼び出し側が決める）。
    `body`・`updated` は文書の取得でだけ返却する。本物の project-index へ配置するときは、`data` をファイルに書き込み、
    `updated` を commit の日時にする。偽物が返却する共通のキー（`commonKeys`）は、`metadata` のうち値のあるキーにする。
    """
    del record_index
    values = data if data is not None else {"id": doc_id, "name": doc_id}
    meta = metadata if metadata is not None else values
    return {
        "id": doc_id,
        "path": path,
        "kind": kind,
        "name": str(meta.get("name") or doc_id),
        "description": meta.get("description"),
        "tags": list(as_sequence(meta.get("tags") or [])),
        "visibility": meta.get("visibility"),
        "bodyPath": body_path,
        "version": version if version is not None else f"v-{doc_id}",
        "value": values,
        "_body": body,
        "_updated": updated,
        "_common": {key: value for key, value in meta.items() if value is not None},
    }


def list_entry(document: PlainDict, *, values: bool, common_keys: bool = False) -> PlainDict:
    """偽物に配置した文書を、文書の一覧の 1 件（IF-24）にする。"""
    entry = {key: value for key, value in document.items() if not key.startswith("_")}
    if not values:
        entry["value"] = None
    entry["commonKeys"] = (document.get("_common") or {}) if common_keys else None
    return entry


def _problem_json(status: int, keys: PlainDict) -> PlainDict:
    """偽物の失敗の本文を、project-index と同じ problem+json（type・title・status・detail を持つ）にする。

    `keys` の `error` は例外の名前で、`type` を `urn:project-index:error:{例外の名前}` にする（無ければ `HttpError`）。
    """
    rest = dict(keys)
    error = str(rest.pop("error", None) or "HttpError")
    return {
        "type": f"urn:project-index:error:{error}",
        "title": error,
        "status": status,
        "detail": "",
        **rest,
    }


@dataclass
class IndexSource:
    """モックが配信する配信元 1 つ。`docs` はリビジョン（`None` は既定）→ 文書の並び。

    `files` はリビジョン（`None` は既定）→ 配信元の直下からのパス → 中身のバイト列で、本物の project-index へ
    配置するときに、そのリビジョンの文書と同じ commit に書き込む（画像などの文書でないファイル）。
    """

    documents: list[PlainDict] = field(default_factory=lambda: [row("sample", ["docs/*.yaml"])])
    docs: dict[str | None, list[PlainDict]] = field(default_factory=dict)
    nav: PlainMapping | None = None
    git: bool = True
    default_ref: str = "develop"
    decision_folders: list[str] = field(default_factory=list)
    unreadable: list[PlainDict] = field(default_factory=list)
    details: dict[str, PlainMapping] = field(default_factory=dict)
    decisions: dict[str, int] = field(default_factory=dict)
    decision_texts: dict[str, str] = field(default_factory=dict)
    search: PlainMapping = field(default_factory=lambda: {"totalCount": 0, "items": []})
    refs: PlainMapping | None = None
    errors: list[dict[str, str]] = field(default_factory=list)
    config_version: dict[str, str] | None = None
    files: dict[str | None, dict[str, bytes]] = field(default_factory=dict)
    # 配信元の設定の `github.repository`（`None` は `github` を持たない）
    github: str | None = None

    def config(self, *, schemas: bool) -> PlainDict:
        """`GET /sources/{source}/config` の応答（IF-23）。"""
        return {
            "nav": self.nav,
            "documents": [
                {**item, "schema": f"schemas/{item['id']}.schema.yaml"} for item in self.documents
            ],
            "decisions": {"folders": self.decision_folders},
            "github": None
            if self.github is None
            else {"repository": self.github, "issueLabels": []},
            "diff": {"ignore_keys": ["updated"]},
            "directCommit": {"metadataOnlyKinds": []},
            "schemas": (
                {
                    str(item["id"]): dict(as_mapping(item.get("schema") or {}))
                    for item in self.documents
                }
                if schemas
                else None
            ),
        }

    def ref_name(self, ref: str | None) -> str:
        """文書の一覧・文書の取得の `ref`（Git 管理外は空の文字列）。"""
        if not self.git:
            return ""
        return ref or self.default_ref


# 配信元の読み込みが上限までに終わらない場合の project-index の理由と失敗の応答
SOURCE_LOADING_REASON = (
    "配信元 sample を読み込み中です（上限 50 秒・設定のキー timeouts.source_load_sec）"
)
SOURCE_LOADING_ANSWER: tuple[int, PlainDict] = (
    503,
    {
        "error": "SourceLoadingError",
        "detail": SOURCE_LOADING_REASON,
        "nextSteps": ["しばらく待ってから、もう一度実行してください。"],
        "sources": ["sample"],
        "limitSec": 50,
        "limitKey": "timeouts.source_load_sec",
    },
)


class _CountingServer(ThreadingHTTPServer):
    """開いている接続の数を数える HTTP のサーバー。"""

    daemon_threads = True
    # 接続を受け付ける行列。溢れると、接続の確立が遅れて結果が変わる
    request_queue_size = 1024

    def __init__(self, port: int, handler: type[BaseHTTPRequestHandler]) -> None:
        self.opened = 0
        self._lock = threading.Lock()
        super().__init__(("127.0.0.1", port), handler)

    def _count(self, change: int) -> None:
        with self._lock:
            self.opened += change

    @override
    def process_request(self, request: object, client_address: object) -> None:
        self._count(1)
        super().process_request(request, client_address)  # pyright: ignore[reportArgumentType]

    @override
    def shutdown_request(self, request: object) -> None:
        super().shutdown_request(request)  # pyright: ignore[reportArgumentType]
        self._count(-1)


class MockIndex:
    """project-index の読み取り API と端末の設定の API を、127.0.0.1 の空きポートで待ち受ける偽物。

    端末の設定の行（`rows`）の順に配信元の状態を決め、`sources` の配信元の文書を返却する。

    入出力は shuhei1101/project-index の develop の `2588d67` の IF-22〜IF-32 に沿う。
    文書の取得・画面の検索・リビジョンの一覧・端末の設定の取得と保存の正常系は、本物の project-index
    （`RealIndex`）で確認し、この偽物はつながらない・応答しない・500 を返却する異常系と、それ以外の
    インターフェースで使用する。
    """

    def __init__(self) -> None:
        self.sources: dict[str, IndexSource] = {}
        self.rows: list[PlainDict] = []
        self.pending: set[int] = set()
        # 読み込み中の配信元の ID（`GET /sources?include_loading=true` だけが `loading` で返却する）
        self.loading: set[str] = set()
        # パスごとに順に返却する応答（`bytes` の本文は、JSON にせずそのまま返却する）
        self.queued: dict[tuple[str, str], list[tuple[int, PlainValue | bytes]]] = {}
        self.received: list[tuple[str, str, PlainValue]] = []
        self.delay_sec = 0.0
        # 端末の設定の内容のバージョン（保存するたびに増やす）
        self.version = 1
        # 端末の設定の保存で行を保存するかと、保存した後に応答を遅らせる秒数
        self.put_saves = True
        self.put_delay_sec = 0.0
        self.hold = threading.Event()
        self.hold.set()
        # パスごとの応答を止めるイベント・待つ秒数（`delay_sec` より優先）・500 を返却するパス
        self.path_holds: dict[str, threading.Event] = {}
        self.path_delays: dict[str, float] = {}
        self.failing: set[str] = set()
        # 全ての要求に、配信元を読み込み中の 503 を返却するか
        self.source_loading = False
        # 要求を受けた後に、応答せずに接続をリセットするパス（`PUT /path` の形式は、そのメソッドのみ）
        self.resetting: set[str] = set()
        # （`received` か `answered`・パス・時刻）を受け付けた順と応答した順に並べる
        self.timeline: list[tuple[str, str, float]] = []
        self.port = 0
        self._server: _CountingServer | None = None
        self._thread: threading.Thread | None = None

    @property
    def address(self) -> str:
        """待ち受けているアドレス。"""
        return f"http://127.0.0.1:{self.port}"

    def serve(
        self, source_id: str, source: IndexSource | None = None, **row_values: PlainValue
    ) -> IndexSource:
        """配信元を追加し、端末の設定の行にも並べる。"""
        found = source or IndexSource()
        self.sources[source_id] = found
        self.rows.append(
            {"id": source_id, "config": [f"/repo/{source_id}/project-index.yaml"], **row_values}
        )
        return found

    def start(self, port: int = 0) -> None:
        """待ち受けを始める（`port` が 0 なら空きポート）。"""
        mock = self

        class Handler(BaseHTTPRequestHandler):
            def _answer(self) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length) if length else b""
                body = json.loads(raw) if raw else None
                path = unquote(urlsplit(self.path).path)
                if {path, f"{self.command} {path}"} & mock.resetting:
                    mock.received.append((self.command, self.path, body))
                    self._reset()
                    return
                status, value = mock.answer(self.command, self.path, body)
                # 失敗の応答か: 本物と同じく problem+json の必須のキーを補う
                if status >= HTTPStatus.BAD_REQUEST and isinstance(value, dict):
                    value = _problem_json(status, value)
                # JSON でない本文か: project-index の外（プロキシなど）の応答として、そのまま送信する
                is_raw = isinstance(value, bytes)
                payload = value if is_raw else json.dumps(value, ensure_ascii=False).encode("utf-8")
                try:
                    self.send_response(status)
                    self.send_header("Content-Type", "text/html" if is_raw else "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                except OSError:
                    return

            def _reset(self) -> None:
                # 待ち時間 0 の SO_LINGER で閉じると、FIN ではなく RST を送信する
                connection = cast("socket.socket", self.connection)
                connection.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
                self.close_connection = True
                # 読み取りのファイルがソケットを参照している間は閉じられないため、先に閉じる
                self.rfile.close()
                connection.close()

            do_GET = do_POST = do_PUT = _answer

            @override
            def log_message(self, format: str, *args: object) -> None:
                return

        self._server = _CountingServer(port, Handler)
        self.port = int(self._server.server_address[1])
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """待ち受けを止める（ポートは閉じる）。"""
        self.hold.set()
        if self._server is not None:
            self._server.shutdown()
            self._server.server_close()
            self._server = None

    def remaining_connections(self) -> int:
        """開いている接続が 0 件になるまで最大 `CLOSE_WAIT_SEC` 秒待ち、残った数を返却する。"""
        assert self._server is not None
        # 相手が開いた接続を、サーバーが全て受け付けるまでの時間
        time.sleep(0.1)
        deadline = time.monotonic() + CLOSE_WAIT_SEC
        while self._server.opened and time.monotonic() < deadline:
            time.sleep(0.01)
        return self._server.opened

    def _state(self, index: int, values: PlainDict) -> PlainDict:
        """端末の設定の行の配信元の状態。"""
        source_id = values.get("id")
        if index in self.pending:
            return {"id": None, "status": "pending_reload", "errors": []}
        if values.get("enabled") is False:
            return {"id": source_id, "status": "disabled", "errors": []}
        source = self.sources.get(str(source_id))
        if source is None or source.errors:
            errors = (
                source.errors if source is not None else [{"path": "config[0]", "reason": "無い"}]
            )
            return {"id": source_id, "status": "not_served", "errors": errors}
        state: PlainDict = {"id": source_id, "status": "serving", "errors": []}
        if source.config_version is not None:
            state["configVersion"] = source.config_version
        return state

    def _settings(self) -> PlainDict:
        """`GET /settings/sources` の応答（IF-30）。"""
        sources: list[PlainDict] = []
        for index, values in enumerate(self.rows):
            state = self._state(index, values)
            config = values.get("config") or []
            sources.append(
                {
                    "id": values.get("id"),
                    "config": config if isinstance(config, list) else [config],
                    "enabled": values.get("enabled", True),
                    "scope": {
                        "read": as_mapping(values.get("scope") or {}).get("read", []),
                        "write": as_mapping(values.get("scope") or {}).get("write"),
                    },
                    "outsideRead": values.get("outside_read", True),
                    "status": state["status"],
                    "errors": state["errors"],
                    "configVersion": state.get("configVersion"),
                    # 行の `write_api_kinds`: 書き込みの API から直コミットできる種類（無ければ直コミットの設定なし）
                    "directCommit": {
                        "scope": [],
                        "kinds": {},
                        "writeApiKinds": values["write_api_kinds"],
                        "writeApiConfig": False,
                    }
                    if "write_api_kinds" in values
                    else None,
                }
            )
        return {"settingsPath": SETTINGS_PATH, "sources": sources, "version": str(self.version)}

    def _served(self, source_id: str) -> tuple[IndexSource | None, tuple[int, PlainValue] | None]:
        """配信中の配信元か、配信していない理由の 404 を返却する。"""
        for index, values in enumerate(self.rows):
            if values.get("id") != source_id:
                continue
            state = self._state(index, values)
            if state["status"] == "serving":
                return self.sources[source_id], None
            if state["status"] == "not_served":
                missing = {
                    "error": "SourceNotServedError",
                    "missing": "not_served",
                    "value": source_id,
                    "errors": state["errors"],
                }
                return None, (404, missing)
        return None, (
            404,
            {"error": "UnknownSourceError", "missing": "source", "value": source_id},
        )

    def answer(
        self, method: str, raw_path: str, body: PlainValue
    ) -> tuple[int, PlainValue | bytes]:
        """要求 1 つに応答する。"""
        path = unquote(urlsplit(raw_path).path)
        self.received.append((method, raw_path, body))
        self.timeline.append(("received", path, time.monotonic()))
        self.hold.wait(HOLD_WAIT_SEC)
        path_hold = self.path_holds.get(path)
        if path_hold is not None:
            path_hold.wait(HOLD_WAIT_SEC)
        delay = self.path_delays.get(path, self.delay_sec)
        if delay:
            time.sleep(delay)
        result = (
            (500, {"detail": "テストの偽物が失敗を返却する"})
            if path in self.failing
            else self._respond(method, raw_path, body)
        )
        self.timeline.append(("answered", path, time.monotonic()))
        return result

    def _respond(
        self, method: str, raw_path: str, body: PlainValue
    ) -> tuple[int, PlainValue | bytes]:
        """要求 1 つの応答を作る。"""
        if self.source_loading:
            return SOURCE_LOADING_ANSWER
        url = urlsplit(raw_path)
        path = unquote(url.path)
        query = {key: values[0] for key, values in parse_qs(url.query).items()}
        queued = self.queued.get((method, path))
        if queued:
            return queued.pop(0)
        parts = path.strip("/").split("/")
        if parts == ["sources"]:
            return self._sources_answer(query)
        if parts == ["settings", "sources"]:
            return self._settings_answer(method, body)
        source, missing = self._served(parts[1])
        if source is None:
            return missing or (404, {})
        return self._source_answer(parts[1], source, parts[2:], query)

    def _sources_answer(self, query: dict[str, str]) -> tuple[int, PlainValue]:
        """配信元の一覧と状態（IF-22）に応答する。読み込み中の配信元があるときは `include_loading=true` だけに応答する。"""
        include_loading = query.get("include_loading") == "true"
        if self.loading and not include_loading:
            return 500, {
                "detail": "読み込み中の配信元があり、include_loading の無い要求には応答しない"
            }
        states: list[PlainDict] = []
        for index, values in enumerate(self.rows):
            if index in self.pending:
                continue
            if values.get("id") in self.loading:
                states.append({"id": values.get("id"), "status": "loading", "errors": []})
                continue
            states.append(self._state(index, values))
        return 200, {"sources": states}

    def _settings_answer(self, method: str, body: PlainValue) -> tuple[int, PlainValue]:
        """端末の設定の API に応答する。"""
        if method == "PUT":
            # project-index と同じく、保存してから再読み込みの間は応答しない
            if self.put_saves:
                self.rows = [
                    dict(as_mapping(row)) for row in as_sequence(as_mapping(body)["sources"])
                ]
                self.pending = set()
                self.version += 1
            if self.put_delay_sec:
                time.sleep(self.put_delay_sec)
            return 200, {
                "sources": [
                    {key: state[key] for key in ("id", "status", "errors")}
                    for state in (self._state(i, r) for i, r in enumerate(self.rows))
                ]
            }
        if method == "POST":
            added = dict(as_mapping(as_mapping(body)["source"]))
            same_id = next((r for r in self.rows if r.get("id") == added.get("id")), None)
            if same_id is not None:
                return 409, {"result": "exists", "same": same_id == added, "sources": []}
            self.rows.append(added)
            return 201, {"result": "added", "same": None, "sources": []}
        return 200, self._settings()

    def _detail(
        self, source: IndexSource, file: str, ref: str | None, doc_id: str | None
    ) -> tuple[int, PlainValue]:
        """文書の取得（IF-25）に応答する。"""
        found = next(
            (
                item
                for item in source.docs.get(ref, [])
                if file in (item["path"], item.get("bodyPath")) and doc_id in (None, item["id"])
            ),
            None,
        )
        extra = dict(source.details.get(file) or {})
        picked = extra.pop("document", None) or found
        document = None if picked is None else as_mapping(picked)
        broken = next(
            (
                problem
                for problem in source.unreadable
                if file in (problem["file"], str(problem["file"]).rsplit(".", 1)[0])
            ),
            None,
        )
        if document is None and not extra and broken is None:
            return 404, {"error": "DocumentNotFoundError", "missing": "doc", "value": file}
        keys = ("id", "path", "kind", "name", "description", "tags", "visibility")
        return 200, {
            "source": "",
            "ref": source.ref_name(ref),
            "path": document["path"] if document is not None else file,
            "value": None if document is None or broken is not None else document["value"],
            "schema": None,
            "metadata": None
            if document is None
            else {
                **{key: document[key] for key in keys},
                "commonKeys": document.get("_common") or {},
            },
            "body": None if document is None else document["_body"] or None,
            "bodyPath": None if document is None else document["bodyPath"],
            "markdown": extra.get("markdown"),
            "content": extra.get("content"),
            "conversionError": extra.get("failure") or broken,
            "updatedAt": (document or {}).get("_updated") or "2026-11-01T10:00:00+09:00",
        }

    def _source_answer(
        self, source_id: str, source: IndexSource, rest: list[str], query: dict[str, str]
    ) -> tuple[int, PlainValue]:
        """`/sources/{source}/...` に応答する。"""
        ref = query.get("ref")
        if rest == ["config"]:
            return 200, source.config(schemas=query.get("schemas") == "true")
        if rest[0] == "docs":
            if ref is not None and ref not in source.docs:
                return 404, {"error": "RefNotFoundError", "missing": "ref", "value": ref}
            listed = source.docs.get(ref, [])
            if len(rest) == 1:
                values = query.get("values") == "true"
                common_keys = query.get("common_keys") == "true"
                return 200, {
                    "ref": source.ref_name(ref),
                    "documents": [
                        list_entry(item, values=values, common_keys=common_keys) for item in listed
                    ],
                }
            return self._detail(source, "/".join(rest[1:]), ref, query.get("id"))
        if rest == ["decisions"]:
            return 200, {
                "decisions": [
                    {"id": key, "folders": value} for key, value in source.decisions.items()
                ]
            }
        if rest[0] == "decisions":
            text = source.decision_texts.get(rest[1])
            if text is None:
                return 404, {"error": "DecisionNotFoundError", "value": rest[1]}
            return 200, {"id": rest[1], "folder": "/talks", "body": text}
        if rest == ["search"]:
            if ref is not None and ref not in source.docs:
                return 404, {"error": "RefNotFoundError", "missing": "ref", "value": ref}
            return 200, source.search
        refs = source.refs or {
            "git": source.git,
            "defaultRef": source.default_ref,
            "branches": [],
            "tags": [],
            "commits": [],
        }
        return 200, refs


@pytest.fixture
def mock_index() -> Iterator[MockIndex]:
    """空きポートで待ち受ける project-index の偽物を返却する（終了時に止める）。"""
    mock = MockIndex()
    mock.start()
    yield mock
    mock.stop()


def sample_docs() -> list[PlainDict]:
    """配信元 sample の文書 1・文書 2 を作る。"""
    return [
        doc("doc-1", "docs/doc-1.yaml", data={"id": "doc-1", "name": "文書 1"}),
        doc("doc-2", "docs/doc-2.yaml", data={"id": "doc-2", "name": "文書 2"}),
    ]


@pytest.fixture
def sample_index(mock_index: MockIndex) -> MockIndex:
    """文書 1・文書 2 を持つ配信元 sample を配信している project-index の偽物を返却する。"""
    mock_index.serve("sample", IndexSource(docs={None: sample_docs()}))
    return mock_index


@dataclass(frozen=True)
class ToolResult:
    """MCP のツールの呼び出し結果。"""

    is_error: bool
    text: str
    structured: PlainDict | None

    @property
    def data(self) -> PlainMapping:
        """本文を JSON として読み込んだ辞書を返却する。"""
        return as_mapping(json.loads(self.text))


@dataclass
class ServerEnv:
    """端末の設定から作ったアプリと、呼び出しの道具。"""

    settings_path: Path
    state_dir: Path
    handlers: Handlers
    client: TestClient

    def call_admin(self, name: str, **arguments: PlainValue) -> ToolResult:
        """`/_admin/mcp` のツールを HTTP で呼ぶ。"""
        response = self.client.post(
            "/_admin/mcp/",
            headers=MCP_HEADERS,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments},
            },
        )
        result = response.json()["result"]
        return ToolResult(
            is_error=bool(result.get("isError")),
            text="".join(part["text"] for part in result["content"] if part["type"] == "text"),
            structured=result.get("structuredContent"),
        )


def settings_text(tmp_path: Path, address: str, extra: str = "") -> str:
    """dev-docs の端末の設定（version 2）の本文を作る。"""
    return (
        f'version: "2"\nclone: {tmp_path / "clone"}\nstate_dir: {tmp_path / "state"}\n'
        f"project_index: {address}\n{extra}"
    )


@pytest.fixture
def make_server(tmp_path: Path) -> Iterator[Callable[..., ServerEnv]]:
    """project-index の偽物につなぐ端末の設定でアプリを作り、テストのクライアントを返却する関数を返却する。"""
    with ExitStack() as stack:

        def _make(
            mock: MockIndex | RealIndex,
            *,
            screen_dir: Path | None = None,
            extra: str = "",
            timeouts: PlainMapping | None = None,
        ) -> ServerEnv:
            path = tmp_path / "settings.yaml"
            path.write_text(settings_text(tmp_path, mock.address, extra), encoding="utf-8")
            terminal = load_terminal_config(path)
            # 時間切れを短い時間で再現する: 端末の設定が受け付ける範囲より短い制限時間に差し替える
            if timeouts is not None:
                terminal = terminal.model_copy(
                    update={
                        "timeouts": resolve_timeouts(
                            timeouts, defaults=load_terminal_defaults().timeouts
                        )
                    }
                )
            handlers = build_handlers(terminal)
            app = (
                build_app(handlers, mdmark_version=terminal.mdmark_version)
                if screen_dir is None
                else build_app(
                    handlers, screen_dir=screen_dir, mdmark_version=terminal.mdmark_version
                )
            )
            client = stack.enter_context(TestClient(app, base_url=LOCAL_BASE_URL))
            return ServerEnv(path, terminal.state_dir, handlers, client)

        yield _make


@pytest.fixture
def write_settings(tmp_path: Path) -> Callable[..., Path]:
    """dev-docs の端末の設定を書き込み、そのパスを返却する関数を返却する。"""

    def _write(address: str, *, extra: str = "", name: str = "settings.yaml") -> Path:
        path = tmp_path / name
        path.write_text(settings_text(tmp_path, address, extra), encoding="utf-8")
        return path

    return _write


@pytest.fixture
def free_port() -> Callable[[], int]:
    """今は空いている 127.0.0.1 のポートを返却する関数を返却する。"""

    def _find() -> int:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind(("127.0.0.1", 0))
            return int(sock.getsockname()[1])

    return _find


@pytest.fixture
def start_serve() -> Iterator[Callable[..., subprocess.Popen[str]]]:
    """`dev-docs serve` を子プロセスで起動する関数を返却する（終了時に止める）。"""
    processes: list[subprocess.Popen[str]] = []

    def _start(
        settings: Path | None, port: int, *, extra_env: dict[str, str] | None = None
    ) -> subprocess.Popen[str]:
        # settings が None のときは DEV_DOCS_CONFIG を指定せず、既定のパスを読み込ませる
        env = {key: value for key, value in os.environ.items() if key != "DEV_DOCS_CONFIG"}
        env["DEV_DOCS_PORT"] = str(port)
        if settings is not None:
            env["DEV_DOCS_CONFIG"] = str(settings)
        env.update(extra_env or {})
        process = subprocess.Popen(
            [sys.executable, "-m", "dev_docs", "serve"],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        processes.append(process)
        return process

    yield _start
    for process in processes:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=15)
        for pipe in (process.stdout, process.stderr):
            if pipe is not None:
                pipe.close()


@pytest.fixture
def wait_until_serving() -> Callable[..., None]:
    """子プロセスが画面の API で応答するまで待つ関数を返却する。"""
    import httpx

    def _wait(
        process: subprocess.Popen[str], port: int, timeout_sec: float = SERVE_WAIT_SEC
    ) -> None:
        deadline = time.monotonic() + timeout_sec
        while (remaining := deadline - time.monotonic()) > 0:
            assert process.poll() is None, "dev-docs serve が先に終わった"
            try:
                response = httpx.get(
                    f"http://127.0.0.1:{port}/_api/openapi.json", timeout=remaining
                )
            except httpx.TransportError:
                time.sleep(0.2)
                continue
            if response.status_code == 200:
                return
        message = "dev-docs serve が待ち受けを始めなかった"
        raise AssertionError(message)

    return _wait


@pytest.fixture
def migrations_root(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """移し替えの手順の配置先を一時のフォルダに差し替え、そのフォルダを返却する。"""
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


REPO_ROOT = Path(__file__).parents[3]
CLONE_FILES = (
    "src",
    "config",
    "content",
    "templates",
    "pyproject.toml",
    "uv.lock",
    ".python-version",
    "mdmark-version.ini",
)


@dataclass
class DevDocsClone:
    """上流の bare リポジトリと、その dev-docs のクローン（`.venv` つき）。"""

    root: Path
    work: Path
    bare: Path
    clone: Path
    run_git: Callable[..., str]

    def push_upstream(self, files: dict[str, str], message: str = "upstream") -> str:
        """上流の作業ツリーでファイルを書き換えて commit し、bare へ push して commit の SHA を返却する。"""
        for name, content in files.items():
            target = self.work / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8")
        self.run_git(self.work, "add", "-A")
        self.run_git(self.work, "commit", "-m", message)
        self.run_git(self.work, "push", str(self.bare), "develop")
        return self.run_git(self.work, "rev-parse", "HEAD").strip()

    def bump_version(self, version: str) -> dict[str, str]:
        """`pyproject.toml` と `uv.lock` の dev-docs のバージョンを書き換えた内容を返却する。"""
        pyproject = (self.work / "pyproject.toml").read_text(encoding="utf-8")
        lock = (self.work / "uv.lock").read_text(encoding="utf-8")
        old = next(
            line.split('"')[1] for line in pyproject.splitlines() if line.startswith("version = ")
        )
        return {
            "pyproject.toml": pyproject.replace(f'version = "{old}"', f'version = "{version}"', 1),
            "uv.lock": lock.replace(
                f'name = "dev-docs"\nversion = "{old}"',
                f'name = "dev-docs"\nversion = "{version}"',
                1,
            ),
        }

    def head(self) -> str:
        """クローンの HEAD の SHA を返却する。"""
        return self.run_git(self.clone, "rev-parse", "HEAD").strip()


@pytest.fixture
def dev_docs_clone(
    tmp_path: Path, run_git: Callable[..., str], monkeypatch: pytest.MonkeyPatch
) -> DevDocsClone:
    """dev-docs 自身の小さなコピーを上流にして、`.venv` を作ったクローンを `{tmp}/clone` に作る。"""
    # 依存はキャッシュから入れる（ネットワークを使用しない）
    monkeypatch.setenv("UV_OFFLINE", "1")
    work = tmp_path / "work"
    work.mkdir()
    for name in CLONE_FILES:
        source = REPO_ROOT / name
        if source.is_dir():
            shutil.copytree(source, work / name, ignore=shutil.ignore_patterns("__pycache__"))
        else:
            shutil.copy2(source, work / name)
    run_git(work, "init", "-b", "develop")
    run_git(work, "add", "-A")
    run_git(work, "commit", "-m", "init")
    bare = tmp_path / "bare.git"
    run_git(tmp_path, "clone", "--bare", str(work), str(bare))
    clone = tmp_path / "clone"
    run_git(tmp_path, "clone", str(bare), str(clone))
    subprocess.run(
        ["uv", "sync"], cwd=clone, check=True, capture_output=True, timeout=COMMAND_WAIT_SEC
    )
    return DevDocsClone(tmp_path, work, bare, clone, run_git)


@pytest.fixture
def start_serve_from_clone() -> Iterator[Callable[..., subprocess.Popen[str]]]:
    """クローンの `.venv` の Python で `dev-docs serve` を起動する関数を返却する（終了時に止める）。"""
    processes: list[subprocess.Popen[str]] = []

    def _start(clone: Path, settings: Path, port: int) -> subprocess.Popen[str]:
        env = {**os.environ, "DEV_DOCS_CONFIG": str(settings), "DEV_DOCS_PORT": str(port)}
        process = subprocess.Popen(
            [str(clone / ".venv" / "bin" / "python"), "-m", "dev_docs", "serve"],
            env=env,
            cwd=clone,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            text=True,
        )
        processes.append(process)
        return process

    yield _start
    for process in processes:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=15)


STARTED_LINE = "Started server process"
# 再起動の後の待ち受けを待つ上限（処理中の要求の 60 秒 + 起動の 30 秒 + 余裕の 60 秒）
RESTART_WAIT_SEC = 150


@pytest.fixture
def call_tool() -> Callable[..., PlainDict]:
    """起動した子プロセスの MCP のツールを JSON-RPC で呼び、結果の辞書を返却する関数を返却する。"""
    import httpx

    def _call(
        client: httpx.Client, port: int, endpoint: str, name: str, **arguments: PlainValue
    ) -> PlainDict:
        response = client.post(
            f"http://127.0.0.1:{port}{endpoint}",
            headers=MCP_HEADERS,
            json={
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments},
            },
        )
        result: PlainDict = response.json()["result"]
        return result

    return _call


@pytest.fixture
def started_count() -> Callable[[Path], int]:
    """ログに出た「Started server process」の行数を数える関数を返却する。"""

    def _count(state_dir: Path) -> int:
        log = state_dir / "logs" / "dev-docs.log"
        return log.read_text(encoding="utf-8").count(STARTED_LINE) if log.exists() else 0

    return _count


@pytest.fixture
def wait_for_restart(started_count: Callable[[Path], int]) -> Callable[..., None]:
    """起動の行が増え、画面の API が応答するまで待つ関数を返却する。"""
    import httpx

    def _wait(state_dir: Path, port: int, started: int) -> None:
        deadline = time.monotonic() + RESTART_WAIT_SEC
        while (remaining := deadline - time.monotonic()) > 0:
            if started_count(state_dir) > started:
                try:
                    if httpx.get(
                        f"http://127.0.0.1:{port}/_api/openapi.json", timeout=remaining
                    ).is_success:
                        return
                except httpx.TransportError:
                    pass
            time.sleep(0.3)
        message = "再起動の後に待ち受けを始めなかった"
        raise AssertionError(message)

    return _wait


# 結合テストの相手にする本物の project-index（shuhei1101/project-index の develop の 8ec88e7）。パッケージとして入れるとクローンの
# `templates/`・`content/` が見つからないため、クローンを用意してそこから起動する
PROJECT_INDEX_REPOSITORY = "https://github.com/shuhei1101/project-index"
PROJECT_INDEX_COMMIT = "8ec88e7400e90fb44fc277254d738a3b4e276e1e"
# 起動の待ち受けを待つ上限。2026-11-13 の実測で 1 回 4〜6 秒。負荷の高いときの dev-docs の起動
# （SERVE_WAIT_SEC）と同じ 60 秒にする
REAL_INDEX_WAIT_SEC = 60
DEFAULT_UPDATED = "2026-11-01T10:00:00+09:00"
# 配信元の文書は JSON（YAML として読み込める）で記載するため、変換のスクリプトは標準入力を JSON として読み込む
CONVERTER_ECHO = (
    "import json, sys\n"
    "value = json.loads(sys.stdin.read())\n"
    "print(f\"# カスタム変換: {value.get('name', '')}\")\n"
)
CONVERTER_FAIL = "import sys\nsys.stderr.write('変換に失敗しました\\n')\nsys.exit(1)\n"


def project_index_clone() -> Path:
    """commit を固定した project-index のクローン（`.venv` つき）を用意して、その場所を返却する。"""
    cache = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    clone = cache / "dev-docs" / f"project-index-{PROJECT_INDEX_COMMIT[:7]}"
    if not (clone / ".git").is_dir():
        clone.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["git", "clone", "-q", PROJECT_INDEX_REPOSITORY, str(clone)],
            check=True,
            capture_output=True,
            timeout=DOWNLOAD_WAIT_SEC,
        )
    head = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=clone,
        check=True,
        capture_output=True,
        text=True,
        timeout=COMMAND_WAIT_SEC,
    ).stdout.strip()
    if head != PROJECT_INDEX_COMMIT:
        subprocess.run(
            ["git", "fetch", "-q", "origin"],
            cwd=clone,
            check=True,
            capture_output=True,
            timeout=DOWNLOAD_WAIT_SEC,
        )
        subprocess.run(
            ["git", "-c", "advice.detachedHead=false", "checkout", "-q", PROJECT_INDEX_COMMIT],
            cwd=clone,
            check=True,
            capture_output=True,
            timeout=COMMAND_WAIT_SEC,
        )
    if not (clone / ".venv" / "bin" / "python").exists() or head != PROJECT_INDEX_COMMIT:
        subprocess.run(
            ["uv", "sync", "--frozen", "-q"],
            cwd=clone,
            check=True,
            capture_output=True,
            timeout=DOWNLOAD_WAIT_SEC,
        )
    return clone


def _git(cwd: Path, *args: str, date: str | None = None) -> None:
    """配信元のリポジトリで git を実行する（commit の日時を `date` にする）。"""
    env = {
        **os.environ,
        "GIT_AUTHOR_NAME": "test",
        "GIT_AUTHOR_EMAIL": "test@example.com",
        "GIT_COMMITTER_NAME": "test",
        "GIT_COMMITTER_EMAIL": "test@example.com",
    }
    if date is not None:
        env["GIT_AUTHOR_DATE"] = date
        env["GIT_COMMITTER_DATE"] = date
    subprocess.run(
        ["git", *args],
        cwd=cwd,
        check=True,
        capture_output=True,
        env=env,
        timeout=COMMAND_WAIT_SEC,
    )


def _write(root: Path, path: str, text: str) -> None:
    """配信元のフォルダにファイルを書き込む。"""
    target = root / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text, encoding="utf-8")


def _files(source: IndexSource, documents: Sequence[PlainMapping]) -> dict[str, tuple[str, str]]:
    """文書の並びを、パス →（内容, 更新日時）にする。`records` の行の文書は 1 つのファイルにまとめる。"""
    records = {item["id"]: str(item["records"]) for item in source.documents if item.get("records")}
    files: dict[str, tuple[str, str]] = {}
    grouped: dict[str, list[PlainMapping]] = {}
    for document in documents:
        updated = str(document.get("_updated") or DEFAULT_UPDATED)
        if document["kind"] in records:
            grouped.setdefault(str(document["path"]), []).append(document)
            if document.get("bodyPath"):
                files[str(document["bodyPath"])] = (str(document["_body"]), updated)
            continue
        files[str(document["path"])] = (json.dumps(document["value"], ensure_ascii=False), updated)
    for path, items in grouped.items():
        key = records[str(items[0]["kind"])]
        value = {key: [item["value"] for item in items]}
        updated = max(str(item.get("_updated") or DEFAULT_UPDATED) for item in items)
        files[path] = (json.dumps(value, ensure_ascii=False), updated)
    for problem in source.unreadable:
        files[str(problem["file"])] = ("id: [閉じていない\n", DEFAULT_UPDATED)
    return files


def _config(source_id: str, source: IndexSource, documents: Sequence[PlainMapping]) -> str:
    """配信元の設定 `project-index.yaml` の内容を作る（JSON は YAML として読み込める）。"""
    body_kinds = {str(document["kind"]) for document in documents if document.get("bodyPath")}
    converters = {
        str(item["converter"]) for item in source.documents if item.get("converter") is not None
    }
    rows: list[PlainDict] = []
    for item in source.documents:
        values = {key: value for key, value in item.items() if key not in ("schema", "aliasType")}
        values["schema"] = f"schemas/{item['id']}.schema.yaml"
        if item.get("aliasType") is not None:
            values["alias_type"] = item["aliasType"]
        if item["id"] in body_kinds:
            values["body_file"] = "path"
        if source.errors:
            values.pop("paths", None)
        rows.append(values)
    config: PlainDict = {"name": source_id, "documents": rows}
    if source.git:
        config["default_ref"] = source.default_ref
    if source.config_version is not None:
        config["version"] = source.config_version["config"]
    if source.nav is not None:
        config["nav"] = source.nav
    if source.decision_folders:
        config["decisions"] = {"folders": source.decision_folders}
    if source.github is not None:
        config["github"] = {"repository": source.github}
    if converters:
        failing = any("failure" in extra for extra in source.details.values())
        script = "convert_fail.py" if failing else "convert.py"
        config["converters"] = [
            {"id": name, "run": [sys.executable, f"scripts/{script}"], "cache": False}
            for name in sorted(converters)
        ]
    return json.dumps(config, ensure_ascii=False)


def materialize(root: Path, source_id: str, source: IndexSource) -> Path:
    """偽物の配信元の定義を、本物の project-index が配信するフォルダ（Git の配信元は git リポジトリ）に書き込む。

    `docs` のリビジョン（`None` は既定）ごとにブランチを作り、ファイルを更新日時の古い順に commit する。
    `details` の `document` の文書も既定のリビジョンに配置する。`decisions` は `decision_folders` の先頭から
    ID ごとの数のフォルダに、`decision_texts` の本文（無ければ見出しだけ）を配置する。
    返り値は `project-index.yaml` のパス。
    """
    repo = root / source_id
    repo.mkdir(parents=True)
    extra_docs = [
        as_mapping(extra["document"]) for extra in source.details.values() if "document" in extra
    ]
    default_docs = [*source.docs.get(None, []), *extra_docs]

    def write_common() -> None:
        _write(repo, "project-index.yaml", _config(source_id, source, default_docs))
        for item in source.documents:
            _write(
                repo,
                f"schemas/{item['id']}.schema.yaml",
                json.dumps(item.get("schema") or {}, ensure_ascii=False),
            )
        _write(repo, "scripts/convert.py", CONVERTER_ECHO)
        _write(repo, "scripts/convert_fail.py", CONVERTER_FAIL)

    def write_files(
        documents: Sequence[PlainMapping], *, commit: bool, ref: str | None = None
    ) -> None:
        # 文書でないファイル: 最初の commit に入るよう、文書より先に書き込む
        for path, content in source.files.get(ref, {}).items():
            target = repo / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
        files = _files(source, documents)
        for when in sorted({updated for _, updated in files.values()}):
            for path, (text, updated) in files.items():
                if updated == when:
                    _write(repo, path, text)
            if commit:
                _git(repo, "add", "-A")
                _git(repo, "commit", "-q", "--allow-empty", "-m", f"文書（{when}）", date=when)

    if not source.git:
        write_common()
        write_files(default_docs, commit=False)
    else:
        _git(repo, "init", "-q", "-b", source.default_ref)
        write_common()
        _git(repo, "add", "-A")
        _git(repo, "commit", "-q", "-m", "配信元の設定", date="2026-10-01T00:00:00+09:00")
        base = source.default_ref
        for ref, documents in source.docs.items():
            if ref is None:
                continue
            _git(repo, "checkout", "-q", "-b", ref, base)
            write_files(documents, commit=True, ref=ref)
        _git(repo, "checkout", "-q", source.default_ref)
        write_files(default_docs, commit=True)
    for decision_id, count in source.decisions.items():
        for folder in source.decision_folders[:count]:
            text = source.decision_texts.get(decision_id, f"# {decision_id}\n")
            _write(repo, f"{folder}/.mindstella/docs/{decision_id}.md", text)
    return repo / "project-index.yaml"


class RealIndex:
    """テストの中で子プロセスとして起動する本物の project-index。

    `serve` で配信元の定義を一時フォルダのリポジトリに書き込み、端末の設定の行に並べる。
    最初に `address` を参照したときに起動し、起動した後の `serve` は PUT `/settings/sources` で再読み込みさせる。
    """

    def __init__(self, root: Path, clone: Path, port: int) -> None:
        self.root = root
        self.clone = clone
        self.port = port
        self.settings_path = root / "project-index-settings.yaml"
        self.sources: dict[str, IndexSource] = {}
        self.rows: list[PlainDict] = []
        self._process: subprocess.Popen[str] | None = None
        self._log: TextIO | None = None

    @property
    def running(self) -> bool:
        """project-index のプロセスを起動しているか。"""
        return self._process is not None

    def serve(
        self, source_id: str, source: IndexSource | None = None, **row_values: PlainValue
    ) -> IndexSource:
        """配信元を書き込み、端末の設定の行に並べる（起動の後は再読み込みさせる）。"""
        found = source or IndexSource()
        self.sources[source_id] = found
        config = materialize(self.root / "sources", source_id, found)
        values: PlainDict = {"id": source_id, "config": [str(config)], **row_values}
        values.setdefault("scope", {"read": [f"{self.root}/**"]})
        self.rows.append(values)
        if self._process is not None:
            self.put_rows(self.rows)
        return found

    def write_rows(self, rows: list[PlainDict]) -> None:
        """端末の設定のファイルの `sources` を書き換える（project-index には再読み込みさせない）。"""
        settings = {
            "version": "1",
            "clone": str(self.clone),
            "port": self.port,
            "state_dir": str(self.root / "project-index-state"),
            "sources": rows,
        }
        self.settings_path.write_text(json.dumps(settings, ensure_ascii=False), encoding="utf-8")

    def file_rows(self) -> list[PlainDict]:
        """端末の設定のファイルの `sources` を読み込む。"""
        from dev_docs.shared.yaml_io import load_yaml

        settings = as_mapping(load_yaml(self.settings_path.read_text(encoding="utf-8")))
        return [dict(as_mapping(row)) for row in as_sequence(settings.get("sources") or [])]

    def put_rows(self, rows: list[PlainDict]) -> None:
        """今の内容のバージョンを添えた PUT `/settings/sources` で行を保存させ、再読み込みさせる。"""
        import urllib.request

        with urllib.request.urlopen(
            f"{self.address}/settings/sources", timeout=REAL_INDEX_WAIT_SEC
        ) as current:
            version = json.load(current)["version"]
        request = urllib.request.Request(
            f"{self.address}/settings/sources",
            data=json.dumps({"sources": rows, "expectedVersion": version}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="PUT",
        )
        with urllib.request.urlopen(request, timeout=REAL_INDEX_WAIT_SEC) as response:
            response.read()

    @property
    def address(self) -> str:
        """待ち受けているアドレス（まだ起動していなければ起動する）。"""
        if self._process is None:
            self.start()
        return f"http://127.0.0.1:{self.port}"

    def start(self) -> None:
        """端末の設定を書き込んで起動し、`GET /sources` が応答するまで待つ。"""
        import urllib.request

        self.write_rows(self.rows)
        log = self._log = (self.root / "project-index.log").open("w", encoding="utf-8")
        self._process = subprocess.Popen(
            [str(self.clone / ".venv" / "bin" / "python"), "-m", "project_index", "serve"],
            cwd=self.clone,
            env={
                **os.environ,
                "PROJECT_INDEX_CONFIG": str(self.settings_path),
                "PROJECT_INDEX_PORT": str(self.port),
            },
            stdout=log,
            stderr=subprocess.STDOUT,
            text=True,
        )
        deadline = time.monotonic() + REAL_INDEX_WAIT_SEC
        while (remaining := deadline - time.monotonic()) > 0:
            if self._process.poll() is not None:
                break
            try:
                with urllib.request.urlopen(
                    f"http://127.0.0.1:{self.port}/sources", timeout=remaining
                ) as response:
                    if response.status == 200:
                        return
            except OSError:
                time.sleep(0.2)
        log_text = (self.root / "project-index.log").read_text(encoding="utf-8")
        raise RuntimeError(f"project-index が待ち受けない:\n{log_text[-2000:]}")

    def stop(self) -> None:
        """止める。"""
        if self._process is not None:
            self._process.terminate()
            try:
                self._process.wait(timeout=REAL_INDEX_WAIT_SEC)
            except subprocess.TimeoutExpired:
                self._process.kill()
            self._process = None
        if self._log is not None:
            self._log.close()
            self._log = None


@pytest.fixture(scope="session")
def real_index_clone() -> Path:
    """commit を固定した project-index のクローンを返却する（テストの実行ごとに 1 回用意する）。"""
    return project_index_clone()


@pytest.fixture
def real_index(
    tmp_path: Path, real_index_clone: Path, free_port: Callable[[], int]
) -> Iterator[RealIndex]:
    """テストの中で起動する本物の project-index を返却する（終了時に止める）。"""
    index = RealIndex(tmp_path / "real-index", real_index_clone, free_port())
    index.root.mkdir()
    yield index
    index.stop()


@dataclass
class DirectSource:
    """直コミットを許可した git の配信元（クローン本体・リモートのベアリポジトリ・develop のワークツリー）。"""

    repo: Path
    bare: Path
    develop: Path


def direct_source(
    index: RealIndex,
    source_id: str,
    *,
    files: dict[str, str],
    config: PlainMapping,
    write_api_kinds: list[str],
    on_conflict: list[str] | None = None,
) -> DirectSource:
    """直コミットを許可した配信元を作り、端末の設定の行に並べる（起動の後は再読み込みさせる）。

    クローン本体は master、`develop` をリモートへプッシュし、`.claude/worktrees/develop` に develop の
    ワークツリーを作る。端末の設定の行は `direct_commit.write_api_kinds` を持つ。
    `on_conflict` を指定すると、行の `direct_commit.on_conflict.command` にする（端末の設定の API は受け付けないため、
    起動の前にだけ指定できる）。
    """
    repo = index.root / "sources" / source_id
    repo.mkdir(parents=True)
    _git(repo, "init", "-q", "-b", "master")
    _write(repo, "project-index.yaml", json.dumps(config, ensure_ascii=False))
    for path, text in files.items():
        _write(repo, path, text)
    _git(repo, "add", "-A")
    _git(repo, "commit", "-q", "-m", "配信元", date="2026-10-01T00:00:00+09:00")
    bare = index.root / f"{source_id}.git"
    _git(index.root, "init", "-q", "--bare", "-b", "master", str(bare))
    _git(repo, "remote", "add", "origin", str(bare))
    _git(repo, "branch", "develop")
    _git(repo, "push", "-q", "origin", "master", "develop")
    develop = repo / ".claude" / "worktrees" / "develop"
    _git(repo, "worktree", "add", "-q", str(develop), "develop")
    _git(develop, "branch", "--set-upstream-to=origin/develop")
    local = index.root / "local"
    local.mkdir(exist_ok=True)
    direct: PlainDict = {"scope": [str(local)], "write_api_kinds": write_api_kinds}
    if on_conflict is not None:
        direct["on_conflict"] = {"command": on_conflict}
    index.rows.append(
        {
            "id": source_id,
            "config": [str(repo / "project-index.yaml")],
            "scope": {"read": [f"{index.root}/**"]},
            "direct_commit": direct,
        }
    )
    if index.running:
        index.put_rows(index.rows)
    return DirectSource(repo=repo, bare=bare, develop=develop)


@pytest.fixture
def write_index(
    tmp_path: Path,
    real_index_clone: Path,
    free_port: Callable[[], int],
    monkeypatch: pytest.MonkeyPatch,
) -> Iterator[RealIndex]:
    """書き込みの API を持つ本物の project-index を返却する（終了時に止める）。

    project-index が打つコミットの作成者を固定し、端末の git の設定を読ませない。
    """
    for name, value in {
        "GIT_AUTHOR_NAME": "test",
        "GIT_AUTHOR_EMAIL": "test@example.com",
        "GIT_COMMITTER_NAME": "test",
        "GIT_COMMITTER_EMAIL": "test@example.com",
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_CONFIG_SYSTEM": "/dev/null",
    }.items():
        monkeypatch.setenv(name, value)
    index = RealIndex(tmp_path / "write-index", real_index_clone, free_port())
    index.root.mkdir()
    yield index
    index.stop()


def _schema(required: list[str], **properties: PlainValue) -> str:
    """文書の種類のスキーマ（JSON は YAML として読み込める）。"""
    return json.dumps(
        {"type": "object", "required": required, "properties": properties}, ensure_ascii=False
    )


def metadata_source(
    index: RealIndex,
    *,
    source_id: str = "sample",
    write_api_kinds: list[str] | None = None,
    rule_index: bool = True,
    rule_ids: bool = True,
    rule_tags: list[PlainDict] | None = None,
    on_conflict: list[str] | None = None,
) -> DirectSource:
    """用語集 `terms`・文書 `note`・索引 `rule_index`・管理用の YAML `files` を持つ直コミットの配信元を作る。

    文書 n1（タグ `topic:a`）・用語 `source`・`old-name`・索引のエントリ r1・r2・管理用の YAML の行 1 件。
    `rule_tags` を指定すると、`metadata: {tags: tags[].name}` の種類 `rule` と文書 rules/r1.yaml を足し、
    `direct_commit.kinds` に `rule` を加える。
    `rule_ids=False` を指定すると、索引のスキーマとエントリが ID のキーを持たず（ほかのキーを許可しない）、
    `rule_index` の直コミットを許可する。
    """
    text = {"type": "string"}
    strings = {"type": "array", "items": {"type": "string"}}
    documents: list[PlainDict] = [
        {
            "id": "terms",
            "paths": ["glossary.yaml"],
            "records": "terms",
            "alias_type": "term",
            "schema": "schemas/terms.schema.yaml",
        },
        {
            "id": "note",
            "paths": ["notes/*.yaml"],
            "alias_type": "doc",
            "schema": "schemas/note.schema.yaml",
        },
        {
            "id": "files",
            "paths": ["files.yaml"],
            "records": "files",
            "body_file": "path",
            "schema": "schemas/files.schema.yaml",
        },
    ]
    files = {
        "schemas/terms.schema.yaml": _schema(
            ["id", "name"],
            id=text,
            name={"type": "string", "minLength": 1},
            aliases=strings,
            description=text,
        ),
        "schemas/note.schema.yaml": _schema(
            ["id", "name"],
            id=text,
            name=text,
            tags={"type": "array", "items": {"type": "string", "pattern": "^topic:"}},
            description=text,
        ),
        "schemas/files.schema.yaml": _schema(["path"], path=text, description=text),
        "glossary.yaml": json.dumps(
            {
                "terms": [
                    {
                        "id": "source",
                        "name": "配信元",
                        "aliases": ["source"],
                        "description": "project-index.yaml を持つフォルダ",
                    },
                    {"id": "old-name", "name": "旧称", "description": "使用しない呼び名"},
                ]
            },
            ensure_ascii=False,
        ),
        "notes/n1.yaml": json.dumps(
            {"id": "n1", "name": "メモ", "tags": ["topic:a"]}, ensure_ascii=False
        ),
        "files.yaml": json.dumps(
            {"files": [{"path": "src/a.py", "description": "アプリ"}]}, ensure_ascii=False
        ),
        "src/a.py": "print('a')\n",
    }
    kinds = ["note", "terms"]
    if rule_index:
        documents.append(
            {
                "id": "rule_index",
                "paths": ["rules.yaml"],
                "records": "rules",
                "schema": "schemas/rule_index.schema.yaml",
            }
        )
        files["schemas/rule_index.schema.yaml"] = _schema(
            ["id", "rule"], id=text, rule=text, paths=strings, tools=strings
        )
        files["rules.yaml"] = json.dumps(
            {
                "rules": [
                    {"id": "r1", "rule": "docs/rule/a.yaml", "paths": ["src/**/*.py"]},
                    {
                        "id": "r2",
                        "rule": "docs/rule/b.yaml",
                        "paths": ["docs/**"],
                        "tools": ["Edit"],
                    },
                ]
            },
            ensure_ascii=False,
        )
    # 索引のエントリが ID のキーを持たない配信元: スキーマとエントリを置き換え、直コミットを許可する
    # project-index は `records` の種類のスキーマから要素のスキーマを取り出し、ID のキーを持つかを判定する
    if not rule_ids:
        files["schemas/rule_index.schema.yaml"] = json.dumps(
            {
                "type": "object",
                "properties": {
                    "rules": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "required": ["rule"],
                            "properties": {"rule": text, "paths": strings, "tools": strings},
                            "additionalProperties": False,
                        },
                    }
                },
            }
        )
        files["rules.yaml"] = json.dumps(
            {
                "rules": [
                    {"rule": "docs/rule/a.yaml", "paths": ["src/**/*.py"]},
                    {"rule": "docs/rule/b.yaml", "paths": ["docs/**"]},
                ]
            }
        )
        kinds.append("rule_index")
    if rule_tags is not None:
        documents.append(
            {
                "id": "rule",
                "paths": ["docs/rule/*.yaml"],
                "schema": "schemas/rule.schema.yaml",
                "metadata": {"tags": "tags[].name", "main_tags": "tags[main].name"},
            }
        )
        files["schemas/rule.schema.yaml"] = _schema(
            ["id", "name"], id=text, name=text, tags={"type": "array"}
        )
        files["docs/rule/r1.yaml"] = json.dumps(
            {"id": "r1-rule", "name": "規約 1", "tags": rule_tags}, ensure_ascii=False
        )
        kinds.append("rule")
    config = {
        "name": source_id,
        "default_ref": "develop",
        "documents": documents,
        "direct_commit": {"branch": "develop", "kinds": kinds},
    }
    return direct_source(
        index,
        source_id,
        files=files,
        config=config,
        write_api_kinds=["note", "terms"] if write_api_kinds is None else write_api_kinds,
        on_conflict=on_conflict,
    )


# 本文の編集を確かめる種類 note のスキーマ（名前・enum・文字列・セクションの x-key の配列・表）
NOTE_BODY_SCHEMA: PlainDict = {
    "type": "object",
    "required": ["id", "title", "summary"],
    "properties": {
        "id": {"type": "string", "title": "ID", "x-hidden": True},
        "title": {"type": "string", "title": "タイトル"},
        "status": {"type": "string", "title": "状態", "enum": ["draft", "current"]},
        "summary": {"type": "string", "title": "概要", "minLength": 1},
        "items": {
            "type": "array",
            "title": "項目",
            "x-heading": "項目",
            "x-shape": "sections",
            "x-key": "id",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string", "title": "ID", "x-hidden": True},
                    "body": {
                        "type": "string",
                        "title": "本文",
                        "contentMediaType": "text/markdown",
                    },
                },
            },
        },
        "rows": {
            "type": "array",
            "title": "置き換え",
            "x-heading": "置き換え",
            "x-shape": "table",
            "items": {
                "type": "object",
                "properties": {
                    "word": {"type": "string", "title": "単語"},
                    "replacement": {"type": "string", "title": "置き換え先"},
                },
            },
        },
    },
}
GUIDE_BODY = "# 案内\n\n1 行目の説明\n"


def note_value(note_id: str, **values: PlainValue) -> PlainDict:
    """種類 note の文書の値（`items` は `i1` の 1 件、`rows` は 2 行）。"""
    return {
        "id": note_id,
        "title": f"メモ {note_id}",
        "status": "draft",
        "summary": "概要",
        "items": [{"id": "i1", "body": "**本文**"}],
        "rows": [
            {"word": "a", "replacement": "b"},
            {"word": "c", "replacement": "d"},
        ],
        **values,
    }


def body_source(
    index: RealIndex,
    *,
    source_id: str = "sample",
    kinds: list[PlainValue] | None = None,
    write_api_kinds: list[str] | None = None,
    extra_documents: list[PlainDict] | None = None,
    extra_files: dict[str, str] | None = None,
    on_conflict: list[str] | None = None,
) -> DirectSource:
    """本文を編集できる種類 note（YAML）・guide（Markdown）と用語集 terms を持つ直コミットの配信元を作る。

    文書 n1・n2（`notes/*.yaml`）と、管理用の YAML `files.yaml` の行が指す `guide.md`。
    """
    text = {"type": "string"}
    documents: list[PlainDict] = [
        {
            "id": "note",
            "paths": ["notes/*.yaml"],
            "alias_type": "doc",
            "schema": "schemas/note.schema.yaml",
        },
        {
            "id": "guide",
            "paths": ["files.yaml"],
            "records": "files",
            "body_file": "path",
            "schema": "schemas/guide.schema.yaml",
        },
        {
            "id": "terms",
            "paths": ["glossary.yaml"],
            "records": "terms",
            "alias_type": "term",
            "schema": "schemas/terms.schema.yaml",
        },
        *(extra_documents or []),
    ]
    files = {
        "schemas/note.schema.yaml": json.dumps(NOTE_BODY_SCHEMA, ensure_ascii=False),
        "schemas/guide.schema.yaml": _schema(["path"], path=text, description=text),
        "schemas/terms.schema.yaml": _schema(["id", "name"], id=text, name=text),
        # 文書の取得の `edit.source` はファイルの本文のため、利用者が記載する YAML のブロックの書式で配置する
        "notes/n1.yaml": dump_yaml(note_value("n1")),
        "notes/n2.yaml": dump_yaml(note_value("n2")),
        # 本文を書き込むと project-index が末尾に改行を付けて書き出すため、元から改行で終える
        "files.yaml": json.dumps(
            {"files": [{"path": "guide.md", "description": "案内"}]}, ensure_ascii=False
        )
        + "\n",
        "guide.md": GUIDE_BODY,
        "glossary.yaml": json.dumps(
            {"terms": [{"id": "source", "name": "配信元"}]}, ensure_ascii=False
        ),
        **(extra_files or {}),
    }
    config = {
        "name": source_id,
        "default_ref": "develop",
        "documents": documents,
        "direct_commit": {
            "branch": "develop",
            "kinds": ["note", "terms", "guide"] if kinds is None else kinds,
        },
    }
    return direct_source(
        index,
        source_id,
        files=files,
        config=config,
        write_api_kinds=["note", "terms", "guide"] if write_api_kinds is None else write_api_kinds,
        on_conflict=on_conflict,
    )


def _config_schema(
    settings: Sequence[tuple[str, str]], overrides: Sequence[tuple[str, str]]
) -> str:
    """設定の設計書の種類のスキーマを、列のキーと名前の並びから作る。"""

    def table(title: str, columns: Sequence[tuple[str, str]]) -> PlainDict:
        return {
            "type": "array",
            "title": title,
            "x-heading": title,
            "x-shape": "table",
            "items": {
                "type": "object",
                "properties": {
                    key: {"type": "boolean" if key == "secret" else "string", "title": name}
                    for key, name in columns
                },
            },
        }

    schema: PlainDict = {
        "type": "object",
        "title": "設定",
        "x-kind": "config",
        "required": ["id", "title"],
        "properties": {
            "id": {"type": "string", "title": "ID"},
            "title": {"type": "string", "title": "タイトル"},
            "settings": {**table("キー一覧", settings), "x-key": "key"},
            "overrides": table("環境ごとの差分", overrides),
        },
    }
    return json.dumps(schema, ensure_ascii=False)


# 設定ファイルのパス → 中身。設定の設計書が指し、配信の範囲の外に配置する
CONFIG_FILES = {
    "config/defaults.yaml": (
        "server:\n"
        "  port: 8080\n"
        "  debug: false\n"
        "  prefix: ''\n"
        "  proxy: null\n"
        "  hosts: []\n"
        "  origins: [a.example, b.example]\n"
        "  pattern: 'a|b *c*'\n"
        "  timeout: 45\n"
        "auth:\n"
        "  token: dummy-secret\n"
        "  preview_token: dummy-preview-secret\n"
        "notifies:\n"
        "  - webhook_url: dummy-webhook\n"
    ),
    "config/defaults.json": '{"limit": {"count": 20}}\n',
    "config/defaults.toml": "[retry]\nmax = 3\n",
    "config/settings.prod.yaml": "server:\n  port: 9090\nauth:\n  token: dummy-secret\n",
    "config/broken.yaml": "server:\n\tport: 1\n",
}


def config_source(index: RealIndex, documents: dict[str, PlainMapping]) -> DirectSource:
    """設定の設計書（文書の ID → 値）と設定ファイル `CONFIG_FILES` を持つ直コミットの配信元 sample を作る。

    ID が `old-` で始まる文書は、`default`・`value` を定義するスキーマの種類にする。
    """
    old_kind: PlainDict = {
        "id": "old_config",
        "paths": ["configs/old-*.yaml"],
        "schema": "schemas/old_config.schema.yaml",
    }
    new_kind: PlainDict = {
        "id": "config",
        "paths": ["configs/c*.yaml"],
        "schema": "schemas/config.schema.yaml",
    }
    kinds: list[PlainValue] = ["note", "config", "old_config"]
    return body_source(
        index,
        kinds=kinds,
        write_api_kinds=["note", "config", "old_config"],
        extra_documents=[new_kind, old_kind],
        extra_files={
            # `design-schemas/v17.0.0` と同じ順（`default`・`value` を定義しない）
            "schemas/config.schema.yaml": _config_schema(
                [
                    ("key", "キー"),
                    ("file", "ファイル"),
                    ("description", "説明"),
                    ("secret", "秘密"),
                ],
                [("file", "ファイル"), ("key", "キー"), ("description", "説明")],
            ),
            # `design-schemas/v14.4.0` と同じ順
            "schemas/old_config.schema.yaml": _config_schema(
                [
                    ("key", "キー"),
                    ("file", "ファイル"),
                    ("default", "既定値"),
                    ("description", "説明"),
                    ("secret", "秘密"),
                ],
                [
                    ("file", "ファイル"),
                    ("key", "キー"),
                    ("value", "値"),
                    ("description", "説明"),
                ],
            ),
            **CONFIG_FILES,
            **{f"configs/{doc_id}.yaml": dump_yaml(value) for doc_id, value in documents.items()},
        },
    )


def table_rows(markdown: str, heading: str) -> list[list[str]]:
    """見出しの直後の表を、見出し行を先頭にしたセルの並びにする（表のセルの `\\|` は区切りにしない）。"""
    section = markdown.split(f"## {heading}\n", 1)[1].split("\n## ", 1)[0]
    lines = [line for line in section.splitlines() if line.startswith("|")]
    rows = [[cell.strip() for cell in re.split(r"(?<!\\)\|", line)[1:-1]] for line in lines]
    # 2 行目は見出し行との区切り
    return [rows[0], *rows[2:]]
