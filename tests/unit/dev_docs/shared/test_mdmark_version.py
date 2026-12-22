from __future__ import annotations

from pathlib import Path

import pytest

from dev_docs.shared.mdmark_version import (
    MDMARK_TAG_PATTERN,
    MdmarkVersionError,
    read_mdmark_version,
)


def test_read_mdmark_version(tmp_path: Path) -> None:
    """1 行目のタグを返却する（正常系）。"""
    # 準備
    path = tmp_path / "mdmark-version.ini"
    path.write_text("v0.16.0\n\n", encoding="utf-8")
    # 実行
    result = read_mdmark_version(path)
    # 検証
    assert result == "v0.16.0"


def test_read_mdmark_version_when_default() -> None:
    """リポジトリの直下のファイルを読み込む（正常系）。"""
    # 実行
    result = read_mdmark_version()
    # 検証
    assert MDMARK_TAG_PATTERN.fullmatch(result)


def test_read_mdmark_version_when_missing(tmp_path: Path) -> None:
    """ファイルが無い（異常系）。"""
    # 準備
    path = tmp_path / "none.ini"
    # 実行・検証
    with pytest.raises(MdmarkVersionError, match="ファイルがありません") as exc_info:
        read_mdmark_version(path)
    assert exc_info.value.file == path
    assert str(path) in str(exc_info.value)


@pytest.mark.parametrize(
    "text",
    [
        pytest.param("", id="empty"),
        pytest.param("develop\n", id="branch"),
        pytest.param("0.16.0\n", id="without-v"),
        pytest.param("v0.16.0-rc1\n", id="pre-release"),
        pytest.param("\nv0.16.0\n", id="second-line"),
    ],
)
def test_read_mdmark_version_when_invalid(tmp_path: Path, text: str) -> None:
    """1 行目がタグの形式でない（異常系）。"""
    # 準備
    path = tmp_path / "mdmark-version.ini"
    path.write_text(text, encoding="utf-8")
    # 実行・検証
    with pytest.raises(MdmarkVersionError, match="mdmark のタグ"):
        read_mdmark_version(path)
