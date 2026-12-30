from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import pytest

from dev_docs.features.settings.query import (
    config_path,
    listen_port,
    load_terminal_config,
    load_terminal_defaults,
    state_dir_path,
    validate_terminal_config,
    xdg_base_dir,
)
from dev_docs.features.settings.types import TerminalConfig, TerminalConfigInvalidError
from dev_docs.shared.plain_value import PlainDict, PlainValue

from ...conftest import DEFAULT_TIMEOUTS


def test_config_path() -> None:
    """環境変数の値（正常系）。"""
    # 準備
    env = {"DEV_DOCS_CONFIG": "/tmp/x/settings.yaml"}
    # 実行
    result = config_path(env)
    # 検証
    assert result == Path("/tmp/x/settings.yaml")


def test_config_path_when_unset(monkeypatch: pytest.MonkeyPatch) -> None:
    """環境変数が無い（正常系）。"""
    # 準備
    monkeypatch.setenv("HOME", "/home/u")
    env = {"HOME": "/home/u"}
    # 実行
    result = config_path(env)
    # 検証
    assert result == Path("/home/u/.config/dev-docs/settings.yaml")


def test_config_path_when_xdg_config_home_set() -> None:
    """XDG_CONFIG_HOME の下（正常系）。"""
    # 準備
    env = {"XDG_CONFIG_HOME": "/tmp/c"}
    # 実行
    result = config_path(env)
    # 検証
    assert result == Path("/tmp/c/dev-docs/settings.yaml")


def test_xdg_base_dir() -> None:
    """絶対パスの値（正常系）。"""
    # 準備
    env = {"XDG_STATE_HOME": "/tmp/s"}
    # 実行
    result = xdg_base_dir(env, "XDG_STATE_HOME", "~/.local/state")
    # 検証
    assert result == Path("/tmp/s")


@pytest.mark.parametrize("env", [{}, {"XDG_STATE_HOME": ""}, {"XDG_STATE_HOME": "rel"}])
def test_xdg_base_dir_when_unset_or_relative(
    env: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """未設定・空の文字列・相対パスは既定（正常系）。"""
    # 準備
    monkeypatch.setenv("HOME", "/home/u")
    # 実行
    result = xdg_base_dir(env, "XDG_STATE_HOME", "~/.local/state")
    # 検証
    assert result == Path("/home/u/.local/state")


def test_state_dir_path() -> None:
    """環境変数が端末の設定より優先（正常系）。"""
    # 準備
    env = {"DEV_DOCS_STATE_DIR": "/tmp/b", "XDG_STATE_HOME": "/tmp/c"}
    # 実行
    result = state_dir_path("/tmp/a", env)
    # 検証
    assert result == Path("/tmp/b")


def test_state_dir_path_when_config_value() -> None:
    """端末の設定の値（正常系）。"""
    # 準備
    env = {"XDG_STATE_HOME": "/tmp/c"}
    # 実行
    result = state_dir_path("/tmp/a", env)
    # 検証
    assert result == Path("/tmp/a")


def test_state_dir_path_when_xdg_state_home_set() -> None:
    """XDG_STATE_HOME の下（正常系）。"""
    # 準備
    env = {"XDG_STATE_HOME": "/tmp/c"}
    # 実行
    result = state_dir_path(None, env)
    # 検証
    assert result == Path("/tmp/c/dev-docs")


def test_state_dir_path_when_unset(monkeypatch: pytest.MonkeyPatch) -> None:
    """どれも無い（正常系）。"""
    # 準備
    monkeypatch.setenv("HOME", "/home/u")
    # 実行
    result = state_dir_path(None, {})
    # 検証
    assert result == Path("/home/u/.local/state/dev-docs")


DEFAULTS_YAML = """\
port: 9001
bind: 127.0.0.2
project_index: http://127.0.0.1:9002
timeouts:
  project_index:
    read_sec: 21
    write_sec: 22
    close_sec: 26
  document:
    fetch_sec: 23
  update:
    command_sec: 24
  screen:
    mdmark_sec: 25
"""


@pytest.fixture
def defaults_file(tmp_path: Path) -> Path:
    """既定値のファイルを一時フォルダに書き込み、そのパスを返却する。"""
    path = tmp_path / "defaults.yaml"
    path.write_text(DEFAULTS_YAML, encoding="utf-8")
    return path


def test_load_terminal_defaults(defaults_file: Path) -> None:
    """既定値のファイルの値を読み込む（正常系）。"""
    # 実行
    result = load_terminal_defaults(defaults_file)
    # 検証
    assert result.model_dump() == {
        "port": 9001,
        "bind": "127.0.0.2",
        "project_index": "http://127.0.0.1:9002",
        "timeouts": {
            "project_index": {"read_sec": 21.0, "write_sec": 22.0, "close_sec": 26.0},
            "document": {"fetch_sec": 23.0},
            "update": {"command_sec": 24.0},
            "screen": {"mdmark_sec": 25.0},
        },
    }


def test_load_terminal_defaults_when_missing(tmp_path: Path) -> None:
    """既定値のファイルが無い（異常系）。"""
    # 準備
    path = tmp_path / "none.yaml"
    # 実行・検証
    with pytest.raises(TerminalConfigInvalidError) as exc_info:
        load_terminal_defaults(path)
    assert exc_info.value.file == path
    assert str(path) in exc_info.value.message


@pytest.mark.parametrize(
    ("old", "new", "paths"),
    [
        pytest.param("port: 9001", "port: [", ["$"], id="yaml-broken"),
        pytest.param("port: 9001\n", "", ["port"], id="key-missing"),
        pytest.param("    write_sec: 22\n", "", ["timeouts.project_index.write_sec"], id="nested"),
        pytest.param("port: 9001", "port: abc", ["port"], id="type"),
        pytest.param("read_sec: 21", "read_sec: 9", ["timeouts.project_index.read_sec"], id="low"),
        pytest.param("port: 9001", "port: 9001\nclone: /x", ["clone"], id="unknown-key"),
        pytest.param(
            "    mdmark_sec: 25",
            "    mdmark_sec: 25\n    api_sec: 90",
            ["timeouts.screen.api_sec"],
            id="calculated-key",
        ),
        pytest.param(DEFAULTS_YAML, "", ["port", "bind", "project_index", "timeouts"], id="empty"),
    ],
)
def test_load_terminal_defaults_when_invalid(
    defaults_file: Path, old: str, new: str, paths: list[str]
) -> None:
    """既定値のファイルが YAML として読み込めないか、スキーマに違反する（異常系）。"""
    # 準備
    defaults_file.write_text(DEFAULTS_YAML.replace(old, new), encoding="utf-8")
    # 実行・検証
    with pytest.raises(TerminalConfigInvalidError) as exc_info:
        load_terminal_defaults(defaults_file)
    assert exc_info.value.file == defaults_file
    assert [violation.path for violation in exc_info.value.violations] == paths


def _write(tmp_path: Path, text: str) -> Path:
    """端末の設定をファイルに書き込み、そのパスを返却する。"""
    path = tmp_path / "settings.yaml"
    path.write_text(text, encoding="utf-8")
    return path


@pytest.fixture
def write_optional(tmp_path: Path) -> Callable[[str, str | None], Path]:
    """名前と中身を受けてファイルを書き込み、そのパスを返却する関数を返却する（中身が None なら書き込まない）。"""

    def _write_optional(name: str, text: str | None) -> Path:
        path = tmp_path / name
        if text is not None:
            path.write_text(text, encoding="utf-8")
        return path

    return _write_optional


def test_load_terminal_config(tmp_path: Path, defaults_file: Path) -> None:
    """既定値のファイルの値を埋める（正常系）。"""
    # 準備
    path = _write(tmp_path, 'version: "2"\nclone: /tmp/clone\n')
    version_file = tmp_path / "mdmark-version.ini"
    version_file.write_text("v0.16.0\n", encoding="utf-8")
    # 実行
    result = load_terminal_config(path, version_file=version_file, defaults_file=defaults_file)
    # 検証
    assert result.port == 9001
    assert result.bind == "127.0.0.2"
    assert result.project_index == "http://127.0.0.1:9002"
    assert result.timeouts.model_dump() == {
        "project_index": {"read_sec": 21.0, "write_sec": 22.0, "close_sec": 26.0},
        "document": {"fetch_sec": 23.0},
        "update": {"command_sec": 24.0},
        "shutdown": {"wait_sec": 83.0},
        "screen": {"api_sec": 83.0, "mdmark_sec": 25.0},
    }
    assert result.leftover_sources == []
    assert result.log_dir == result.state_dir / "logs"
    assert result.mdmark_version == "v0.16.0"


def test_load_terminal_config_when_values_given(tmp_path: Path, defaults_file: Path) -> None:
    """端末の設定の値が既定値より優先（正常系）。"""
    # 準備
    path = _write(
        tmp_path,
        'version: "2"\nclone: /tmp/clone\nport: 9100\nbind: 127.0.0.3\n'
        "project_index: http://127.0.0.1:9200\n"
        "timeouts:\n  project_index:\n    read_sec: 30\n",
    )
    # 実行
    result = load_terminal_config(path, defaults_file=defaults_file)
    # 検証
    assert result.port == 9100
    assert result.bind == "127.0.0.3"
    assert result.project_index == "http://127.0.0.1:9200"
    assert result.timeouts.project_index.read_sec == 30
    assert result.timeouts.project_index.write_sec == 22


def test_load_terminal_config_when_defaults_invalid(tmp_path: Path) -> None:
    """既定値のファイルを読み込めない（異常系）。"""
    # 準備
    path = _write(tmp_path, 'version: "2"\nclone: /tmp/clone\n')
    missing = tmp_path / "none.yaml"
    # 実行・検証
    with pytest.raises(TerminalConfigInvalidError) as exc_info:
        load_terminal_config(path, defaults_file=missing)
    assert exc_info.value.file == missing


def test_load_terminal_config_when_mdmark_version(tmp_path: Path) -> None:
    """記載した mdmark のバージョンを読む（正常系）。"""
    # 準備
    path = _write(tmp_path, 'version: "2"\nclone: /tmp/clone\nmdmark_version: v0.13.0\n')
    # 実行
    result = load_terminal_config(path, version_file=tmp_path / "none.ini")
    # 検証
    assert result.mdmark_version == "v0.13.0"


def test_load_terminal_config_when_state_dir_env_set(tmp_path: Path) -> None:
    """状態の配置先を環境変数で決める（正常系）。"""
    # 準備
    path = _write(tmp_path, 'version: "2"\nclone: /tmp/clone\nstate_dir: /tmp/a\n')
    env = {"DEV_DOCS_STATE_DIR": "/tmp/b"}
    # 実行
    result = load_terminal_config(path, env=env)
    # 検証
    assert result.state_dir == Path("/tmp/b")
    assert result.log_dir == Path("/tmp/b/logs")


def test_load_terminal_config_when_missing(tmp_path: Path) -> None:
    """ファイルが無い（異常系）。"""
    # 準備
    path = tmp_path / "none.yaml"
    # 実行・検証
    with pytest.raises(TerminalConfigInvalidError) as exc_info:
        load_terminal_config(path)
    assert str(path) in exc_info.value.message


def test_load_terminal_config_when_yaml_broken(tmp_path: Path) -> None:
    """YAML として読み込めない（異常系）。"""
    # 準備
    path = _write(tmp_path, "sources: [\n")
    # 実行・検証
    with pytest.raises(TerminalConfigInvalidError) as exc_info:
        load_terminal_config(path)
    assert len(exc_info.value.violations) == 1
    assert exc_info.value.violations[0].rule.count(":") >= 1


def test_load_terminal_config_when_schema_invalid(tmp_path: Path) -> None:
    """違反を全て集める（異常系）。"""
    # 準備
    path = _write(
        tmp_path, 'version: "2"\nclone: /tmp/clone\nport: abc\nproject_index: 127.0.0.1:8786\n'
    )
    # 実行・検証
    with pytest.raises(TerminalConfigInvalidError) as exc_info:
        load_terminal_config(path)
    assert sorted(v.path for v in exc_info.value.violations) == ["port", "project_index"]


@pytest.mark.parametrize(
    "text", [pytest.param(None, id="missing"), pytest.param("develop\n", id="not-tag")]
)
def test_load_terminal_config_when_version_file_invalid(
    write_optional: Callable[[str, str | None], Path], tmp_path: Path, text: str | None
) -> None:
    """準拠バージョンのタグを読み込めない（異常系）。"""
    # 準備
    path = _write(tmp_path, 'version: "2"\nclone: /tmp/clone\n')
    version_file = write_optional("mdmark-version.ini", text)
    # 実行・検証
    with pytest.raises(TerminalConfigInvalidError) as exc_info:
        load_terminal_config(path, version_file=version_file)
    assert exc_info.value.file == version_file
    assert [v.path for v in exc_info.value.violations] == ["1 行目"]


def test_load_terminal_config_when_leftover_sources(tmp_path: Path) -> None:
    """前のバージョンから残った sources（正常系）。"""
    # 準備
    path = _write(
        tmp_path,
        'version: "2"\nclone: /tmp/clone\nsources:\n'
        "  - id: sample\n    config: /s/project-index.yaml\n"
        "  - config: /x/project-index.yaml\n",
    )
    # 実行
    result = load_terminal_config(path)
    # 検証
    assert result.leftover_sources == ["sample", "/x/project-index.yaml"]


def _valid_settings() -> PlainDict:
    """必須のキーだけを持つ端末の設定の値を返却する。"""
    return {"version": "2", "clone": "/tmp/clone"}


def test_validate_terminal_config() -> None:
    """違反が無い（正常系）。"""
    # 準備
    value = _valid_settings()
    # 実行
    result = validate_terminal_config(value, defaults=DEFAULT_TIMEOUTS)
    # 検証
    assert result == []


def test_validate_terminal_config_when_newer_version() -> None:
    """新しいバージョンの設定（正常系）。"""
    # 準備
    value = _valid_settings()
    value["version"] = "3"
    # 実行
    result = validate_terminal_config(value, defaults=DEFAULT_TIMEOUTS)
    # 検証
    assert [v.path for v in result] == ["version"]


def test_validate_terminal_config_when_project_index_invalid() -> None:
    """project-index の接続先が URL でない（正常系）。"""
    # 準備
    value = _valid_settings()
    value["project_index"] = "127.0.0.1:8786"
    # 実行
    result = validate_terminal_config(value, defaults=DEFAULT_TIMEOUTS)
    # 検証
    assert [v.path for v in result] == ["project_index"]


def test_validate_terminal_config_when_leftover_sources() -> None:
    """残った sources を違反にしない（正常系）。"""
    # 準備
    value = _valid_settings()
    value["sources"] = [{"id": "a"}, {"id": "a", "config": "/b"}]
    # 実行
    result = validate_terminal_config(value, defaults=DEFAULT_TIMEOUTS)
    # 検証
    assert result == []


def test_listen_port(make_terminal_config: Callable[..., TerminalConfig]) -> None:
    """環境変数が優先（正常系）。"""
    # 準備
    config = make_terminal_config(port=9000)
    # 実行
    result = listen_port(config, {"DEV_DOCS_PORT": "9100"})
    # 検証
    assert result == 9100


def test_listen_port_when_unset(make_terminal_config: Callable[..., TerminalConfig]) -> None:
    """設定の値（正常系）。"""
    # 準備
    config = make_terminal_config(port=9000)
    # 実行
    result = listen_port(config, {})
    # 検証
    assert result == 9000


def test_listen_port_when_invalid(make_terminal_config: Callable[..., TerminalConfig]) -> None:
    """整数でない（異常系）。"""
    # 準備
    config = make_terminal_config(port=9000)
    # 実行・検証
    with pytest.raises(TerminalConfigInvalidError) as exc_info:
        listen_port(config, {"DEV_DOCS_PORT": "abc"})
    assert "DEV_DOCS_PORT" in exc_info.value.message


@pytest.mark.parametrize(
    ("text", "fetch_sec", "wait_sec"),
    [
        pytest.param("", 23, 83, id="default"),
        pytest.param("timeouts:\n  document:\n    fetch_sec: 100\n", 100, 160, id="given"),
    ],
)
def test_load_terminal_config_when_timeouts(
    tmp_path: Path, defaults_file: Path, text: str, fetch_sec: float, wait_sec: float
) -> None:
    """制限時間を読み込む（正常系）。"""
    # 準備
    file = tmp_path / "settings.yaml"
    file.write_text(f'version: "2"\nclone: /x\n{text}', encoding="utf-8")
    # 実行
    result = load_terminal_config(file, env={}, defaults_file=defaults_file)
    # 検証
    assert result.timeouts.document.fetch_sec == fetch_sec
    assert result.timeouts.shutdown.wait_sec == wait_sec


# `timeouts` のキーごとの範囲の下限と上限（秒）
TIMEOUT_RANGES = [
    ("project_index", "read_sec", 10, 600),
    ("project_index", "write_sec", 10, 600),
    ("project_index", "close_sec", 10, 30),
    ("document", "fetch_sec", 10, 600),
    ("update", "command_sec", 10, 780),
    ("shutdown", "wait_sec", 10, 1800),
    ("screen", "api_sec", 10, 1800),
    ("screen", "mdmark_sec", 10, 600),
]


@pytest.mark.parametrize(
    ("group", "key", "value"),
    [
        *(
            pytest.param(group, key, low - 1, id=f"{key}-below")
            for group, key, low, _ in TIMEOUT_RANGES
        ),
        *(
            pytest.param(group, key, high + 1, id=f"{key}-above")
            for group, key, _, high in TIMEOUT_RANGES
        ),
        *(pytest.param(group, key, "60", id=f"{key}-text") for group, key, _, _ in TIMEOUT_RANGES),
        pytest.param("document", "unknown", 60, id="unknown-key"),
    ],
)
def test_validate_terminal_config_when_timeouts_out_of_range(
    group: str, key: str, value: PlainValue
) -> None:
    """制限時間が範囲の外（異常系）。"""
    # 準備
    settings = _valid_settings()
    settings["timeouts"] = {group: {key: value}}
    # 実行
    result = validate_terminal_config(settings, defaults=DEFAULT_TIMEOUTS)
    # 検証
    assert [violation.path for violation in result] == [f"timeouts.{group}.{key}"]


@pytest.mark.parametrize(
    "timeouts",
    [
        # 外側の値は、内側の値の下限と組み合わせて下限ちょうどを確認する
        pytest.param(
            {
                "project_index": {"read_sec": 10, "write_sec": 10, "close_sec": 10},
                "document": {"fetch_sec": 10},
                "update": {"command_sec": 10},
                "shutdown": {"wait_sec": 10},
                "screen": {"api_sec": 10, "mdmark_sec": 10},
            },
            id="minimum",
        ),
        pytest.param(
            {
                "project_index": {"read_sec": 600, "write_sec": 600, "close_sec": 30},
                "document": {"fetch_sec": 600},
                "update": {"command_sec": 780},
                "shutdown": {"wait_sec": 1800},
                "screen": {"api_sec": 1800, "mdmark_sec": 600},
            },
            id="maximum",
        ),
    ],
)
def test_validate_terminal_config_when_timeouts_at_bounds(timeouts: PlainDict) -> None:
    """範囲の下限と上限ちょうどの制限時間（正常系）。"""
    # 準備
    settings = _valid_settings()
    settings["timeouts"] = timeouts
    # 実行
    result = validate_terminal_config(settings, defaults=DEFAULT_TIMEOUTS)
    # 検証
    assert result == []


def test_validate_terminal_config_when_outer_shorter() -> None:
    """外側の値が内側の値を下回る（異常系）。"""
    # 準備
    settings = _valid_settings()
    settings["timeouts"] = {"shutdown": {"wait_sec": 30}, "screen": {"api_sec": 30}}
    # 実行
    result = validate_terminal_config(settings, defaults=DEFAULT_TIMEOUTS)
    # 検証
    assert [(violation.path, violation.rule) for violation in result] == [
        ("timeouts.shutdown.wait_sec", "内側の待ちの 90 秒以上にしてください"),
        ("timeouts.screen.api_sec", "内側の待ちの 90 秒以上にしてください"),
    ]
