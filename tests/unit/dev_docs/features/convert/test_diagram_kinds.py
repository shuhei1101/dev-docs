from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from dev_docs.features.convert.diagram_kinds import DIAGRAM_KINDS_PATH, load_diagram_kinds


def _definition() -> dict[str, Any]:
    """整合する最小の種類の定義を作る。"""
    return {
        "node_kinds": {"process": "script", "store": "data"},
        "default_node_kind": "process",
        "default_line": "flow",
        "map": {
            "kinds": {
                "script": {"label": "スクリプト", "icon": "code-xml", "shape": "rect", "color": "blue"},
                "data": {"label": "データ", "icon": "database", "shape": "double", "color": "yellow"},
            },
            "lines": {"read": {"dash": "dashed", "width": "normal", "head": "open"}},
        },
    }


def _write(tmp_path: Path, definition: dict[str, Any]) -> Path:
    """種類の定義を一時ディレクトリの JSON に書き込む。"""
    path = tmp_path / "diagram_kinds.json"
    path.write_text(json.dumps(definition, ensure_ascii=False), encoding="utf-8")
    return path


def test_load_diagram_kinds() -> None:
    """リポジトリの定義（正常系）。"""
    # 実行
    kinds = load_diagram_kinds(DIAGRAM_KINDS_PATH)

    # 検証
    assert set(kinds.node_kinds) == {
        "actor",
        "process",
        "store",
        "system",
        "external",
        "start",
        "question",
        "action",
        "result",
    }
    assert kinds.default_node_kind == "process"
    assert kinds.default_line == "flow"
    assert set(kinds.map["lines"]) == {"read", "write", "reply", "loop"}


def test_load_diagram_kinds_when_class_missing(tmp_path: Path) -> None:
    """map の設定に無いクラス（異常系）。"""
    # 準備
    definition = _definition()
    definition["node_kinds"]["store"] = "unknown"
    path = _write(tmp_path, definition)

    # 実行・検証
    with pytest.raises(ValueError, match="unknown"):
        load_diagram_kinds(path)


def test_load_diagram_kinds_when_class_unused(tmp_path: Path) -> None:
    """使用されないクラス（異常系）。"""
    # 準備
    definition = _definition()
    definition["map"]["kinds"]["unused"] = {
        "label": "未使用",
        "icon": "circle",
        "shape": "rect",
        "color": "gray",
    }
    path = _write(tmp_path, definition)

    # 実行・検証
    with pytest.raises(ValueError, match="unused"):
        load_diagram_kinds(path)


def test_load_diagram_kinds_when_default_node_kind_missing(tmp_path: Path) -> None:
    """ノードの種類の既定が対応に無い（異常系）。"""
    # 準備
    definition = _definition()
    definition["default_node_kind"] = "actor"
    path = _write(tmp_path, definition)

    # 実行・検証
    with pytest.raises(ValueError, match="図の種類の定義が整合しません"):
        load_diagram_kinds(path)


def test_load_diagram_kinds_when_default_line_in_lines(tmp_path: Path) -> None:
    """線の種類の既定が map の線にある（異常系）。"""
    # 準備
    definition = _definition()
    definition["map"]["lines"]["flow"] = {"dash": "solid", "width": "normal", "head": "filled"}
    path = _write(tmp_path, definition)

    # 実行・検証
    with pytest.raises(ValueError, match="図の種類の定義が整合しません"):
        load_diagram_kinds(path)


def test_load_diagram_kinds_when_extra_key(tmp_path: Path) -> None:
    """知らないキー（異常系）。"""
    # 準備
    definition = _definition()
    definition["unknown_key"] = True
    path = _write(tmp_path, definition)

    # 実行・検証
    with pytest.raises(ValueError, match="図の種類の定義が整合しません"):
        load_diagram_kinds(path)
