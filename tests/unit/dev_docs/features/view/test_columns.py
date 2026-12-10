from __future__ import annotations

from pathlib import Path

from dev_docs.features.view.columns import ColumnSettings


def test_save(tmp_path: Path) -> None:
    """他の表を残す（正常系）。"""
    # 準備
    settings = ColumnSettings(tmp_path / "columns")
    settings.save("sample", "a:x", ["c1", "c2"])
    settings.save("sample", "a:y", ["c3"])
    # 実行
    settings.save("sample", "a:x", [])
    result = settings.get("sample")
    # 検証
    assert result == {"a:y": ["c3"]}


def test_get_when_not_list_value(tmp_path: Path) -> None:
    """値の要素を文字列にする（正常系）。"""
    # 準備
    folder = tmp_path / "columns"
    folder.mkdir()
    (folder / "sample.json").write_text('{"a": "x", "b": [1, "y"]}', encoding="utf-8")
    settings = ColumnSettings(folder)
    # 実行
    result = settings.get("sample")
    # 検証
    assert result == {"a": ["x"], "b": ["1", "y"]}


def test_get_when_not_iterable_value(tmp_path: Path) -> None:
    """繰り返せない値（異常系）。"""
    # 準備
    folder = tmp_path / "columns"
    folder.mkdir()
    (folder / "sample.json").write_text('{"a": 1}', encoding="utf-8")
    settings = ColumnSettings(folder)
    # 実行
    result = settings.get("sample")
    # 検証
    assert result == {}
