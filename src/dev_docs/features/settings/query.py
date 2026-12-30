"""端末の設定の読み込み。"""

from __future__ import annotations

import os
from collections.abc import Mapping
from importlib import resources
from pathlib import Path

from dev_docs.features.settings.types import (
    DefaultTimeouts,
    TerminalConfig,
    TerminalConfigInvalidError,
    TerminalDefaults,
    resolve_timeouts,
)
from dev_docs.shared.errors import Violation
from dev_docs.shared.mdmark_version import (
    MDMARK_VERSION_FILE,
    MdmarkVersionError,
    read_mdmark_version,
)
from dev_docs.shared.paths import normalize_path
from dev_docs.shared.plain_value import (
    PlainDict,
    PlainMapping,
    PlainValue,
    mapping_of,
    mappings_of,
    text_of,
)
from dev_docs.shared.schema_check import schema_violations
from dev_docs.shared.yaml_io import YamlLoadError, load_yaml

DEFAULT_CONFIG_HOME = "~/.config"
CONFIG_FILE = "dev-docs/settings.yaml"
DEFAULT_STATE_HOME = "~/.local/state"
STATE_SUBDIR = "dev-docs"
XDG_CONFIG_HOME_ENV = "XDG_CONFIG_HOME"
XDG_STATE_HOME_ENV = "XDG_STATE_HOME"
CONFIG_ENV = "DEV_DOCS_CONFIG"
PORT_ENV = "DEV_DOCS_PORT"
STATE_DIR_ENV = "DEV_DOCS_STATE_DIR"
SETTINGS_SCHEMA = "schemas/settings.schema.yaml"
DEFAULTS_SCHEMA = "schemas/defaults.schema.yaml"
# クローンの直下の、端末の設定の固定の既定値を持つファイル
DEFAULTS_FILE = Path(__file__).resolve().parents[4] / "config" / "defaults.yaml"
SETTINGS_VERSION = "2"
PORT_MIN = 1
PORT_MAX = 65535


def xdg_base_dir(env: Mapping[str, str], name: str, default: str) -> Path:
    """XDG の環境変数の値を、空の文字列か相対パスなら既定に替えて返却する。"""
    value = text_of(env, name)
    # XDG Base Directory Specification は相対パスを無効として無視する
    return normalize_path(value if os.path.isabs(value) else default)


def config_path(env: Mapping[str, str]) -> Path:
    """環境変数から端末の設定のパスを決める。"""
    value = env.get(CONFIG_ENV)
    if value:
        return normalize_path(value)
    return xdg_base_dir(env, XDG_CONFIG_HOME_ENV, DEFAULT_CONFIG_HOME) / CONFIG_FILE


def state_dir_path(value: str | None, env: Mapping[str, str]) -> Path:
    """環境変数と端末の設定の `state_dir` から状態の配置先を決める。"""
    override = env.get(STATE_DIR_ENV)
    if override:
        return normalize_path(override)
    if value:
        return normalize_path(value)
    return xdg_base_dir(env, XDG_STATE_HOME_ENV, DEFAULT_STATE_HOME) / STATE_SUBDIR


def _settings_schema() -> PlainMapping:
    """配布に同梱した端末の設定のスキーマを読み込む。"""
    text = resources.files("dev_docs").joinpath(SETTINGS_SCHEMA).read_text(encoding="utf-8")
    loaded = load_yaml(text)
    # 同梱したスキーマの最上位は辞書
    if not isinstance(loaded, dict):
        raise TypeError(f"{SETTINGS_SCHEMA} の最上位が辞書ではありません")
    schema: PlainMapping = loaded
    return schema


def load_terminal_defaults(path: Path = DEFAULTS_FILE) -> TerminalDefaults:
    """既定値のファイルを読み込んで検証し、読み込めないか違反があれば端末の設定の例外にする。"""
    raise NotImplementedError


def validate_terminal_config(value: PlainValue, *, defaults: DefaultTimeouts) -> list[Violation]:
    """端末の設定の値をスキーマと行の間の決まりで確認し、違反を全て返却する。"""
    violations = schema_violations(_settings_schema(), value)
    if not isinstance(value, dict):
        return violations
    # 前のバージョンから残った sources は検証しない（起動が警告のログに出す）
    # 読み込めるバージョンより新しい設定
    version = value.get("version")
    if isinstance(version, str) and version.isdigit() and int(version) > int(SETTINGS_VERSION):
        violations.append(Violation(path="version", rule="このサーバーより新しい設定です"))
    # 制限時間の値が全てスキーマに合格したときのみ、入れ子の待ちの長さを比べる
    if not any(item.path.split(".")[0] == "timeouts" for item in violations):
        violations.extend(_nested_timeout_violations(mapping_of(value.get("timeouts"))))
    return violations


def _nested_timeout_violations(
    value: PlainMapping, *, defaults: DefaultTimeouts
) -> list[Violation]:
    """指定された外側の待ちが、最も長い内側の待ちを下回る違反を並べる。"""
    timeouts = resolve_timeouts(value)
    inner = timeouts.longest_inner_sec()
    outer = {
        "timeouts.shutdown.wait_sec": timeouts.shutdown.wait_sec,
        "timeouts.screen.api_sec": timeouts.screen.api_sec,
    }
    return [
        Violation(path=path, rule=f"内側の待ちの {inner:g} 秒以上にしてください")
        for path, seconds in outer.items()
        if seconds < inner
    ]


def load_terminal_config(
    path: Path,
    *,
    env: Mapping[str, str] | None = None,
    version_file: Path = MDMARK_VERSION_FILE,
    defaults_file: Path = DEFAULTS_FILE,
) -> TerminalConfig:
    """`settings.yaml` を読み込み、スキーマの違反を全て集めてから端末の設定にする。"""
    if not path.is_file():
        raise TerminalConfigInvalidError(file=path, message=f"{path}: 端末の設定が見つかりません")
    try:
        value = load_yaml(path.read_text(encoding="utf-8"), file=str(path))
    except YamlLoadError as error:
        location = f"{error.line}:{error.column}: " if error.line else ""
        raise TerminalConfigInvalidError(
            file=path,
            message=str(error),
            violations=[Violation(path="$", rule=f"{location}{error.reason}")],
        ) from error
    violations = validate_terminal_config(value if value is not None else {})
    if violations:
        raise TerminalConfigInvalidError(
            file=path,
            message=f"{path}: 端末の設定に違反が {len(violations)} 件あります",
            violations=violations,
        )
    # スキーマに合格した値は辞書（空のファイルは空の辞書）
    config = value if isinstance(value, dict) else {}
    raw_state_dir = config.get("state_dir")
    state_dir = state_dir_path(
        raw_state_dir if isinstance(raw_state_dir, str) else None,
        os.environ if env is None else env,
    )
    raw_log_dir = config.get("log_dir")
    log_dir = normalize_path(raw_log_dir) if isinstance(raw_log_dir, str) else state_dir / "logs"
    values: PlainDict = {
        key: config[key]
        for key in ("port", "bind", "project_index", "mdmark_version")
        if key in config
    }
    # 画面が読み込む mdmark のバージョンの指定が無い: 追従しているタグにする
    if "mdmark_version" not in values:
        values["mdmark_version"] = _followed_mdmark_version(version_file)
    return TerminalConfig.model_validate(
        {
            "file": path,
            "version": str(config["version"]),
            "clone": normalize_path(str(config["clone"])),
            "state_dir": state_dir,
            "log_dir": log_dir,
            "leftover_sources": _leftover_ids(config.get("sources")),
            "timeouts": resolve_timeouts(mapping_of(config.get("timeouts"))),
            **values,
        }
    )


def _followed_mdmark_version(version_file: Path) -> str:
    """追従している mdmark のタグを読み込み、読み込めなければ端末の設定の例外にする。"""
    try:
        return read_mdmark_version(version_file)
    except MdmarkVersionError as error:
        raise TerminalConfigInvalidError(
            file=error.file,
            message=str(error),
            violations=[Violation(path="1 行目", rule=error.reason)],
        ) from error


def _leftover_ids(sources: PlainValue) -> list[str]:
    """前のバージョンから残った `sources` の行の ID（無ければ `config` の先頭）を並べる。"""
    ids: list[str] = []
    for row in mappings_of(sources):
        config = row.get("config")
        first = config[0] if isinstance(config, list) and config else config
        # `id` が無いか空の行: `config` の先頭を ID にする
        fallback = str(first) if first else ""
        name = text_of(row, "id", fallback)
        if name:
            ids.append(name)
    return ids


def listen_port(config: TerminalConfig, env: Mapping[str, str]) -> int:
    """`DEV_DOCS_PORT` を優先して待ち受けのポートを決める。"""
    raw = env.get(PORT_ENV)
    if not raw:
        return config.port
    if raw.isdecimal() and PORT_MIN <= int(raw) <= PORT_MAX:
        return int(raw)
    raise TerminalConfigInvalidError(
        file=config.file,
        message=f"{PORT_ENV}: 1〜65535 の整数にしてください（{raw}）",
    )
