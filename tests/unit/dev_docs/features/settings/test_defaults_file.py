from __future__ import annotations

import re
from pathlib import Path

import pytest

from dev_docs.features.settings.query import DEFAULTS_FILE, load_terminal_defaults
from dev_docs.features.settings.types import resolve_timeouts
from dev_docs.shared.plain_value import PlainMapping, as_mapping, mappings_of
from dev_docs.shared.yaml_io import load_yaml

ROOT = Path(__file__).parents[5]
CONFIG_DOC = ROOT / "docs" / "config" / "CFG-155-2.yaml"
# サーバーの起動の時間 30 秒と余裕 60 秒
LISTENING_MARGIN_SEC = 90


def _expected_values() -> dict[str, str]:
    """既定値のファイルの値と、そこから計算した値を、ほかのファイルでの表記にして返却する。"""
    defaults = load_terminal_defaults()
    timeouts = resolve_timeouts({}, defaults=defaults.timeouts)
    return {
        "port": str(defaults.port),
        "project_index": defaults.project_index,
        "mdmark_sec": f"{timeouts.screen.mdmark_sec:g}",
        "api_sec": f"{timeouts.screen.api_sec:g}",
        "listening_sec": f"{timeouts.shutdown.wait_sec + LISTENING_MARGIN_SEC:g}",
    }


@pytest.mark.parametrize(
    ("file", "pattern", "name"),
    [
        pytest.param(
            "frontend/src/shared/core/screen-timeouts.ts",
            r"DEFAULT_SCREEN_TIMEOUTS: ScreenTimeouts = \{.*\bmdmarkSec: (\d+)",
            "mdmark_sec",
            id="screen-mdmark",
        ),
        pytest.param(
            "frontend/src/shared/core/screen-timeouts.ts",
            r"DEFAULT_SCREEN_TIMEOUTS: ScreenTimeouts = \{.*\bapiSec: (\d+)",
            "api_sec",
            id="screen-api",
        ),
        pytest.param(
            "plugins/dev-docs/hooks/session_start.py",
            r"^DEFAULT_PORT = (\d+)$",
            "port",
            id="session-start",
        ),
        pytest.param(
            "plugins/dev-docs/.mcp.json",
            r"\$\{DEV_DOCS_PORT:-(\d+)\}",
            "port",
            id="mcp",
        ),
        pytest.param("scripts/dev-docs-server-wait.sh", r"^PORT=(\d+)$", "port", id="wait-port"),
        pytest.param(
            "scripts/dev-docs-server-wait.sh",
            r"^LISTENING_LIMIT_DEFAULT=(\d+)$",
            "listening_sec",
            id="wait-limit",
        ),
        pytest.param(
            "frontend/vite.config.ts",
            r'"/_api": "http://127\.0\.0\.1:(\d+)"',
            "port",
            id="vite-proxy",
        ),
        pytest.param(
            "templates/settings.yaml",
            r"^project_index: (\S+)$",
            "project_index",
            id="template",
        ),
    ],
)
def test_load_terminal_defaults_when_copied(file: str, pattern: str, name: str) -> None:
    """既定値を読み込めないファイルに記載した値が、既定値のファイルと一致する（正常系）。"""
    # 準備
    text = (ROOT / file).read_text(encoding="utf-8")
    # 実行
    expected = _expected_values()[name]
    # 検証
    assert re.findall(pattern, text, re.MULTILINE) == [expected]


def _leaf_keys(value: PlainMapping, prefix: str = "") -> set[str]:
    """入れ子の辞書のキーを、`.` でつないだ並びにする。"""
    keys: set[str] = set()
    for key, child in value.items():
        path = f"{prefix}{key}"
        keys |= _leaf_keys(child, f"{path}.") if isinstance(child, dict) else {path}
    return keys


def _documented_keys(file: str) -> set[str]:
    """端末の設定の設計書で、指定したファイルに記載すると定めたキーを返却する。"""
    document = as_mapping(load_yaml(CONFIG_DOC.read_text(encoding="utf-8")))
    return {str(row["key"]) for row in mappings_of(document["settings"]) if row["file"] == file}


def test_defaults_file_when_documented() -> None:
    """既定値のファイルのキーが設計書のキーの一覧と一致する（正常系）。"""
    # 準備
    documented = _documented_keys("config/defaults.yaml")
    # 実行
    result = _leaf_keys(as_mapping(load_yaml(DEFAULTS_FILE.read_text(encoding="utf-8"))))
    # 検証
    assert result == documented
