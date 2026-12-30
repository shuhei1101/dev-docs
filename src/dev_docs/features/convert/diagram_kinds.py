"""図のノードと線の種類の定義（`diagram_kinds.json`）の読み込みと整合の検査。

種類は、`diagram_kinds.json` に追加してから、knowledge の設計書のスキーマの `enum` に追加する。
knowledge のテストが、commit で固定したこの JSON と `enum` を照合するため（shuhei1101/knowledge#645）。
"""

from __future__ import annotations

from pathlib import Path

from pydantic import BaseModel, ConfigDict, ValidationError


class DiagramKinds(BaseModel):
    """同じフォルダの `diagram_kinds.json` の中身。変換の定数と画面の map の設定の原本。"""

    model_config = ConfigDict(extra="forbid", frozen=True)

    # `x-diagram` のノードの `kind` から Mermaid のクラス（`map` の `kinds` のキー）
    node_kinds: dict[str, str]
    # `kind` が無いノードと、`node_kinds` に無い `kind` のノードの種類
    default_node_kind: str
    # `line` が無い辺と、線の種類に無い `line` の辺の種類。補足の `layout` に入れない
    default_line: str
    # mdmark の設定の `map`（`kinds` はクラスごとの外観、`lines` は既定以外の線の外観）
    map: dict[str, dict[str, dict[str, str]]]
    # Mermaid の矢印（`-.->` など）ごとの線の外観。設計書の辺の `line` に記載できる種類ではないため、`map` の `lines` と分ける
    arrows: dict[str, dict[str, str]]


def _violations(kinds: DiagramKinds) -> list[str]:
    """定義の中の整合しない箇所を並べる。"""
    classes = kinds.map.get("kinds", {})
    lines = kinds.map.get("lines", {})
    violations: list[str] = []
    # ノードの種類の既定が対応に無いか
    if kinds.default_node_kind not in kinds.node_kinds:
        violations.append(f"default_node_kind の {kinds.default_node_kind} が node_kinds に無い")
    # 対応の先のクラスが map の設定に無いか
    violations.extend(
        f"node_kinds の {kind} のクラス {name} が map の kinds に無い"
        for kind, name in kinds.node_kinds.items()
        if name not in classes
    )
    # map の設定のクラスがどの種類からも使用されないか
    used = set(kinds.node_kinds.values())
    violations.extend(
        f"map の kinds の {name} がどの node_kinds からも使用されない"
        for name in classes
        if name not in used
    )
    # 線の種類の既定が map の線にあるか（既定の線は補足の layout に入れない）
    if kinds.default_line in lines:
        violations.append(f"default_line の {kinds.default_line} が map の lines にある")
    # 矢印が map の線にもあるか（どちらの外観か決まらない）
    violations.extend(
        f"arrows の {arrow} が map の lines にもある" for arrow in kinds.arrows if arrow in lines
    )
    return violations


def load_diagram_kinds(path: Path) -> DiagramKinds:
    """種類の定義の JSON を読み込み、整合を検査して返却する。"""
    try:
        kinds = DiagramKinds.model_validate_json(path.read_text(encoding="utf-8"))
    except ValidationError as error:
        # JSON の構造が違う: 整合しない定義と同じ例外にする
        raise ValueError(f"図の種類の定義が整合しません: {error}") from error
    violations = _violations(kinds)
    if violations:
        raise ValueError(f"図の種類の定義が整合しません: {'、'.join(violations)}")
    return kinds


# 図のノードと線の種類の定義の原本
DIAGRAM_KINDS_PATH = Path(__file__).with_name("diagram_kinds.json")
# 読み込んだ種類の定義（整合しなければ import が ValueError で失敗する）
DIAGRAM_KINDS = load_diagram_kinds(DIAGRAM_KINDS_PATH)
# `x-diagram` のノードの `kind` から Mermaid のクラス
NODE_KINDS = DIAGRAM_KINDS.node_kinds
# `kind` が無いノードと、`NODE_KINDS` に無い `kind` のノードの種類
DEFAULT_NODE_KIND = DIAGRAM_KINDS.default_node_kind
# mdmark の設定の `map`。`lines` は線の名前と矢印の両方を持つ
MDMARK_MAP = {
    **DIAGRAM_KINDS.map,
    "lines": {**DIAGRAM_KINDS.map["lines"], **DIAGRAM_KINDS.arrows},
}
# `line` が無い辺と、`LINE_KINDS` に無い `line` の辺の種類
DEFAULT_LINE = DIAGRAM_KINDS.default_line
# 辺の `line` に記載できる線の種類。`DEFAULT_LINE` 以外は補足の `layout` の `line` に入れる
LINE_KINDS = (DEFAULT_LINE, *DIAGRAM_KINDS.map["lines"])
