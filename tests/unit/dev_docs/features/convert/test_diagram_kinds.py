from __future__ import annotations

import importlib
import json
from pathlib import Path
from types import ModuleType

import pytest

from dev_docs.shared.plain_value import PlainDict, PlainValue, as_mapping


@pytest.fixture
def diagram_kinds() -> ModuleType:
    """テストごとに読み込む `diagram_kinds` のモジュール。"""
    return importlib.import_module("dev_docs.features.convert.diagram_kinds")


def _set(definition: PlainDict, keys: tuple[str, ...], value: PlainValue) -> None:
    """入れ子の辞書の `keys` の位置に値を配置する（途中の辞書は写して置き換える）。"""
    *parents, last = keys
    node = definition
    for key in parents:
        child = dict(as_mapping(node[key]))
        node[key] = child
        node = child
    node[last] = value


def _definition() -> PlainDict:
    """整合する最小の種類の定義を作る。"""
    return {
        "node_kinds": {"process": "script", "store": "data"},
        "default_node_kind": "process",
        "default_line": "flow",
        "map": {
            "kinds": {
                "script": {
                    "label": "スクリプト",
                    "icon": "code-xml",
                    "shape": "rect",
                    "color": "blue",
                },
                "data": {
                    "label": "データ",
                    "icon": "database",
                    "shape": "double",
                    "color": "yellow",
                },
            },
            "lines": {"read": {"dash": "dashed", "width": "normal", "head": "open"}},
        },
        "arrows": {"==>": {"width": "thick"}},
    }


def _write(tmp_path: Path, definition: PlainDict) -> Path:
    """種類の定義を一時ディレクトリの JSON に書き込む。"""
    path = tmp_path / "diagram_kinds.json"
    path.write_text(json.dumps(definition, ensure_ascii=False), encoding="utf-8")
    return path


def test_load_diagram_kinds(diagram_kinds: ModuleType) -> None:
    """リポジトリの定義（正常系）。"""
    # 実行
    kinds = diagram_kinds.load_diagram_kinds(diagram_kinds.DIAGRAM_KINDS_PATH)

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
    assert kinds.arrows == {
        "-.->": {"dash": "dashed", "head": "open"},
        "==>": {"width": "thick"},
    }


def test_load_diagram_kinds_when_class_missing(diagram_kinds: ModuleType, tmp_path: Path) -> None:
    """map の設定に無いクラス（異常系）。"""
    # 準備
    definition = _definition()
    _set(definition, ("node_kinds", "store"), "unknown")
    path = _write(tmp_path, definition)

    # 実行・検証
    with pytest.raises(ValueError, match="unknown"):
        diagram_kinds.load_diagram_kinds(path)


def test_load_diagram_kinds_when_class_unused(diagram_kinds: ModuleType, tmp_path: Path) -> None:
    """使用されないクラス（異常系）。"""
    # 準備
    definition = _definition()
    _set(
        definition,
        ("map", "kinds", "unused"),
        {"label": "未使用", "icon": "circle", "shape": "rect", "color": "gray"},
    )
    path = _write(tmp_path, definition)

    # 実行・検証
    with pytest.raises(ValueError, match="unused"):
        diagram_kinds.load_diagram_kinds(path)


def test_load_diagram_kinds_when_default_node_kind_missing(
    diagram_kinds: ModuleType, tmp_path: Path
) -> None:
    """ノードの種類の既定が対応に無い（異常系）。"""
    # 準備
    definition = _definition()
    definition["default_node_kind"] = "actor"
    path = _write(tmp_path, definition)

    # 実行・検証
    with pytest.raises(ValueError, match="図の種類の定義が整合しません"):
        diagram_kinds.load_diagram_kinds(path)


def test_load_diagram_kinds_when_default_line_in_lines(
    diagram_kinds: ModuleType, tmp_path: Path
) -> None:
    """線の種類の既定が map の線にある（異常系）。"""
    # 準備
    definition = _definition()
    _set(
        definition, ("map", "lines", "flow"), {"dash": "solid", "width": "normal", "head": "filled"}
    )
    path = _write(tmp_path, definition)

    # 実行・検証
    with pytest.raises(ValueError, match="図の種類の定義が整合しません"):
        diagram_kinds.load_diagram_kinds(path)


def test_load_diagram_kinds_when_arrow_in_lines(diagram_kinds: ModuleType, tmp_path: Path) -> None:
    """矢印が map の線にもある（異常系）。"""
    # 準備
    definition = _definition()
    _set(definition, ("map", "lines", "-.->"), {"dash": "dashed"})
    _set(definition, ("arrows", "-.->"), {"dash": "dashed"})
    path = _write(tmp_path, definition)

    # 実行・検証
    with pytest.raises(ValueError, match=r"arrows の -\.-> "):
        diagram_kinds.load_diagram_kinds(path)


def test_load_diagram_kinds_when_constants(diagram_kinds: ModuleType) -> None:
    """矢印を含む定数と含まない定数（正常系）。"""
    # 実行
    mdmark_lines = set(diagram_kinds.MDMARK_MAP["lines"])
    line_kinds = set(diagram_kinds.LINE_KINDS)

    # 検証
    assert mdmark_lines == {"read", "write", "reply", "loop", "-.->", "==>"}
    assert line_kinds == {"flow", "read", "write", "reply", "loop"}


def test_load_diagram_kinds_when_extra_key(diagram_kinds: ModuleType, tmp_path: Path) -> None:
    """知らないキー（異常系）。"""
    # 準備
    definition = _definition()
    definition["unknown_key"] = True
    path = _write(tmp_path, definition)

    # 実行・検証
    with pytest.raises(ValueError, match="図の種類の定義が整合しません"):
        diagram_kinds.load_diagram_kinds(path)
