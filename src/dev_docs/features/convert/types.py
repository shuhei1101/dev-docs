"""変換の結果・図の見出し・描画の文脈の型。"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from dev_docs.integrations.project_index.types import IndexedDocument, SourceView

type Shape = Literal["body", "table", "sections", "list", "diagram", "attributes"]
type DiagramKind = Literal["flowchart", "dataflow", "architecture", "state", "er"]


@dataclass(frozen=True)
class ConvertFailure:
    """本文の場所にエラーの囲みで出す、変換できなかった理由。"""

    reason: Literal["timeout", "exit", "not_runnable", "invalid_yaml"]
    kind: str
    detail: str
    script: str | None = None
    file: str | None = None
    line: int | None = None
    column: int | None = None


@dataclass(frozen=True)
class Converted:
    """画面へ返却する Markdown か、変換の失敗。"""

    markdown: str
    table_keys: list[str] = field(default_factory=list)
    failure: ConvertFailure | None = None


@dataclass(frozen=True)
class DiagramHead:
    """map の範囲の `title` にする題名と、図の元データの表が使用する範囲・更新日。"""

    title: str
    scope: str
    updated: str


@dataclass(frozen=True)
class ItemHeading:
    """文書の項目のパスが指す、スキーマ駆動の変換が出す見出しと、その見出しを配置する組み立てのパス。"""

    text: str
    # 名前は `.` で、配列の要素は `[{位置}]`（0 始まり）で繋いだ値のパス。見出しのアンカーの一覧のキー
    path: str


@dataclass(frozen=True)
class DocumentLink:
    """本文の参照から張る、文書へのリンク。"""

    title: str
    path: str
    # 変換スクリプトを使用する文書か。項目へのリンクに、見出しのアンカーではなく項目のパスを付ける
    converted: bool = False


@dataclass(frozen=True)
class RenderContext:
    """スキーマ駆動の変換が、文書の外から受け取るリンクの引き先・Issue の URL と、表のキーのマーカーを出力するか。"""

    links: Mapping[str, DocumentLink]
    issue_url: str | None
    path: str
    # 同じ文書の `tables` の要素の `title` から、その要素の見出しに mdmark が付ける ID。外部キーのリンクのアンカーに使用する
    anchors: Mapping[str, str] = field(default_factory=dict[str, str])
    # 同じ文書のテーブルの物理名か論理名から論理名。外部キーのリンクで `anchors` を検索する前に論理名にする
    table_titles: Mapping[str, str] = field(default_factory=dict[str, str])
    # 文書の ID と項目のパスから、リンク先の文書でその項目が出す見出しのアンカー。参照と本文の id のリンクに使用する
    item_anchor: Callable[[str, str], str | None] = field(default=lambda document_id, item: None)
    # 検討事項の文書を探した結果の ID。`decisions` の値のうち、この ID だけを検討事項の文書へのリンクにする
    decisions: frozenset[str] = field(default_factory=frozenset)
    # スキーマ駆動の変換が、組み立てた項目のパスとその項目の Markdown の組を入れるリスト。`None` は記録しない
    item_ranges: list[tuple[str, str]] | None = None
    # 表の前に表のキーのマーカー `<!-- dev-docs-table: {表のキー} -->` の行を出力するか。画面の外へ出す Markdown は `False` にする
    table_key_markers: bool = True
    # 配信元の ID → その配信元の `default_ref` の文書の ID・ファイルのパス → リンク。配信元をまたぐ id のリンクの引き先
    foreign_links: Mapping[str, Mapping[str, DocumentLink]] = field(
        default_factory=dict[str, Mapping[str, DocumentLink]]
    )
    # 変換する文書の配信元の ID。空なら本文の画像を書き換えない（画面の外へ出す Markdown）
    source: str = ""
    # 本文の画像の URL の `?ref=` と、配信していない先へのリンクの GitHub の URL に入れるリビジョン。`None` は付けない（Git 管理外の配信元・プレビュー）
    image_ref: str | None = None
    # 配信元の `github.repository`（`{owner}/{name}`）。本文の配信していない先へのリンクを GitHub の URL にする。`None` は書き換えない
    repository: str | None = None
    # 同じリビジョンの文書の、文書のファイルと本文のファイルのパス。本文の相対リンクが配信している文書を指すかの照合に使用する
    served_paths: frozenset[str] = field(default_factory=frozenset[str])


@dataclass(frozen=True)
class ForeignSource:
    """配信元をまたぐ id のリンクの引き先にする、別の配信元の表示の設定と `default_ref` の文書。"""

    view: SourceView
    documents: Sequence[IndexedDocument]
