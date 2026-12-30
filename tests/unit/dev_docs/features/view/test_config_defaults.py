from __future__ import annotations

import asyncio
import copy
import logging
from collections.abc import Callable
from datetime import UTC, date, datetime, time
from typing import cast

import httpx
import pytest

from dev_docs.features.view.config_defaults import (
    ConfigFileSyntaxError,
    add_config_defaults,
    find_default,
    list_config_files,
    load_config_file,
    with_config_defaults,
)
from dev_docs.integrations.project_index.client import ProjectIndexClient
from dev_docs.integrations.project_index.types import (
    DocumentDetail,
    DocumentRow,
    IndexedDocument,
    SourceView,
)
from dev_docs.shared.errors import ProjectIndexResponseError, ProjectIndexUnreachableError
from dev_docs.shared.plain_value import PlainDict, PlainMapping, PlainValue, mapping_of, mappings_of

from ...conftest import FakeIndex, config_json, problem_json

REF = "c0ffee1"


def _items(*keys: str) -> PlainDict:
    """キーを並べた配列の要素のスキーマを作る。"""
    return {"type": "array", "items": {"type": "object", "properties": {key: {} for key in keys}}}


# `design-schemas/v17.0.0` と同じ順のスキーマ
CONFIG_SCHEMA: PlainDict = {
    "x-kind": "config",
    "properties": {
        "title": {"type": "string"},
        "settings": _items("key", "title", "file", "type", "required", "description", "secret"),
        "overrides": _items("file", "key", "description"),
    },
}


def _setting(key: str, file: str = "config/a.yaml", **extra: PlainValue) -> PlainDict:
    """キー一覧の行を作る。"""
    return {"key": key, "file": file, "description": "説明", **extra}


def _view(schema: PlainDict = CONFIG_SCHEMA, converter: str | None = None) -> SourceView:
    """種類 config の行を持つ配信元の表示の設定を作る。"""
    row = DocumentRow(id="config", paths=["docs/*.yaml"], schema=schema, converter=converter)
    return SourceView(
        id="sample", git=True, default_ref="develop", documents=[row], diff_ignore_keys=[]
    )


def _detail(
    make_document: Callable[..., IndexedDocument], data: PlainMapping, kind: str = "config"
) -> DocumentDetail:
    """設定の設計書の文書の詳細を作る。"""
    return DocumentDetail(document=make_document(id="c1", kind=kind, data=dict(data)))


def _with(
    client: ProjectIndexClient, view: SourceView, detail: DocumentDetail, ref: str | None = None
) -> tuple[SourceView, DocumentDetail]:
    """設定ファイルの既定値の追加を実行する。"""
    return asyncio.run(with_config_defaults(client, view, detail, ref=ref))


def _values(detail: DocumentDetail, table: str, key: str) -> list[PlainValue]:
    """文書の詳細の配列から、列の値を並べる（無い行は `None`）。"""
    assert detail.document is not None
    return [row.get(key) for row in mappings_of(detail.document.data.get(table))]


def _column_keys(schema: PlainMapping, table: str) -> list[str]:
    """配列の要素のスキーマのキーを並べる。"""
    properties = mapping_of(schema.get("properties"))
    items = mapping_of(mapping_of(properties.get(table)).get("items"))
    return list(mapping_of(items.get("properties")))


def _column(schema: PlainMapping, table: str, key: str) -> PlainValue:
    """配列の要素のスキーマから、列の定義を取り出す。"""
    properties = mapping_of(schema.get("properties"))
    items = mapping_of(mapping_of(properties.get(table)).get("items"))
    return mapping_of(items.get("properties")).get(key)


def test_with_config_defaults(
    fake_index: FakeIndex,
    make_client: Callable[..., ProjectIndexClient],
    make_document: Callable[..., IndexedDocument],
) -> None:
    """複数の設定ファイルの値を加える（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json("sample")
    fake_index.files = {
        ("sample", "config/a.yaml", REF): (b"port: 8080\nhost: localhost\n", "text/plain"),
        ("sample", "config/b.toml", REF): (b"[server]\nworkers = 4\n", "text/plain"),
        ("sample", "config/prod.yaml", REF): (b"port: 80\n", "text/plain"),
    }
    data: PlainDict = {
        "settings": [
            _setting("port"),
            _setting("host"),
            _setting("server.workers", "config/b.toml"),
        ],
        "overrides": [{"file": "config/prod.yaml", "key": "port"}],
    }
    view, detail = _view(), _detail(make_document, data)
    before = copy.deepcopy((view, detail))
    # 実行
    _, shown = _with(make_client(), view, detail, REF)
    # 検証
    assert _values(shown, "settings", "default") == ["8080", "localhost", "4"]
    assert _values(shown, "overrides", "value") == ["80"]
    assert sorted(request.url.path for request in fake_index.requests) == [
        "/sources/sample/files/config/a.yaml",
        "/sources/sample/files/config/b.toml",
        "/sources/sample/files/config/prod.yaml",
    ]
    assert {request.url.params.get("ref") for request in fake_index.requests} == {REF}
    assert (view, detail) == before


@pytest.mark.parametrize(
    ("view", "kind", "data"),
    [
        pytest.param(
            _view({**CONFIG_SCHEMA, "x-kind": "rule"}),
            "config",
            {"settings": [_setting("port")]},
            id="other_kind",
        ),
        pytest.param(
            _view(converter="conv"), "config", {"settings": [_setting("port")]}, id="converter"
        ),
        pytest.param(_view(), "unknown", {"settings": [_setting("port")]}, id="no_row"),
        pytest.param(_view(), "config", {"settings": [_setting("port", "環境変数")]}, id="no_file"),
        pytest.param(_view(), "config", None, id="no_document"),
    ],
)
def test_with_config_defaults_when_not_target(
    fake_index: FakeIndex,
    make_client: Callable[..., ProjectIndexClient],
    make_document: Callable[..., IndexedDocument],
    view: SourceView,
    kind: str,
    data: PlainDict | None,
) -> None:
    """対象でない文書（正常系）。"""
    # 準備
    detail = (
        DocumentDetail(document=None) if data is None else _detail(make_document, data, kind=kind)
    )
    # 実行
    shown_view, shown = _with(make_client(), view, detail)
    # 検証
    assert shown_view is view
    assert shown is detail
    assert fake_index.requests == []


def test_with_config_defaults_when_concurrent(
    make_document: Callable[..., IndexedDocument],
) -> None:
    """設定ファイルを同時に取得する（正常系）。"""
    # 準備
    arrived: list[str] = []
    gate = asyncio.Event()

    async def handle(request: httpx.Request) -> httpx.Response:
        arrived.append(request.url.path)
        if len(arrived) == 10:
            gate.set()
        await gate.wait()
        return httpx.Response(200, content=b"port: 8080\n")

    client = ProjectIndexClient(
        "http://127.0.0.1:8786",
        timeout=5,
        write_timeout=90,
        close_timeout=10,
        transport=httpx.MockTransport(handle),
    )
    data: PlainDict = {"settings": [_setting("port", f"config/{n}.yaml") for n in range(10)]}
    # 実行
    _, shown = _with(client, _view(), _detail(make_document, data))
    # 検証
    assert _values(shown, "settings", "default") == ["8080"] * 10


def test_with_config_defaults_when_file_missing(
    fake_index: FakeIndex,
    make_client: Callable[..., ProjectIndexClient],
    make_document: Callable[..., IndexedDocument],
    caplog: pytest.LogCaptureFixture,
) -> None:
    """無いファイル（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json("sample")
    fake_index.files["sample", "config/a.yaml", None] = (b"port: 8080\n", "text/plain")
    data: PlainDict = {"settings": [_setting("port", "config/none.yaml"), _setting("port")]}
    # 実行
    with caplog.at_level(logging.WARNING):
        _, shown = _with(make_client(), _view(), _detail(make_document, data))
    # 検証
    assert _values(shown, "settings", "default") == [None, "8080"]
    assert caplog.records == []


def test_with_config_defaults_when_file_unusable(
    fake_index: FakeIndex,
    make_client: Callable[..., ProjectIndexClient],
    make_document: Callable[..., IndexedDocument],
    caplog: pytest.LogCaptureFixture,
) -> None:
    """使用できないファイルのログ（正常系）。"""
    # 準備
    fake_index.configs["sample"] = config_json("sample")
    fake_index.responses["GET", "/sources/sample/files/config/large.yaml"] = (
        422,
        problem_json(
            422, "FileTooLargeError", path="config/large.yaml", limitBytes=1024, sizeBytes=2048
        ),
    )
    fake_index.responses["GET", "/sources/sample/files/config/route.yaml"] = (
        404,
        problem_json(404, "HttpError", "Not Found"),
    )
    fake_index.files["sample", "config/broken.yaml", None] = (
        b"port: 1\nport: dummy-secret\n",
        "text/plain",
    )
    files = ["config/large.yaml", "config/route.yaml", "config/broken.yaml"]
    data: PlainDict = {"settings": [_setting("port", file) for file in files]}
    # 実行
    with caplog.at_level(logging.WARNING):
        _, shown = _with(make_client(), _view(), _detail(make_document, data))
    # 検証
    assert _values(shown, "settings", "default") == [None, None, None]
    messages = sorted(record.getMessage() for record in caplog.records)
    assert messages == [
        "設定ファイルを使用できません（sample・config/broken.yaml）: 構文の誤り（2 行 1 列）",
        "設定ファイルを使用できません（sample・config/large.yaml）: 大きさの上限の超過",
        "設定ファイルを使用できません（sample・config/route.yaml）: ファイルの取得の経路が無い",
    ]
    assert "dummy-secret" not in caplog.text


def test_with_config_defaults_when_unreachable(
    fake_index: FakeIndex,
    make_client: Callable[..., ProjectIndexClient],
    make_document: Callable[..., IndexedDocument],
) -> None:
    """project-index につながらない（異常系）。"""
    # 準備
    fake_index.refused = True
    detail = _detail(make_document, {"settings": [_setting("port")]})
    # 実行・検証
    with pytest.raises(ProjectIndexUnreachableError, match="refused"):
        _with(make_client(), _view(), detail)


def test_with_config_defaults_when_server_error(
    fake_index: FakeIndex,
    make_client: Callable[..., ProjectIndexClient],
    make_document: Callable[..., IndexedDocument],
) -> None:
    """project-index の 5xx（異常系）。"""
    # 準備
    fake_index.responses["GET", "/sources/sample/files/config/a.yaml"] = (500, "boom")
    detail = _detail(make_document, {"settings": [_setting("port")]})
    # 実行・検証
    with pytest.raises(ProjectIndexResponseError, match="500"):
        _with(make_client(), _view(), detail)


def test_list_config_files() -> None:
    """重複を除いて記載の順に並べる（正常系）。"""
    # 準備
    data: PlainDict = {
        "settings": [
            _setting("a", "config/b.yaml"),
            _setting("b", "config/a.json"),
            _setting("c", "config/b.yaml"),
        ],
        "overrides": [
            {"file": "config/prod.toml", "key": "a"},
            {"file": "config/a.json", "key": "a"},
        ],
    }
    # 実行
    files = list_config_files(data)
    # 検証
    assert files == ["config/b.yaml", "config/a.json", "config/prod.toml"]


@pytest.mark.parametrize(
    "row",
    [
        pytest.param(_setting("a", "../a.yaml"), id="parent"),
        pytest.param(_setting("a", "config/../a.yaml"), id="parent_inside"),
        pytest.param(_setting("a", "./a.yaml"), id="current"),
        pytest.param(_setting("a", "/etc/a.yaml"), id="absolute"),
        pytest.param(_setting("a", "config//a.yaml"), id="empty_segment"),
        pytest.param(_setting("a", "環境変数"), id="not_path"),
        pytest.param(_setting("a", ".env"), id="dotenv"),
        pytest.param(_setting("a", "src/config.py"), id="other_suffix"),
        pytest.param({"key": "a"}, id="no_file"),
    ],
)
def test_list_config_files_when_path_invalid(row: PlainDict) -> None:
    """取得しないパス（正常系）。"""
    # 準備
    data: PlainDict = {"settings": [row]}
    # 実行
    files = list_config_files(data)
    # 検証
    assert files == []


def test_list_config_files_when_row_excluded() -> None:
    """既定値を加えない行（正常系）。"""
    # 準備
    data: PlainDict = {
        "settings": [
            _setting("a", "config/1.yaml", default="x"),
            _setting("items[].name", "config/2.yaml"),
            _setting("auth.token", "config/3.yaml", secret=True),
            _setting("keys[]", "config/4.yaml", secret=True),
            _setting("keys[].value", "config/5.yaml"),
        ],
        "overrides": [
            {"file": "config/6.yaml", "key": "auth.token"},
            {"file": "config/7.yaml", "key": "a", "value": "x"},
        ],
    }
    # 実行
    files = list_config_files(data)
    # 検証
    assert files == []


def test_list_config_files_when_similar_to_secret() -> None:
    """秘密のキーと先頭の文字列のみが同じキー（正常系）。"""
    # 準備
    data: PlainDict = {
        "settings": [
            _setting("auth.token", "config/secret.yaml", secret=True),
            _setting("auth.token_ttl", "config/a.yaml"),
        ]
    }
    # 実行
    files = list_config_files(data)
    # 検証
    assert files == ["config/a.yaml"]


@pytest.mark.parametrize(
    ("path", "content"),
    [
        pytest.param("a.yaml", b"\xef\xbb\xbfserver:\n  port: 8080\n", id="yaml_bom"),
        pytest.param("a.yml", b"server:\n  port: 8080\n", id="yml"),
        pytest.param("a.json", b'{"server": {"port": 8080}}', id="json"),
        pytest.param("a.toml", b"[server]\nport = 8080\n", id="toml"),
    ],
)
def test_load_config_file(path: str, content: bytes) -> None:
    """形式ごとの読み込み（正常系）。"""
    # 実行
    values = load_config_file(content, path)
    # 検証
    assert values == {"server": {"port": 8080}}


@pytest.mark.parametrize(
    ("path", "content"),
    [
        pytest.param("a.yaml", b"", id="empty"),
        pytest.param("a.yaml", b"- 1\n", id="yaml_list"),
        pytest.param("a.json", b"[1]", id="json_list"),
    ],
)
def test_load_config_file_when_not_mapping(path: str, content: bytes) -> None:
    """最上位が辞書でない（正常系）。"""
    # 実行
    values = load_config_file(content, path)
    # 検証
    assert values == {}


@pytest.mark.parametrize(
    ("path", "content"),
    [
        pytest.param("a.yaml", b"a: 1\na: dummy-secret\n", id="yaml"),
        pytest.param("a.json", b'{"a": 1,\n"b": dummy-secret}', id="json"),
        pytest.param("a.toml", b'a = 1\na = "dummy-secret"\n', id="toml"),
    ],
)
def test_load_config_file_when_syntax_error(path: str, content: bytes) -> None:
    """位置が分かる構文の誤り（異常系）。"""
    # 実行
    with pytest.raises(ConfigFileSyntaxError, match="2 行") as caught:
        load_config_file(content, path)
    # 検証
    assert caught.value.line == 2
    assert "dummy-secret" not in str(caught.value)
    assert caught.value.__suppress_context__ is True


@pytest.mark.parametrize(
    "content",
    [
        pytest.param(b"a: \xff\xfe\n", id="not_utf8"),
        pytest.param(b"a: 2026-13-45\n", id="invalid_date"),
        pytest.param(b"a: \x07\n", id="control_character"),
        pytest.param(b"[" * 3000, id="too_deep"),
    ],
)
def test_load_config_file_when_position_unknown(content: bytes) -> None:
    """位置が分からない失敗（異常系）。"""
    # 実行・検証
    with pytest.raises(ConfigFileSyntaxError, match=r"^構文の誤り$"):
        load_config_file(content, "a.yaml")


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        pytest.param(8080, "8080", id="int"),
        pytest.param(0.5, "0.5", id="float"),
        pytest.param(1e-05, "0.00001", id="small_float"),
        pytest.param(1e16, "10000000000000000", id="large_float"),
        pytest.param(True, "true", id="true"),
        pytest.param(False, "false", id="false"),
        pytest.param(None, "null", id="none"),
        pytest.param("", '""', id="empty_string"),
        pytest.param([], "[]", id="empty_list"),
        pytest.param({}, "{}", id="empty_mapping"),
        pytest.param(date(2026, 1, 2), "2026-01-02", id="date"),
        pytest.param(
            datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC), "2026-01-02T03:04:05+00:00", id="datetime"
        ),
        pytest.param(time(7, 32), "07:32:00", id="time"),
        pytest.param("a|b", "a|b", id="string"),
    ],
)
def test_find_default(value: object, expected: str) -> None:
    """値ごとの文字列（正常系）。"""
    # 準備
    values = {"server": {"key": cast("PlainValue", value)}}
    # 実行
    default = find_default(values, "server.key")
    # 検証
    assert default == expected


@pytest.mark.parametrize("key", ["origins", "origins[]"])
def test_find_default_when_list(key: str) -> None:
    """配列（正常系）。"""
    # 準備
    values: PlainDict = {"origins": ["a", 1, True, None, ""]}
    # 実行
    default = find_default(values, key)
    # 検証
    assert default == ["a", "1", "true", "null", '""']


def _recursive() -> list[PlainValue]:
    """自身を要素に含む配列を作る。"""
    items: list[PlainValue] = []
    items.append(items)
    return items


@pytest.mark.parametrize(
    ("value", "key"),
    [
        pytest.param("x", "other", id="missing"),
        pytest.param("x", "key.child", id="child_of_string"),
        pytest.param({"a": 1}, "key", id="mapping"),
        pytest.param([{"a": 1}], "key", id="list_of_mapping"),
        pytest.param([[1]], "key", id="list_of_list"),
        pytest.param(_recursive(), "key", id="recursive"),
        pytest.param(b"x", "key", id="bytes"),
    ],
)
def test_find_default_when_unavailable(value: object, key: str) -> None:
    """取得できない値（正常系）。"""
    # 準備
    values = {"key": cast("PlainValue", value)}
    # 実行
    default = find_default(values, key)
    # 検証
    assert default is None


def test_add_config_defaults() -> None:
    """値と列の定義を加える（正常系）。"""
    # 準備
    data: PlainDict = {
        "settings": [_setting("port"), _setting("none")],
        "overrides": [
            {"file": "config/a.yaml", "key": "port"},
            {"file": "config/a.yaml", "key": "none"},
        ],
    }
    before = copy.deepcopy((data, CONFIG_SCHEMA))
    # 実行
    shown, schema = add_config_defaults(data, CONFIG_SCHEMA, {"config/a.yaml": {"port": 80}})
    # 検証
    assert shown == {
        "settings": [{**_setting("port"), "default": "80"}, _setting("none")],
        "overrides": [
            {"file": "config/a.yaml", "key": "port", "value": "80"},
            {"file": "config/a.yaml", "key": "none"},
        ],
    }
    assert _column_keys(schema, "settings") == [
        "key",
        "title",
        "file",
        "type",
        "required",
        "default",
        "description",
        "secret",
    ]
    assert _column_keys(schema, "overrides") == ["file", "key", "value", "description"]
    assert _column(schema, "settings", "default") == {"title": "既定値", "type": "string"}
    assert _column(schema, "overrides", "value") == {"title": "値", "type": "string"}
    assert (data, CONFIG_SCHEMA) == before


def test_add_config_defaults_when_in_document() -> None:
    """設計書の値を優先する（正常系）。"""
    # 準備
    schema: PlainDict = {
        "x-kind": "config",
        "properties": {
            "settings": _items("key", "file", "default", "description"),
            "overrides": _items("file", "key", "value"),
        },
    }
    data: PlainDict = {
        "settings": [
            _setting("port", default=""),
            _setting("port", default="設計書"),
            _setting("port"),
        ],
        "overrides": [{"file": "config/a.yaml", "key": "port", "value": "設計書"}],
    }
    # 実行
    shown, shown_schema = add_config_defaults(data, schema, {"config/a.yaml": {"port": 80}})
    # 検証
    assert [row.get("default") for row in mappings_of(shown["settings"])] == ["", "設計書", "80"]
    assert [row.get("value") for row in mappings_of(shown["overrides"])] == ["設計書"]
    assert shown_schema == schema


def test_add_config_defaults_when_secret() -> None:
    """秘密の値を加えない（正常系）。"""
    # 準備
    data: PlainDict = {
        "settings": [_setting("auth"), _setting("auth.token", secret=True)],
        "overrides": [{"file": "config/a.yaml", "key": "auth.token"}],
    }
    files: dict[str, PlainMapping] = {"config/a.yaml": {"auth": {"token": "dummy-secret"}}}
    # 実行
    shown, _ = add_config_defaults(data, CONFIG_SCHEMA, files)
    # 検証
    assert shown == data
    assert "dummy-secret" not in str(shown)
