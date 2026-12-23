"""標準入力の手順書の YAML 1 件を、テンプレートのセクション順の Markdown にして標準出力へ出力する。

Usage:
# 手順書 1 件を Markdown にする
uv run --frozen python scripts/guide_markdown.py < docs/guide/導入/guide-setup-install.yaml
"""

from __future__ import annotations

import argparse
import io
import sys
import traceback
from collections.abc import Mapping, Sequence

from dev_docs.shared.plain_value import PlainMapping, mapping_of, mappings_of, text_of
from dev_docs.shared.yaml_io import YamlLoadError, load_yaml

# 手順書のキーと、セクションの見出しの対応。並びがセクションの並びになる
SECTION_TITLES = {
    "mechanism": "仕組み",
    "prerequisites": "前提",
    "steps": "手順",
    "tips": "Tips",
    "troubleshooting": "トラブルシューティング",
    "related": "関連",
}
# 前提の表のキーと列名の対応
PREREQUISITE_COLUMNS = {"item": "項目", "description": "説明"}
# トラブルシューティングの表のキーと列名の対応
TROUBLESHOOTING_COLUMNS = {"problem": "問題", "solution": "対処"}

# YAML として読み込めないか、手順書の構造でない場合の終了コード
EXIT_INPUT_ERROR = 2
# 想定していない例外で終わる場合の終了コード
EXIT_UNEXPECTED = 3


class GuideDocumentError(Exception):
    """手順書の YAML が、Markdown にできる構造でないことを表す例外。"""


def _use_utf8() -> None:
    """標準入力と標準出力の文字コードを UTF-8 にする。"""
    for stream in (sys.stdin, sys.stdout):
        # テストが差し替えたストリームは、文字コードを持たない
        if isinstance(stream, io.TextIOWrapper):
            stream.reconfigure(encoding="utf-8")


def _required_text(mapping: PlainMapping, key: str, label: str) -> str:
    """必須の文字列を取り出す。無いか空なら入力の誤りにする。"""
    value = text_of(mapping, key).rstrip("\n")
    if not value:
        raise GuideDocumentError(f"手順書に {label} がありません")
    return value


def render_table(rows: Sequence[PlainMapping], columns: Mapping[str, str]) -> str:
    """辞書の配列を、指定した列の mdmark の表にする。"""
    # 列名の行と区切りの行
    lines = [
        f"| {' | '.join(columns.values())} |",
        f"| {' | '.join('---' for _ in columns)} |",
    ]
    for row in rows:
        # 表の行を壊す `|` と改行を置き換える。値が無いセルは `-` にする
        cells = [
            text_of(row, key, "-").rstrip("\n").replace("|", "\\|").replace("\n", "<br>")
            for key in columns
        ]
        lines.append(f"| {' | '.join(cells)} |")
    return "\n\n".join(['<!-- table: {"kind": "data"} -->', "\n".join(lines), "<!-- /table -->"])


def render_steps(steps: Sequence[PlainMapping]) -> str:
    """手順を、配列の順に番号を付けた番号付きリストにし、mdmark のステップの範囲で囲む。"""
    entries: list[str] = []
    for number, step in enumerate(steps, start=1):
        marker = f"{number}. "
        body = _required_text(step, "body", f"steps の {number} 件目の body")
        # 2 行目以降を番号の幅で字下げし、コードブロックも番号の中に入れる
        indent = " " * len(marker)
        first, *rest = body.split("\n")
        indented = [f"{indent}{line}" if line else "" for line in rest]
        entries.append("\n".join([f"{marker}{first}", *indented]))
    return "\n\n".join(["<!-- steps -->", *entries, "<!-- /steps -->"])


def _render_mechanism(document: PlainMapping) -> str:
    """仕組みの構成図と、あれば補足を並べる。"""
    mechanism = mapping_of(document.get("mechanism"))
    diagram = _required_text(mechanism, "diagram", "mechanism.diagram")
    return f"{diagram}\n\n{text_of(mechanism, 'body')}".rstrip()


def _render_related(row: PlainMapping) -> str:
    """関連の 1 件を、リンクの行にする。"""
    target = text_of(row, "to")
    when = text_of(row, "when")
    link = f"- [{target}](id:{target})"
    return f"{link}: {when}" if when else link


def render_guide(document: PlainMapping) -> str:
    """手順書の文書を、テンプレートのセクション順の Markdown にする。"""
    blocks = [
        f"# {_required_text(document, 'name', 'name')}",
        _required_text(document, "lead", "lead"),
    ]
    steps = mappings_of(document.get("steps"))
    if not steps:
        raise GuideDocumentError("手順書に steps がありません")
    prerequisites = mappings_of(document.get("prerequisites"))
    tips = mappings_of(document.get("tips"))
    troubleshooting = mappings_of(document.get("troubleshooting"))
    related = mappings_of(document.get("related"))

    # キーごとの本文。0 件の配列は空文字にする
    sections = {
        "mechanism": _render_mechanism(document),
        "prerequisites": render_table(prerequisites, PREREQUISITE_COLUMNS) if prerequisites else "",
        "steps": render_steps(steps),
        "tips": "\n\n".join(
            f"### {text_of(tip, 'title')}\n\n{text_of(tip, 'body').rstrip()}" for tip in tips
        ),
        "troubleshooting": (
            render_table(troubleshooting, TROUBLESHOOTING_COLUMNS) if troubleshooting else ""
        ),
        "related": "\n".join(_render_related(row) for row in related),
    }
    for key, title in SECTION_TITLES.items():
        # 本文の無いセクションは、見出しも出力しない
        if sections[key]:
            blocks += [f"## {title}", sections[key]]
    return "\n\n".join(blocks) + "\n"


def main(argv: Sequence[str] | None = None) -> int:
    """標準入力の手順書の YAML を Markdown にして標準出力へ出力し、終了コードを返却する。"""
    argparse.ArgumentParser(
        description="標準入力の手順書の YAML 1 件を Markdown にして標準出力へ出力する"
    ).parse_args(argv)
    _use_utf8()
    try:
        document = load_yaml(sys.stdin.read())
        # 最上位が辞書でない入力は、手順書ではない
        if not isinstance(document, Mapping):
            raise GuideDocumentError("手順書の最上位が辞書ではありません")
        markdown = render_guide(document)
    except (YamlLoadError, GuideDocumentError) as error:
        print(error, file=sys.stderr)
        return EXIT_INPUT_ERROR
    except Exception:  # noqa: BLE001 - スクリプトの入口が、想定していない例外を終了コードで区別する
        traceback.print_exc()
        return EXIT_UNEXPECTED
    sys.stdout.write(markdown)
    return 0


if __name__ == "__main__":
    sys.exit(main())
