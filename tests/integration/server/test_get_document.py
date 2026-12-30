from __future__ import annotations

import asyncio
import gc
import json
import re
import subprocess
import threading
import time
import warnings
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Protocol, cast
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from dev_docs.features.convert.diagram_kinds import MDMARK_MAP
from dev_docs.features.settings.query import load_terminal_config
from dev_docs.features.view.document_lists import DOCUMENT_LIST_CACHE_SIZE
from dev_docs.main import build_handlers
from dev_docs.server.app import build_app
from dev_docs.shared.mdmark_version import read_mdmark_version
from dev_docs.shared.plain_value import PlainDict, PlainMapping, PlainValue, as_mapping, as_sequence
from dev_docs.shared.yaml_io import load_yaml

from .conftest import (
    COMMAND_WAIT_SEC,
    CONFIG_FILES,
    DOWNLOAD_WAIT_SEC,
    GUIDE_BODY,
    LOCAL_BASE_URL,
    REPO_ROOT,
    SOURCE_LOADING_REASON,
    THREAD_WAIT_SEC,
    IndexSource,
    MockIndex,
    RealIndex,
    ServerEnv,
    body_source,
    config_source,
    doc,
    note_value,
    row,
    table_rows,
)

TABLE_DATA = {
    "id": "doc-1",
    "name": "文書 1",
    "items": [
        {"key": "k1", "label": "名称 1", "notes": "備考 1"},
        {"key": "k2", "label": "名称 2", "notes": "備考 2"},
    ],
}
NAV = {
    "tabs": [
        {"title": "規約", "items": [{"auto": {"document": "sample"}}]},
        {"title": "補足", "items": [{"page": "sample/doc-2"}]},
    ]
}
UPDATED = "2026-10-26T14:40:00+09:00"
DRAWN_SCHEMA = """\
type: object
title: 図の文書
properties:
  id: {type: string, title: ID}
  title: {type: string, title: タイトル}
  lead: {type: string, title: リード}
  internal_note: {type: string, title: 内部メモ, x-hidden: true}
  flow:
    title: 処理の流れ
    x-heading: 処理の流れ
    x-shape: diagram
    x-diagram: flowchart
    properties:
      nodes:
        type: array
        items:
          properties: {id: {title: ID}, label: {title: 表示}, kind: {title: 種類}, hint: {title: 補足}}
      edges:
        type: array
        items:
          properties:
            {from: {title: 元}, to: {title: 先}, label: {title: ラベル}, line: {title: 線}, tip: {title: 詳細}}
  states:
    title: 状態
    x-heading: 状態
    x-shape: diagram
    x-diagram: state
  sequence: {type: string, title: やり取り, x-heading: やり取り}
  chart: {type: string, title: 手順の図, x-heading: 手順の図}
  spec:
    type: object
    title: 仕様
    x-heading: 仕様
    properties: {kind: {title: 種類}, limit: {title: 上限}, owner: {title: 担当}}
  command: {type: string, title: 全件実行}
  items:
    title: 一覧
    x-heading: 一覧
    x-shape: table
    items:
      properties: {name: {title: 名前}, description: {title: 説明}}
  rules:
    title: 規則
    x-heading: 規則
    x-shape: sections
    x-key: name
    items:
      properties:
        name: {type: string, title: 名前}
        body: {type: string, title: 本文, contentMediaType: text/markdown}
        note: {type: string, title: 備考}
  notes: {type: object, title: 補足, x-heading: 補足, x-shape: sections}
"""
DRAWN_DOC = """\
id: doc-6
title: 図の文書 6
lead: 図と表で読む文書
internal_note: 内部メモの値
flow:
  nodes:
    - {id: q, label: 保存するか, kind: question, hint: 保存の判定}
    - {id: r, label: 保存する, kind: result}
  edges:
    - {from: q, to: r, label: YES, line: read, tip: 保存の判定の詳細}
  frame: {label: 判定, nodes: [q, r]}
states:
  initial: 下書き
  final: [公開]
  states: [{name: 下書き}, {name: 公開}]
  transitions:
    - {from: 下書き, to: 公開, trigger: 公開する}
sequence: |-
  ```mermaid
  sequenceDiagram
    participant U as 利用者
    U->>S: 開く
    S-->>U: 本文
  ```
chart: |-
  ```mermaid
  flowchart LR
    a[受付] --> b[(保存)]
  ```
spec: {kind: 定期, limit: 3, owner: 運用}
command: |-
  ```bash
  uv run pytest
  ```
items:
  - {name: 項目 1, description: 説明 1}
rules:
  - {name: a, body: '- 本文 a'}
  - {name: b, body: '- 本文 b', note: 備考 b}
notes: {前提: '- 前提の本文'}
"""
UNMAPPABLE_CLASS = "classDiagram\n  class 文書\n  文書 : +id"
UNMAPPABLE_DOC = (
    "id: doc-7\ntitle: 図の文書 7\nsequence: |-\n  ```mermaid\n"
    + "".join(f"  {line}\n" for line in UNMAPPABLE_CLASS.splitlines())
    + "  ```\n"
)
ER_SCHEMA = """\
type: object
title: ER 図
properties:
  id: {type: string, title: ID}
  title: {type: string, title: タイトル}
  er:
    title: ER 図
    x-heading: ER 図
    x-shape: diagram
    x-diagram: er
    properties:
      entities:
        type: array
        items:
          properties: {name: {title: 名前}}
      relations:
        type: array
        items:
          properties:
            from: {title: 元}
            from_column: {title: 元の列}
            from_cardinality: {title: 元の多重度}
            to: {title: 先}
            to_column: {title: 先の列}
            to_cardinality: {title: 先の多重度}
  tables:
    type: array
    title: テーブル
    x-heading: テーブル
    x-shape: sections
    x-key: name
"""
ER_DOC = """\
id: doc-8
title: 'ER 図: 販売'
er:
  entities:
    - name: 顧客
    - name: 注文
      columns:
        - {type: bigint, name: id, key: PK}
        - {type: bigint, name: customer_id, key: FK, comment: '参照: 顧客.id'}
    - name: 商品
    - name: 支払い
  relations:
    - from: 顧客
      from_column: id
      from_cardinality: '1'
      to: 注文
      to_column: customer_id
      to_cardinality: 0..n
      label: 注文する
    - from: 顧客
      from_column: id
      from_cardinality: '1'
      to: 支払い
      to_column: customer_id
      to_cardinality: 0..n
    - from: 注文
      from_column: product_id
      from_cardinality: 0..n
      to: 商品
      to_column: id
      to_cardinality: '1'
tables:
  - name: customers
    title: 顧客
    columns:
      - {name: id, title: 顧客 ID, type: bigint, primary_key: true, not_null: true}
      - {name: email, title: メール, type: text}
  - name: payments
    title: 支払い
    columns:
      - {name: id, title: 支払い ID, type: bigint, primary_key: true}
      - {name: customer_id, title: 顧客 ID, type: bigint, foreign_key: {table: customers.id}}
"""
DECIDED_SCHEMA = """\
type: object
title: 検討事項を持つ文書
properties:
  id: {type: string, title: ID}
  title: {type: string, title: タイトル}
  items:
    title: 一覧
    x-heading: 一覧
    x-shape: table
    items:
      properties: {name: {title: 名前}, decisions: {title: 検討事項}}
  spec:
    type: object
    title: 仕様
    x-heading: 仕様
    properties:
      kind: {title: 種類}
      limit: {title: 上限}
      owner: {title: 担当}
      decisions: {type: array, title: 検討事項}
  decisions: {type: array, title: 検討事項}
"""
DECIDED_DOC = """\
id: doc-8
title: 検討事項の文書 8
items:
  - {name: 項目 1, decisions: [D-1, D-2, D-3]}
spec: {kind: 定期, limit: 3, owner: 運用, decisions: [D-1, D-2, D-3]}
decisions: [D-1, D-2, D-3]
"""
LINKED_DOC = (
    "id: doc-1\n"
    "name: 文書 1\n"
    "description: >-\n"
    "  [文書 2](id:doc-2) と [項目](id:doc-6#flow) と [無い項目](id:doc-6#no-such-item)\n"
    "  と [無い文書](id:no-such-doc) と `[コード](id:doc-2)`\n"
)
CLICKED_DOC = DRAWN_DOC.replace(
    "  frame: {label: 判定, nodes: [q, r]}\n",
    "  frame: {label: 判定, nodes: [q, r]}\n"
    "  clicks:\n"
    "    - {id: q, href: 'id:doc-2'}\n"
    "    - {id: r, href: 'id:no-such-doc'}\n"
    "    - {id: z, href: 'id:doc-2'}\n",
)
CLICKED_CHART = (
    "flowchart TD\n"
    "  A[受付] --> B[保存]\n"
    "  B --> C[通知]\n"
    '  click A "id:doc-6#flow"\n'
    '  click B href "id:doc-2"\n'
    '  click C "id:no-such-doc"'
)
CLICKED_LINKED_DOC = (
    "id: doc-1\nname: 文書 1\ndescription: |-\n  ```mermaid\n"
    + "".join(f"  {line}\n" for line in CLICKED_CHART.splitlines())
    + "  ```\n"
)
CLASS_CHART = (
    "classDiagram\n"
    "  class A\n"
    "  class B\n"
    '  click A href "id:doc-6#flow"\n'
    '  click B "id:doc-6#flow"\n'
    '  click C href "id:no-such-doc#"\n'
    '  click D href "https://example.com/"'
)
CLASS_LINKED_DOC = (
    "id: doc-1\nname: 文書 1\ndescription: |-\n  ```mermaid\n"
    + "".join(f"  {line}\n" for line in CLASS_CHART.splitlines())
    + "  ```\n"
)
CROSSING_DOC = """\
id: doc-9
title: 図の文書 9
flow:
  nodes:
    - {id: a, label: 受付, kind: action}
    - {id: b, label: 確認, kind: action}
    - {id: c, label: あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほ, kind: result}
  edges:
    - {from: a, to: b}
    - {from: b, to: c}
    - {from: a, to: c, label: 直接}
    - {from: c, to: a, label: 再送}
  frame: {label: 処理, nodes: [a, c]}
states:
  initial: 下書き
  final: [マージ済み]
  states: [{name: 下書き}, {name: レビュー待ち}, {name: 修正中}, {name: マージ済み}]
  transitions:
    - {from: 下書き, to: レビュー待ち, trigger: レビューを依頼する}
    - {from: レビュー待ち, to: 修正中, trigger: 指摘を受ける}
    - {from: 修正中, to: レビュー待ち, trigger: 依頼し直す}
    - {from: 修正中, to: 修正中, trigger: commit を積む}
    - {from: 下書き, to: マージ済み, trigger: そのままマージする}
chart: |-
  ```mermaid
  flowchart LR
    a[受付] --> b[確認]
    b --> c[保存]
    a --> c
    c --> a
  ```
"""
# `mdmark check --text -` の標準出力の、ずれ 1 つの行（`-:{行}: {種類}: {内容}`）の種類
CHECK_LINE_KIND = re.compile(r"^-:\d+: (\S+?):", re.M)
# 表のマーカー（`<!-- table: {JSON} -->`）の JSON の引数
TABLE_MARKER = re.compile(r"^<!-- table: (\{.*\}) -->$", re.M)
# 表のマーカーと、直後の表の見出しの行
MARKED_TABLE = re.compile(r"^<!-- table: (\{.*\}) -->\n(\|.*\|)$", re.M)
# map の範囲の Mermaid のコードブロックと、続く補足
MAP_BLOCK = re.compile(
    r"<!-- map: \{.*?\} -->\n\n```mermaid\n(.*?)\n```(?:\n\n<!-- map-data: (\{.*?\}) -->)?\n\n<!-- /map -->",
    re.S,
)
ANGLE_SCHEMA = """\
type: object
title: 山括弧の文書
properties:
  id: {type: string, title: ID}
  name: {type: string, title: 名前}
  keys:
    title: キー
    x-heading: キー
    x-shape: table
    items:
      properties: {key: {title: 操作}, value: {title: 値}}
  spec:
    type: object
    title: 仕様
    x-heading: 仕様
    x-shape: attributes
    properties: {type: {title: 型}, detail: {title: 詳細}}
  body: {type: string, title: 本文, x-heading: 本文, contentMediaType: text/markdown}
  notes: {type: array, title: 補足, x-heading: 補足, x-shape: list}
  rules:
    title: 規則
    x-heading: 規則
    x-shape: sections
    x-key: name
    items:
      properties: {name: {type: string, title: 名前}, detail: {type: string, title: 説明}}
"""
# 値のまま変わらない記載（`<br>`・URL のリンク・表のマーカー・行内のコード・コードブロック）
ANGLE_KEPT = """\
前<br>後

<https://example.com/>

<!-- table: {"kind": "plain"} -->

| 列 |
| --- |
| 値 |

<!-- /table -->

`<ctrl>` と `` `x` <ctrl> `` を押す

````text
```text
<shift>
```
<shift>
````"""
# 100 文字を超える値の、`<cmd>` の後ろの文字列
ANGLE_LONG_TAIL = " を押す" + "あ" * 120
SYMBOL_SCHEMA = """\
type: object
title: 記号の文書
properties:
  id: {type: string, title: ID}
  name: {type: string, title: 名前}
  keys:
    title: キー
    x-heading: キー
    x-shape: table
    items:
      properties:
        key: {title: 番号}
        value: {title: 値}
        remark: {title: 備考, contentMediaType: text/markdown}
  patterns: {type: array, title: パターン, x-heading: パターン, x-shape: list}
  spec:
    type: object
    title: 仕様
    x-heading: 仕様
    x-shape: attributes
    properties: {pattern: {title: 正規表現}, detail: {title: 詳細}}
  text: {type: string, title: 段落, x-heading: 段落}
  kept: {type: array, title: 変えない記載, x-heading: 変えない記載, x-shape: list}
  body: {type: string, title: 本文, x-heading: 本文, contentMediaType: text/markdown}
  notes:
    type: object
    title: 補足
    x-heading: 補足
    additionalProperties: {type: string, contentMediaType: text/markdown}
  titled: {title: 題名を持つ項目}
  rules:
    title: 規則
    x-heading: 規則
    x-shape: sections
    x-key: name
    items:
      properties: {name: {type: string, title: 名前}, detail: {type: string, title: 説明}}
allOf:
  - properties:
      titled: {type: string, contentMediaType: text/markdown}
      untitled: {type: string, contentMediaType: text/markdown}
"""
# 100 文字を超える値の、`**/src/**/*.ts` の後ろの文字列
SYMBOL_LONG_TAIL = " を参照" + "あ" * 120


def _maps(markdown: str) -> list[tuple[list[str], PlainDict]]:
    """map の範囲ごとの Mermaid の行（前後の空白を除く）と補足（無ければ空）。"""
    return [
        (
            [line.strip() for line in code.splitlines() if line.strip()],
            json.loads(data) if data else {},
        )
        for code, data in MAP_BLOCK.findall(markdown)
    ]


def _sample(*extra: PlainDict, doc_1: PlainDict | None = None) -> list[PlainDict]:
    """文書 1・文書 2 と、`extra` の文書の並びを作る。"""
    return [
        doc_1 or doc("doc-1", "docs/doc-1.yaml", data=TABLE_DATA, updated=UPDATED),
        doc("doc-2", "docs/doc-2.yaml", data={"id": "doc-2", "name": "文書 2"}),
        *extra,
    ]


def _page_changes(items: PlainValue) -> dict[str, str | None]:
    """サイドバーの項目の入れ子をたどり、page の文書のパスと変化を対応させる。"""
    changes: dict[str, str | None] = {}
    for item in map(as_mapping, as_sequence(items)):
        if item["kind"] == "page":
            change = item["change"]
            changes[str(item["path"])] = None if change is None else str(change)
        changes.update(_page_changes(item["items"]))
    return changes


def _outline(items: PlainValue) -> list[PlainValue]:
    """サイドバーの項目を、page は文書のパス、group は（名前, 中の並び）にした入れ子にする。"""
    return [
        item["path"] if item["kind"] == "page" else (item["title"], _outline(item["items"]))
        for item in map(as_mapping, as_sequence(items))
    ]


def test_normal(real_index: RealIndex, make_server: Callable[..., ServerEnv]) -> None:
    """一番左のタブの一番上の文書と、文書のパスで指した文書を返却する（正常系）。"""
    # 準備
    real_index.serve("sample", IndexSource(docs={None: _sample()}, nav=NAV))
    env = make_server(real_index)
    # 実行
    top = env.client.get("/_api/sources/sample/docs")
    second = env.client.get("/_api/sources/sample/docs/docs/doc-2")
    # 検証
    body = top.json()
    assert top.status_code == 200
    assert body["path"] == "docs/doc-1"
    assert [tab["title"] for tab in body["tabs"]] == ["規約", "補足"]
    assert [tab["active"] for tab in body["tabs"]] == [True, False]
    assert "## 項目" in body["markdown"]
    assert "| キー | 名称 | 備考 |" in body["markdown"]
    assert len(body["tableKeys"]) == 1
    assert body["conversionError"] is None
    assert body["diff"] is None
    assert set(_page_changes(body["tabs"][0]["items"]).values()) == {None}
    assert datetime.fromisoformat(body["updatedAt"]) == datetime.fromisoformat(UPDATED)
    assert second.status_code == 200
    assert "# 文書 2" in second.json()["markdown"]


def test_normal_when_nav_missing(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """nav が無い配信元は種類ごとにタブを作り、文書をフォルダでまとめる（正常系）。"""
    # 準備
    documents = [
        doc("doc-1", "docs/doc-1.yaml"),
        doc("lang-index", "docs/lang/index.yaml"),
        doc("ts", "docs/lang/ts.yaml"),
        doc("py-style", "docs/lang/py/style.yaml"),
        doc("n-1", "notes/n-1.yaml", kind="memo"),
    ]
    rows = [row("sample", ["docs/**/*.yaml"]), row("memo", ["notes/*.yaml"], title="メモ")]
    real_index.serve("plain", IndexSource(documents=rows, docs={None: documents}))
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/plain/docs")
    # 検証
    tabs = response.json()["tabs"]
    assert response.status_code == 200
    assert [tab["title"] for tab in tabs] == ["sample", "メモ"]
    assert _outline(tabs[0]["items"]) == [
        "docs/doc-1",
        ("lang", ["docs/lang/index", "docs/lang/ts", ("py", ["docs/lang/py/style"])]),
    ]
    assert _outline(tabs[1]["items"]) == ["notes/n-1"]


def test_normal_when_ref_given(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """ref のリビジョンの文書を返却する（正常系）。"""
    # 準備
    renamed = doc("doc-1", "docs/doc-1.yaml", data={"id": "doc-1", "name": "新しい名前"})
    real_index.serve("sample", IndexSource(docs={None: _sample(doc_1=renamed), "old": _sample()}))
    env = make_server(real_index)
    # 実行
    at_old = env.client.get("/_api/sources/sample/docs/docs/doc-1", params={"ref": "old"})
    at_default = env.client.get("/_api/sources/sample/docs/docs/doc-1")
    # 検証
    assert at_old.status_code == 200
    assert "# 文書 1" in at_old.json()["markdown"]
    assert at_old.json()["ref"] == "old"
    assert "# 新しい名前" in at_default.json()["markdown"]
    assert at_default.json()["ref"] == "develop"


def test_normal_when_diff_given(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """diff のリビジョンから変わった項目と、サイドバーの page ごとの変化を返却する（正常系）。"""
    # 準備
    parent = _sample(doc("doc-3", "docs/doc-3.yaml"))
    renamed = doc(
        "doc-1", "docs/doc-1.yaml", data={**TABLE_DATA, "name": "新しい名前"}, version="v-new"
    )
    changed = _sample(doc("doc-4", "docs/doc-4.yaml"), doc_1=renamed)
    real_index.serve(
        "sample", IndexSource(docs={None: changed, "changed": changed, "parent": parent})
    )
    env = make_server(real_index)
    # 実行
    response = env.client.get(
        "/_api/sources/sample/docs/docs/doc-1", params={"ref": "changed", "diff": "parent"}
    )
    # 検証
    body = response.json()
    assert response.status_code == 200
    assert body["diff"] == {"base": "parent", "change": "modified", "changedItems": ["name"]}
    assert "# 新しい名前" in body["markdown"]
    assert _page_changes(body["tabs"][0]["items"]) == {
        "docs/doc-1": "modified",
        "docs/doc-2": None,
        "docs/doc-3": "deleted",
        "docs/doc-4": "added",
    }


def _custom_source(**overrides: object) -> IndexSource:
    """`converters[]` を指す行 custom と、埋め込みのマーカーを持つ本文の行 guide を持つ配信元を作る。"""
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("custom", ["custom/*.yaml"], converter="md"),
        row("guide", ["guide/files.yaml"], records="files"),
    ]
    documents = _sample(
        doc("c-1", "custom/c-1.yaml", kind="custom", data={"id": "c-1", "name": "カスタム 1"}),
        doc(
            "guide/intro.md",
            "guide/files.yaml",
            kind="guide",
            record_index=0,
            body_path="guide/intro.md",
            body="# 案内\n\n<!-- embed: data/rows.yaml#rows -->\n",
            data={"path": "intro.md"},
        ),
    )
    values: dict[str, object] = {"documents": rows, "docs": {None: documents}, **overrides}
    construct = cast("Callable[..., IndexSource]", IndexSource)
    return construct(**values)


def test_normal_when_custom_converter(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """project-index の変換の結果と、埋め込みのマーカーの表を返却する（正常系）。"""
    # 準備
    rows_doc = doc(
        "rows", "data/rows.yaml", kind="data", data={"rows": [{"colA": "値A", "colB": "値B"}]}
    )
    details = {
        "custom/c-1.yaml": {"markdown": "# カスタム変換: カスタム 1\n"},
        "data/rows.yaml": {"document": rows_doc},
    }
    source = _custom_source(details=details)
    # 埋め込みの元の文書は、本物の project-index が配信する行に配置する
    source.documents.append(row("data", ["data/*.yaml"], {"type": "object"}))
    real_index.serve("custom", source)
    env = make_server(real_index)
    # 実行
    converted = env.client.get("/_api/sources/custom/docs/custom/c-1")
    embedded = env.client.get("/_api/sources/custom/docs/guide/files/guide/intro.md")
    # 検証
    assert converted.status_code == 200
    assert "# カスタム変換: カスタム 1" in converted.json()["markdown"]
    assert embedded.status_code == 200
    assert "| colA | colB |" in embedded.json()["markdown"]
    assert "embed:" not in embedded.json()["markdown"]


# 項目の `group` と `name` を見出し、`body` を本文にし、`related` の文書の ID を `id:` のリンクの一覧にする変換のスクリプト。
# `group` の見出しは続く項目の中で最初の 1 回だけ出力し、`id` が `hidden-` で始まる項目は出力しない
ITEMS_CONVERTER = """\
import json, sys

value = json.loads(sys.stdin.read())
print(f"# {value['name']}")
group = None
for item in value.get("items", []):
    if item["id"].startswith("hidden-"):
        continue
    if item["group"] != group:
        group = item["group"]
        print(f"\\n## {group}")
    print(f"\\n### {item['name']}\\n\\n{item['body']}")
for target in value.get("related", []):
    print(f"\\n- [{target}](id:{target})")
"""
NOTES_SCHEMA = """\
type: object
title: 項目の文書
properties:
  id: {type: string, title: ID}
  name: {type: string, title: 名前}
  items:
    type: array
    title: 項目
    x-shape: sections
    x-key: name
    items:
      properties:
        id: {type: string, title: ID}
        group: {type: string, title: 分類, x-hidden: true}
        name: {type: string, title: 名前}
        body: {type: string, title: 本文}
  related: {type: array, title: 関連}
"""
# 書き換える記載と、書き換えない記述例（行内のコードと、3 つのバッククォートの囲みを中に持つ 4 つのバッククォートの囲み）
CONVERTED_BODY = """\
[文書 11](id:note-11) と [項目](id:note-11#detail-01) と [無い文書](id:no-such-doc)

[設定](../project-index.yaml) と ![図](./assets/fig.png)
"""
CODE_EXAMPLES = """\
`[コード](id:note-11)`

````md
```md
[ブロック](id:note-11)
```
[囲みの中](id:note-11)
````
"""


def _converted_source() -> IndexSource:
    """項目を見出しにする変換を指す行 notes と、その文書 10・文書 11 を持つ配信元を作る。"""
    source = _custom_source(
        github="example/custom",
        files={
            None: {
                "scripts/convert.py": ITEMS_CONVERTER.encode(),
                "docs/assets/fig.png": b"\x89PNG\r\n\x1a\n",
            }
        },
    )
    source.documents[0] = row("sample", ["docs/doc-*.yaml"])
    source.documents.append(
        row("notes", ["docs/note-*.yaml"], as_mapping(load_yaml(NOTES_SCHEMA)), converter="md")
    )
    note_10: PlainDict = {
        "id": "note-10",
        "name": "文書 10",
        "items": [
            {"id": "link-01", "group": "リンク", "name": "リンクと画像", "body": CONVERTED_BODY},
            {"id": "code-01", "group": "リンク", "name": "記述例", "body": CODE_EXAMPLES},
        ],
        "related": ["plain/doc-1"],
    }
    note_11: PlainDict = {
        "id": "note-11",
        "name": "準備",
        "items": [
            {"id": "prepare-01", "group": "詳細の手順", "name": "準備", "body": "準備の本文"},
            {"id": "hidden-01", "group": "詳細の手順", "name": "確認", "body": "出力しない本文"},
            {"id": "detail-01", "group": "詳細の手順", "name": "詳細の手順", "body": "手順の本文"},
            {"id": "check-01", "group": "確認", "name": "確認", "body": "確認の本文"},
        ],
    }
    source.docs[None] = [
        *source.docs[None],
        doc("note-10", "docs/note-10.yaml", kind="notes", data=note_10),
        doc("note-11", "docs/note-11.yaml", kind="notes", data=note_11),
    ]
    return source


def test_normal_when_custom_converter_link_resolved(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """変換スクリプトの出力の `id:` のリンク・画像・配信していない先へのリンクを書き換える（正常系）。"""
    # 準備
    real_index.serve("plain", IndexSource(docs={None: _sample()}))
    real_index.serve("custom", _converted_source())
    env = make_server(real_index)
    refs = cast(
        "dict[str, list[dict[str, str]]]",
        env.client.get("/_api/sources/custom/refs", params={"commits": 0}).json(),
    )
    commit = next(branch["commit"] for branch in refs["branches"] if branch["name"] == "develop")
    # 実行
    response = env.client.get("/_api/sources/custom/docs/docs/note-10")
    # 検証
    markdown = cast("str", response.json()["markdown"])
    assert response.status_code == 200
    assert response.json()["conversionError"] is None
    assert "[文書 11](note-11.yaml)" in markdown
    assert "[項目](note-11.yaml#detail-01)" in markdown
    assert "- [plain/doc-1](/plain/docs/doc-1.yaml)" in markdown
    assert f"[設定](https://github.com/example/custom/blob/{commit}/project-index.yaml)" in markdown
    assert f"![図](/_api/sources/custom/files/docs/assets/fig.png?ref={commit})" in markdown
    # 無い文書へのリンクと、コードの中のリンクは書き換わらない
    assert "[無い文書](id:no-such-doc)" in markdown
    assert CODE_EXAMPLES in markdown


def test_normal_when_item_anchors_returned(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """変換スクリプトの文書の項目の `id` から、本文の見出しの ID への対応を返却する（正常系）。"""
    # 準備
    real_index.serve("sample", IndexSource(docs={None: _sample()}))
    real_index.serve("custom", _converted_source())
    env = make_server(real_index)
    # 実行
    converted = env.client.get("/_api/sources/custom/docs/docs/note-11")
    schema_driven = env.client.get("/_api/sources/sample/docs/docs/doc-1")
    # 検証
    assert converted.status_code == 200
    assert converted.json()["conversionError"] is None
    # 見出しにならない `hidden-01` は含めず、その後ろの `detail-01` の対応は欠けない
    assert converted.json()["itemAnchors"] == {
        "prepare-01": "準備",
        "detail-01": "詳細の手順-1",
        "check-01": "確認-1",
    }
    assert schema_driven.status_code == 200
    assert schema_driven.json()["itemAnchors"] == {}


def test_normal_when_conversion_failed(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """project-index が返却した変換の失敗と読み込めなかった YAML を conversionError に入れる（正常系）。"""
    # 準備（custom の converters[] のスクリプトは終了コード 1 で終わる）
    failure = {"reason": "exit", "kind": "custom", "detail": "終了コード 1"}
    source = _custom_source(details={"custom/c-1.yaml": {"failure": failure}})
    source.docs[None] = [item for item in source.docs[None] if item["id"] != "doc-1"]
    source.unreadable = [
        {
            "reason": "invalid_yaml",
            "kind": "sample",
            "detail": "閉じていない",
            "file": "docs/doc-1.yaml",
            "line": 1,
            "column": 1,
        }
    ]
    real_index.serve("custom", source)
    env = make_server(real_index)
    # 実行
    failed = env.client.get("/_api/sources/custom/docs/custom/c-1")
    schema_driven = env.client.get("/_api/sources/custom/docs/docs/doc-2")
    unreadable = env.client.get("/_api/sources/custom/docs/docs/doc-1")
    # 検証
    error = failed.json()["conversionError"]
    assert failed.status_code == 200
    assert failed.json()["markdown"] is None
    assert (error["reason"], error["kind"]) == ("exit", "custom")
    assert "scripts/convert_fail.py" in error["script"]
    assert "変換に失敗しました" in error["detail"]
    assert schema_driven.status_code == 200
    assert "# 文書 2" in schema_driven.json()["markdown"]
    broken = unreadable.json()["conversionError"]
    assert unreadable.status_code == 200
    assert unreadable.json()["markdown"] is None
    assert (broken["reason"], broken["file"], broken["line"], broken["column"]) == (
        "invalid_yaml",
        "docs/doc-1.yaml",
        1,
        1,
    )
    # sample の行は title を持たないため、行の ID が行の名前になる
    assert (unreadable.json()["name"], unreadable.json()["kindTitle"]) == ("docs/doc-1", "sample")


def test_normal_when_not_in_nav(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """`nav` のどのタブにも並べていない文書も、文書の名前と文書の行の `title` を返却する（正常系）。"""
    # 準備（memo・log の行は nav のどのタブにも並べない。log の行は title を持たない）
    log_schema = {"type": "object", "properties": {"id": {"type": "string"}}}
    source = IndexSource(
        documents=[
            row("sample", ["docs/*.yaml"], title="サンプル"),
            row("memo", ["memo/*.yaml"], title="メモ"),
            row("log", ["log/*.yaml"], schema=log_schema),
        ],
        docs={
            None: _sample(
                doc("m1", "memo/m1.yaml", kind="memo", data={"id": "m1", "name": "メモ 1"}),
                doc("l1", "log/l1.yaml", kind="log", data={"id": "l1"}),
            )
        },
        nav=NAV,
    )
    real_index.serve("sample", source)
    env = make_server(real_index)
    # 実行
    memo = env.client.get("/_api/sources/sample/docs/memo/m1")
    log = env.client.get("/_api/sources/sample/docs/log/l1")
    listed = env.client.get("/_api/sources/sample/docs/docs/doc-1")
    # 検証
    assert memo.status_code == 200
    assert [tab["title"] for tab in memo.json()["tabs"]] == ["規約", "補足"]
    assert [tab["active"] for tab in memo.json()["tabs"]] == [False, False]
    assert (memo.json()["name"], memo.json()["kindTitle"]) == ("メモ 1", "メモ")
    assert log.status_code == 200
    assert (log.json()["name"], log.json()["kindTitle"]) == ("l1", "log")
    assert (listed.json()["name"], listed.json()["kindTitle"]) == ("文書 1", "サンプル")


def test_error_when_not_found(real_index: RealIndex, make_server: Callable[..., ServerEnv]) -> None:
    """無い配信元・リビジョン・文書を断り、何が無いかを返却する（異常系）。"""
    # 準備
    real_index.serve("sample", IndexSource(docs={None: _sample()}))
    real_index.serve(
        "broken",
        IndexSource(errors=[{"path": "documents[0].paths", "reason": "必須のキーが無い"}]),
    )
    env = make_server(real_index)
    # 実行
    no_doc = env.client.get("/_api/sources/sample/docs/no-such-doc")
    no_ref = env.client.get("/_api/sources/sample/docs", params={"ref": "no-such-branch"})
    not_served = env.client.get("/_api/sources/broken/docs")
    unknown = env.client.get("/_api/sources/unknown/docs")
    # 検証
    assert no_doc.status_code == 404
    assert (no_doc.json()["missing"], no_doc.json()["value"]) == ("doc", "no-such-doc")
    assert no_ref.status_code == 404
    assert (no_ref.json()["missing"], no_ref.json()["value"]) == ("ref", "no-such-branch")
    assert not_served.status_code == 404
    assert not_served.json()["missing"] == "not_served"
    assert [error["path"] for error in not_served.json()["errors"]] == ["documents[0].paths"]
    assert unknown.status_code == 404
    assert (unknown.json()["missing"], unknown.json()["value"]) == ("source", "unknown")


def test_normal_when_nav_filtered_by_tags(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """auto の filter に該当する文書だけをタブのサイドバーに並べる（正常系）。"""
    # 準備
    nav = {
        "tabs": [
            {
                "title": "mcp",
                "items": [
                    {
                        "auto": {
                            "document": "sample",
                            "filter": {
                                "and": [
                                    {"field": "tags", "op": "eq", "values": ["mcp"]},
                                    {"not": {"field": "tags", "op": "eq", "values": ["設計"]}},
                                ]
                            },
                        }
                    }
                ],
            },
            {"title": "すべて", "items": [{"auto": {"document": "sample"}}]},
        ]
    }
    documents = [
        doc(
            f"doc-{n}",
            f"docs/doc-{n}.yaml",
            data={"id": f"doc-{n}", "name": f"文書 {n}", "tags": tags},
        )
        for n, tags in [(1, ["mcp"]), (2, ["mcp", "設計"]), (3, ["設計"])]
    ]
    real_index.serve("sample", IndexSource(docs={None: documents}, nav=nav))
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    # 検証
    tabs = {tab["title"]: tab for tab in response.json()["tabs"]}
    assert response.status_code == 200
    assert list(_page_changes(tabs["mcp"]["items"])) == ["docs/doc-1"]
    assert list(_page_changes(tabs["すべて"]["items"])) == [
        "docs/doc-1",
        "docs/doc-2",
        "docs/doc-3",
    ]


def _alias(doc_id: str, path: str, kind: str, **values: PlainValue) -> PlainDict:
    """`alias_type` を持つ行の文書を作る。"""
    data = {"id": doc_id, **values}
    return doc(doc_id, path, kind=kind, data=data, metadata=data)


def test_normal_when_aliases_returned(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """alias_type を持つ行の文書のエイリアスを文書といっしょに返却する（正常系）。"""
    # 準備
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("terms", ["terms/*.yaml"], aliasType="term"),
        row("refs", ["refs/*.yaml"], aliasType="doc"),
    ]
    documents = _sample(
        _alias(
            "scope",
            "terms/scope.yaml",
            "terms",
            alias_type="term",
            name="作業範囲",
            aliases=["scope", "担当範囲"],
            avoid=["担当領域"],
            description="触ってよい範囲",
        ),
        _alias(
            "settings",
            "refs/settings.yaml",
            "refs",
            alias_type="doc",
            name="設定のリファレンス",
            aliases=["settings"],
            description="設定のキーの一覧",
        ),
    )
    real_index.serve("sample", IndexSource(documents=rows, docs={None: documents}))
    real_index.serve("plain", IndexSource(docs={None: _sample()}))
    env = make_server(real_index)
    # 実行
    with_aliases = env.client.get("/_api/sources/sample/docs/docs/doc-1")
    without = env.client.get("/_api/sources/plain/docs")
    # 検証
    aliases = {item["name"]: item for item in with_aliases.json()["aliases"]}
    term = aliases["作業範囲"]
    ref = aliases["設定のリファレンス"]
    assert with_aliases.status_code == 200
    assert (term["aliasType"], term["aliases"], term["avoid"]) == (
        "term",
        ["scope", "担当範囲"],
        ["担当領域"],
    )
    assert term["description"] == "触ってよい範囲"
    assert (ref["aliasType"], ref["aliases"]) == ("doc", ["settings"])
    assert ref.get("avoid") is None
    assert without.status_code == 200
    assert without.json()["aliases"] == []


def test_normal_when_body_path_given(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """管理用の YAML の行の文書に bodyPath を返却し、本文のファイルのパスで指した文書を返却する（正常系）。"""
    # 準備
    rows = [row("sample", ["docs/*.yaml"]), row("notes", ["notes/files.yaml"], records="files")]
    notes = [
        doc(
            f"notes/{name}.md",
            "notes/files.yaml",
            kind="notes",
            record_index=index,
            body_path=f"notes/{name}.md",
            body=f"# {name.upper()} の本文\n",
            data={"path": f"{name}.md"},
        )
        for index, name in enumerate(["a", "b"])
    ]
    real_index.serve("sample", IndexSource(documents=rows, docs={None: _sample(*notes)}))
    env = make_server(real_index)
    # 実行
    by_page = env.client.get("/_api/sources/sample/docs/notes/files/notes/a.md")
    by_body_path = env.client.get("/_api/sources/sample/docs/notes/b.md")
    plain = env.client.get("/_api/sources/sample/docs/docs/doc-1")
    # 検証
    assert by_page.status_code == 200
    assert (by_page.json()["bodyPath"], by_page.json()["path"]) == (
        "notes/a.md",
        "notes/files/notes/a.md",
    )
    assert by_body_path.status_code == 200
    assert by_body_path.json()["path"] == "notes/files/notes/b.md"
    assert "# B の本文" in by_body_path.json()["markdown"]
    assert by_body_path.json()["bodyPath"] == "notes/b.md"
    assert plain.status_code == 200
    assert plain.json()["bodyPath"] is None


def test_normal_when_nav_grouped_by_folder(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """group_by: '@folder' の auto が、手で記載した page の文書を除いてフォルダごとの group を作る（正常系）。"""
    # 準備
    nav = {
        "tabs": [
            {
                "title": "ルール",
                "items": [
                    {"page": "rules/common"},
                    {"auto": {"document": "rules", "group_by": "@folder"}},
                ],
            }
        ]
    }
    rules = [
        doc(doc_id, path, kind="rules")
        for doc_id, path in [
            ("common", "rules/common.yaml"),
            ("lang-index", "rules/lang/index.yaml"),
            ("ts", "rules/lang/ts.yaml"),
            ("py-style", "rules/lang/py/style.yaml"),
        ]
    ]
    rows = [row("sample", ["docs/*.yaml"]), row("rules", ["rules/**/*.yaml"])]
    real_index.serve("sample", IndexSource(documents=rows, docs={None: _sample(*rules)}, nav=nav))
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    # 検証
    tabs = {tab["title"]: tab for tab in response.json()["tabs"]}
    assert response.status_code == 200
    assert _outline(tabs["ルール"]["items"]) == [
        "rules/common",
        ("lang", ["rules/lang/index", "rules/lang/ts", ("py", ["rules/lang/py/style"])]),
    ]


def test_normal_when_nav_files_index_grouped_by_folder(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """group_by: '@folder' の auto が、管理用の YAML の行の文書を、並べる文書に共通するフォルダを起点にフォルダごとの group に分ける（正常系）。"""
    # 準備
    auto = {"document": "code", "group_by": "@folder"}
    app_filter = {"field": "id", "op": "prefix", "values": ["code/app/"]}
    nav = {
        "tabs": [
            {"title": "コード", "items": [{"auto": auto}]},
            {"title": "アプリ", "items": [{"auto": {**auto, "filter": app_filter}}]},
        ]
    }
    rows = [row("sample", ["docs/*.yaml"]), row("code", ["code/files.yaml"], records="files")]
    code = [
        doc(
            f"code/{path}",
            "code/files.yaml",
            kind="code",
            record_index=index,
            body_path=f"code/{path}",
            data={"path": path},
        )
        for index, path in enumerate(["top.py", "app/main.py", "app/api/route.py", "lib/util.py"])
    ]
    real_index.serve("sample", IndexSource(documents=rows, docs={None: _sample(*code)}, nav=nav))
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    # 検証
    body = cast("PlainMapping", response.json())
    tabs = {str(tab["title"]): tab for tab in map(as_mapping, as_sequence(body["tabs"]))}
    assert response.status_code == 200
    assert _outline(tabs["コード"]["items"]) == [
        "code/files/code/top.py",
        (
            "app",
            ["code/files/code/app/main.py", ("api", ["code/files/code/app/api/route.py"])],
        ),
        ("lib", ["code/files/code/lib/util.py"]),
    ]
    assert _outline(tabs["アプリ"]["items"]) == [
        "code/files/code/app/main.py",
        ("api", ["code/files/code/app/api/route.py"]),
    ]


def test_normal_when_nav_folder_depth_limited(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """folder_depth を指定した group_by: '@folder' の auto が、上限より深いフォルダの文書を上限の階層の group に入れる（正常系）。"""
    # 準備
    auto = {"document": "code", "group_by": "@folder", "folder_depth": 1}
    nav = {"tabs": [{"title": "コード", "items": [{"auto": auto}]}]}
    rows = [row("sample", ["docs/*.yaml"]), row("code", ["code/files.yaml"], records="files")]
    code = [
        doc(
            f"code/{path}",
            "code/files.yaml",
            kind="code",
            record_index=index,
            body_path=f"code/{path}",
            data={"path": path},
        )
        for index, path in enumerate(["top.py", "app/main.py", "app/api/route.py", "lib/util.py"])
    ]
    real_index.serve("sample", IndexSource(documents=rows, docs={None: _sample(*code)}, nav=nav))
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    # 検証
    body = cast("PlainMapping", response.json())
    tabs = {str(tab["title"]): tab for tab in map(as_mapping, as_sequence(body["tabs"]))}
    assert response.status_code == 200
    assert _outline(tabs["コード"]["items"]) == [
        "code/files/code/top.py",
        ("app", ["code/files/code/app/api/route.py", "code/files/code/app/main.py"]),
        ("lib", ["code/files/code/lib/util.py"]),
    ]


def test_normal_when_nav_grouped_by_common_keys(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """group_by に共通のキーと行の metadata で対応付けたキーを指定した auto が、値ごとの group を作る（正常系）。"""
    # 準備
    schema = {
        "type": "object",
        "title": "サンプル",
        "properties": {
            "id": {"type": "string", "title": "ID"},
            "name": {"type": "string", "title": "名前"},
            "main_tags": {"type": "array", "title": "主題", "items": {"type": "string"}},
            "分類": {"type": "string", "title": "分類"},
        },
    }
    nav = {
        "tabs": [
            {"title": "主題", "items": [{"auto": {"document": "sample", "group_by": "main_tags"}}]},
            {"title": "分類", "items": [{"auto": {"document": "sample", "group_by": "category"}}]},
        ]
    }
    rows = [row("sample", ["docs/*.yaml"], schema, metadata={"category": "分類"})]
    documents = [
        doc(
            "doc-1",
            "docs/doc-1.yaml",
            data={"id": "doc-1", "name": "文書 1", "main_tags": ["topic:a"], "分類": "x"},
        ),
        doc(
            "doc-2",
            "docs/doc-2.yaml",
            data={"id": "doc-2", "name": "文書 2", "main_tags": ["topic:b"], "分類": "x"},
        ),
        doc("doc-3", "docs/doc-3.yaml", data={"id": "doc-3", "name": "文書 3"}),
    ]
    real_index.serve("sample", IndexSource(documents=rows, docs={None: documents}, nav=nav))
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    # 検証
    tabs = {tab["title"]: tab for tab in response.json()["tabs"]}
    assert response.status_code == 200
    assert _outline(tabs["主題"]["items"]) == [
        ("a", ["docs/doc-1"]),
        ("b", ["docs/doc-2"]),
        ("その他", ["docs/doc-3"]),
    ]
    assert _outline(tabs["分類"]["items"]) == [
        ("x", ["docs/doc-1", "docs/doc-2"]),
        ("その他", ["docs/doc-3"]),
    ]


def test_normal_when_nav_grouped_by_main_tag_path(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """group_by に主題のタグの項目のパスを指定した auto が、接頭辞を除いた名前の group を作り、同じ名前になるタグの文書を 1 つの group にまとめる（正常系）。"""
    # 準備
    schema = {
        "type": "object",
        "title": "サンプル",
        "properties": {
            "id": {"type": "string", "title": "ID"},
            "name": {"type": "string", "title": "名前"},
            "tags": {
                "type": "array",
                "title": "タグ",
                "items": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string", "title": "名前"},
                        "main": {"type": "boolean", "title": "主題"},
                    },
                },
            },
        },
    }
    nav = {"tabs": [{"title": "主題のタグ", "items": [{"auto": {"group_by": "tags[main].name"}}]}]}
    metadata = {"tags": "tags[].name", "main_tags": "tags[main].name"}
    rows = [row("sample", ["docs/*.yaml"], schema, metadata=metadata)]
    documents = [
        doc(
            "doc-1",
            "docs/doc-1.yaml",
            data={"id": "doc-1", "name": "文書 1", "tags": [{"name": "topic:a", "main": True}]},
        ),
        doc(
            "doc-2",
            "docs/doc-2.yaml",
            data={"id": "doc-2", "name": "文書 2", "tags": [{"name": "action:a", "main": True}]},
        ),
        doc(
            "doc-3",
            "docs/doc-3.yaml",
            data={"id": "doc-3", "name": "文書 3", "tags": [{"name": "b", "main": True}]},
        ),
    ]
    real_index.serve("sample", IndexSource(documents=rows, docs={None: documents}, nav=nav))
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    # 検証
    body = cast("PlainMapping", response.json())
    tabs = {str(tab["title"]): tab for tab in map(as_mapping, as_sequence(body["tabs"]))}
    assert response.status_code == 200
    assert _outline(tabs["主題のタグ"]["items"]) == [
        ("a", ["docs/doc-1", "docs/doc-2"]),
        ("b", ["docs/doc-3"]),
    ]


def test_normal_when_nav_grouped_by_tag_prefix(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """group_by に tags.{接頭辞} を指定した auto が、{接頭辞}:{値} の文字列のタグの値ごとの group を作る（正常系）。"""
    # 準備
    schema = {
        "type": "object",
        "title": "サンプル",
        "properties": {
            "id": {"type": "string", "title": "ID"},
            "name": {"type": "string", "title": "名前"},
            "tags": {"type": "array", "title": "タグ", "items": {"type": "string"}},
        },
    }
    nav = {"tabs": [{"title": "PR", "items": [{"auto": {"group_by": "tags.pr"}}]}]}
    rows = [row("sample", ["docs/*.yaml"], schema)]
    documents = [
        doc(
            "doc-1",
            "docs/doc-1.yaml",
            data={"id": "doc-1", "name": "文書 1", "tags": ["topic:a", "pr:1"]},
        ),
        doc(
            "doc-2",
            "docs/doc-2.yaml",
            data={"id": "doc-2", "name": "文書 2", "tags": ["pr:1", "pr:2"]},
        ),
        doc("doc-3", "docs/doc-3.yaml", data={"id": "doc-3", "name": "文書 3"}),
    ]
    real_index.serve("sample", IndexSource(documents=rows, docs={None: documents}, nav=nav))
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    # 検証
    tabs = {tab["title"]: tab for tab in response.json()["tabs"]}
    assert response.status_code == 200
    assert _outline(tabs["PR"]["items"]) == [
        ("1", ["docs/doc-1", "docs/doc-2"]),
        ("2", ["docs/doc-2"]),
        ("その他", ["docs/doc-3"]),
    ]


def _drawn_source() -> IndexSource:
    """図の文書の種類と文書 6・7 を持つ配信元を作る。"""
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("drawn", ["drawn/*.yaml"], as_mapping(load_yaml(DRAWN_SCHEMA))),
    ]
    drawn = [
        doc(doc_id, f"drawn/{doc_id}.yaml", kind="drawn", data=as_mapping(load_yaml(text)))
        for doc_id, text in [("doc-6", DRAWN_DOC), ("doc-7", UNMAPPABLE_DOC)]
    ]
    return IndexSource(documents=rows, docs={None: _sample(*drawn)})


def test_normal_when_schema_document_drawn(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """図を mdmark の map の範囲の Mermaid に、スカラーの並びを「項目 / 値」の表にした Markdown を返却する（正常系）。"""
    # 準備
    real_index.serve("sample", _drawn_source())
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs/drawn/doc-6")
    # 検証
    markdown = response.json()["markdown"]
    maps = _maps(markdown)
    assert response.status_code == 200
    assert markdown.count("<!-- map: ") == 4
    assert len(maps) == 4
    assert "<!-- flow -->" not in markdown
    assert "<!-- sequence -->" not in markdown
    (flow, data), (states, _) = maps[0], maps[1]
    assert flow[0] == "flowchart TD"
    assert 'q["保存するか"]:::question' in flow
    assert 'r["保存する"]:::result' in flow
    start = flow.index('subgraph frame ["判定"]')
    assert flow[start + 1 : flow.index("end", start)] == [
        'q["保存するか"]:::question',
        'r["保存する"]:::result',
    ]
    notes = as_mapping(data["notes"])
    assert as_mapping(notes["q"])["text"] == "保存の判定"
    assert as_mapping(notes["q->r"])["text"] == "保存の判定の詳細"
    assert as_mapping(as_mapping(data["layout"])["q->r"])["line"] == "read"
    assert states[0] == "stateDiagram-v2"
    names = {
        line.split(" as ")[1]: line.split('"')[1] for line in states if line.startswith("state ")
    }
    ids = {name: state_id for state_id, name in names.items()}
    assert f"[*] --> {ids['下書き']}" in states
    assert f"{ids['下書き']} --> {ids['公開']} : 公開する" in states
    assert f"{ids['公開']} --> [*]" in states
    assert "| 種類 | 定期 |" in markdown
    assert "**全件実行**\n\n```bash\nuv run pytest\n```" in markdown
    assert markdown.startswith("# 図の文書 6\n\n図と表で読む文書\n")
    assert "内部メモの値" not in markdown
    # 子が 1 つのみの要素 `a` は本文のラベルを持たず、子が複数ある要素 `b` は本文のラベルを独立した行に持つ
    assert "### a\n\n- 本文 a\n\n### b\n\n**本文**\n\n- 本文 b\n\n**備考**: 備考 b" in markdown
    # 辞書の子は、見出しと同じ文字列のラベルを持たない
    assert "### 前提\n\n- 前提の本文" in markdown
    assert "**前提**" not in markdown
    # 表のマーカーは JSON の記載: 図の元データの表は閉じ、ノードの表は ID の列を隠す
    markers = _table_markers(markdown)
    closed = [marker for marker in markers if marker.get("collapse") == {"open": False}]
    hidden = [
        name
        for marker in closed
        for name, setting in as_mapping(marker.get("columns", {})).items()
        if as_mapping(setting).get("hidden") is True
    ]
    assert closed
    assert hidden == ["ID"] * len(hidden)
    assert hidden
    assert all(" table: data" not in line for line in markdown.splitlines())
    tables = _marked_tables(markdown)
    # 辺の表（`元`・`先` の列を持つ表）のマーカーは `hidden` の列を持たない
    edges = [marker for marker, head in tables if {"元", "先"} <= set(head)]
    assert edges
    assert all(
        "hidden" not in as_mapping(setting)
        for marker in edges
        for setting in as_mapping(marker.get("columns", {})).values()
    )
    # 説明の列を持つ表のマーカーは、説明の列を折り返さない
    described = [marker for marker, head in tables if "説明" in head]
    assert described
    assert all(
        as_mapping(marker["columns"])["説明"] == {"width": {"mode": "nowrap"}}
        for marker in described
    )


def test_normal_when_mermaid_not_mappable(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """map で描けない種類の Mermaid を、Mermaid のコードブロックのまま返却する（正常系）。"""
    # 準備
    real_index.serve("sample", _drawn_source())
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs/drawn/doc-7")
    # 検証
    body = response.json()
    assert response.status_code == 200
    assert "<!-- map" not in body["markdown"]
    assert f"```mermaid\n{UNMAPPABLE_CLASS}\n```" in body["markdown"]
    assert body["conversionError"] is None


def _table_markers(markdown: str) -> list[PlainDict]:
    """本文の表のマーカーの JSON の引数を、出る順に返却する。"""
    return [json.loads(args) for args in TABLE_MARKER.findall(markdown)]


def _marked_tables(markdown: str) -> list[tuple[PlainDict, list[str]]]:
    """本文の表のマーカーの JSON の引数と、直後の表の列名を、出る順に返却する。"""
    return [
        (json.loads(args), [cell.strip() for cell in head.strip("|").split("|")])
        for args, head in MARKED_TABLE.findall(markdown)
    ]


def _er_entity(lines: list[str], name: str) -> list[str]:
    """`erDiagram` の `name` の実体の列の行。"""
    start = lines.index(f"{name} {{")
    return lines[start + 1 : lines.index("}", start)]


def test_normal_when_er_diagram_drawn(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """`x-diagram: er` の項目を、テーブルの列で補った `erDiagram` の map の範囲にする（正常系）。"""
    # 準備
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("er", ["er/*.yaml"], as_mapping(load_yaml(ER_SCHEMA))),
    ]
    er = doc("doc-8", "er/販売.yaml", kind="er", data=as_mapping(load_yaml(ER_DOC)))
    real_index.serve("sample", IndexSource(documents=rows, docs={None: _sample(er)}))
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs/er/販売")
    # 検証
    markdown = cast("str", response.json()["markdown"])
    maps = _maps(markdown)
    assert response.status_code == 200
    assert len(maps) == 1
    assert "<!-- er -->" not in markdown
    lines = maps[0][0]
    assert lines[0] == "erDiagram"
    assert _er_entity(lines, "顧客") == ["bigint id PK", "text email"]
    assert _er_entity(lines, "注文") == ["bigint id PK", 'bigint customer_id FK "参照: 顧客.id"']
    assert _er_entity(lines, "商品") == []
    assert _er_entity(lines, "支払い") == ["bigint id PK", 'bigint customer_id FK "参照: 顧客.id"']
    relations = [line for line in lines if "--" in line]
    assert relations == ['顧客 ||--o{ 注文 : "注文する"', '顧客 ||--o{ 支払い : ""']
    assert r"product\_id" in markdown.split("<!-- /map -->")[1]
    # 図の元データの表は、`collapse.open` が `false` の JSON の表のマーカーで閉じる
    assert any(marker.get("collapse") == {"open": False} for marker in _table_markers(markdown))


def test_normal_when_diagrams_checked(
    real_index: RealIndex, make_server: Callable[..., ServerEnv], tmp_path: Path
) -> None:
    """線がノードを横切りやすい構造の図を、mdmark の点検で書き方の警告が出ない map の範囲にする（正常系）。"""
    # 準備
    config = tmp_path / "mdmark.config.yaml"
    # 画面が `mount` に指定するのと同じ map の設定を指定する（JSON は YAML として読める）
    config.write_text(json.dumps({"map": MDMARK_MAP}, ensure_ascii=False), encoding="utf-8")
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("drawn", ["drawn/*.yaml"], as_mapping(load_yaml(DRAWN_SCHEMA))),
    ]
    crossing = doc(
        "doc-9", "drawn/doc-9.yaml", kind="drawn", data=as_mapping(load_yaml(CROSSING_DOC))
    )
    real_index.serve("sample", IndexSource(documents=rows, docs={None: _sample(crossing)}))
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs/drawn/doc-9")
    markdown = response.json()["markdown"]
    checked = subprocess.run(
        [
            "npx",
            "-y",
            f"github:shuhei1101/mdmark#{read_mdmark_version()}",
            "check",
            "--text",
            "-",
            "--config",
            str(config),
        ],
        input=markdown,
        capture_output=True,
        timeout=DOWNLOAD_WAIT_SEC,
        text=True,
        cwd=REPO_ROOT,
        check=False,
    )
    # 検証
    assert response.status_code == 200
    assert markdown.count("<!-- map: ") == 3
    # 点検を終えた: 最後に `ずれ {件数} 件` の行がある
    assert "ずれ" in checked.stdout, checked.stderr
    # ずれが 0 件（表のマーカーの前の記載方法の `legacy_mark` も無い）
    assert CHECK_LINE_KIND.findall(checked.stdout) == [], checked.stdout


def test_normal_when_id_link_resolved(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """本文の `id:` のリンクを、同じ配信元の文書と、その項目の見出しのアンカーへのリンクにする（正常系）。"""
    # 準備
    source = _drawn_source()
    linked = doc("doc-1", "docs/doc-1.yaml", data=as_mapping(load_yaml(LINKED_DOC)))
    source.docs[None] = [linked, *source.docs[None][1:]]
    real_index.serve("sample", source)
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs/docs/doc-1")
    # 検証
    body = response.json()
    assert response.status_code == 200
    assert "[文書 2](doc-2.yaml)" in body["markdown"]
    assert "[項目](../drawn/doc-6.yaml#処理の流れ)" in body["markdown"]
    assert "[無い項目](../drawn/doc-6.yaml)" in body["markdown"]
    assert "[無い文書](id:no-such-doc)" in body["markdown"]
    assert "`[コード](id:doc-2)`" in body["markdown"]
    assert body["conversionError"] is None


def test_normal_when_diagram_node_id_link_resolved(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """フロー図の `clicks` と手で記載したフローチャートの `click` の `id:` を、ノードのリンクにする（正常系）。"""
    # 準備
    source = _drawn_source()
    clicked = doc(
        "doc-6", "drawn/doc-6.yaml", kind="drawn", data=as_mapping(load_yaml(CLICKED_DOC))
    )
    linked = doc("doc-1", "docs/doc-1.yaml", data=as_mapping(load_yaml(CLICKED_LINKED_DOC)))
    source.docs[None] = [
        linked,
        *(clicked if item["id"] == "doc-6" else item for item in source.docs[None][1:]),
    ]
    real_index.serve("sample", source)
    env = make_server(real_index)
    # 実行
    drawn = env.client.get("/_api/sources/sample/docs/drawn/doc-6")
    charted = env.client.get("/_api/sources/sample/docs/docs/doc-1")
    # 検証
    assert drawn.status_code == 200
    assert charted.status_code == 200
    flow = next(lines for lines, _ in _maps(drawn.json()["markdown"]) if lines[0] == "flowchart TD")
    assert 'click q "../docs/doc-2.yaml"' in flow
    assert not any(line.startswith(("click r", "click z", "z[")) for line in flow)
    chart = _maps(charted.json()["markdown"])[0][0]
    assert 'click A "../drawn/doc-6.yaml#処理の流れ"' in chart
    assert 'click B href "doc-2.yaml"' in chart
    assert not any(line.startswith("click C") for line in chart)
    assert [line for line in chart if not line.startswith("click")] == [
        line.strip() for line in CLICKED_CHART.splitlines() if not line.strip().startswith("click")
    ]
    for response in (drawn, charted):
        assert not re.search(r'click \S+ (?:href )?"id:', response.json()["markdown"])
        assert response.json()["conversionError"] is None


def test_normal_when_mermaid_click_id_resolved(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """Mermaid のまま返す図の `click` の `id:` を、文書の相対パスと見出しのアンカーにする（正常系）。"""
    # 準備
    source = _drawn_source()
    linked = doc("doc-1", "docs/doc-1.yaml", data=as_mapping(load_yaml(CLASS_LINKED_DOC)))
    source.docs[None] = [linked, *source.docs[None][1:]]
    real_index.serve("sample", source)
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs/docs/doc-1")
    # 検証
    body = response.json()
    assert response.status_code == 200
    block = re.search(r"```mermaid\n(.*?)\n```", body["markdown"], re.S)
    assert block is not None, body["markdown"]
    lines = [line.strip() for line in block.group(1).splitlines()]
    assert lines[0] == "classDiagram"
    assert 'click A href "../drawn/doc-6.yaml#処理の流れ"' in lines
    assert 'click B "../drawn/doc-6.yaml#処理の流れ"' in lines
    assert not any(line.startswith("click C") for line in lines)
    assert 'click D href "https://example.com/"' in lines
    assert "<!-- map" not in body["markdown"]
    assert body["conversionError"] is None


def _decided_source() -> IndexSource:
    """`decisions.folders` に 2 つの話し合いの記録のフォルダを持つ配信元を作る。"""
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("decided", ["decided/*.yaml"], as_mapping(load_yaml(DECIDED_SCHEMA))),
    ]
    decided = doc(
        "doc-8", "decided/doc-8.yaml", kind="decided", data=as_mapping(load_yaml(DECIDED_DOC))
    )
    return IndexSource(
        documents=rows,
        docs={None: _sample(decided)},
        nav=NAV,
        decision_folders=["tmp/a", "tmp/b"],
        decisions={"D-1": 1, "D-2": 2},
        decision_texts={"D-1": "# D-1 の本文\n"},
    )


def test_normal_when_decision_linked(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """`decisions` の ID のうち 1 つのフォルダに決まる ID を、検討事項の文書へのリンクにする（正常系）。"""
    # 準備
    real_index.serve("sample", _decided_source())
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs/decided/doc-8")
    # 検証
    body = response.json()
    markdown = body["markdown"]
    assert response.status_code == 200
    assert "| 項目 1 | [D-1](../_decisions/D-1)・D-2・D-3 |" in markdown
    assert markdown.count("- [D-1](../_decisions/D-1)") == 2
    assert markdown.count("- D-2") == 2
    assert markdown.count("- D-3") == 2
    assert "[D-2]" not in markdown
    assert body["conversionError"] is None


def test_normal_when_decision_document_returned(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """`path` が `_decisions/{ID}` のとき、project-index が返却した検討事項の文書を返却する（正常系）。"""
    # 準備
    real_index.serve("sample", _decided_source())
    env = make_server(real_index)
    before = datetime.now(tz=UTC)
    # 実行
    found = env.client.get("/_api/sources/sample/docs/_decisions/D-1")
    ambiguous = env.client.get("/_api/sources/sample/docs/_decisions/D-2")
    missing = env.client.get("/_api/sources/sample/docs/_decisions/D-3")
    # 検証
    body = found.json()
    assert found.status_code == 200
    assert (body["path"], body["markdown"]) == ("_decisions/D-1", "# D-1 の本文\n")
    assert [tab["active"] for tab in body["tabs"]] == [False, False]
    assert datetime.fromisoformat(body["updatedAt"]) >= before
    assert (body["bodyPath"], body["diff"]) == (None, None)
    assert body["linkRef"] is None
    assert (body["name"], body["kindTitle"]) == ("D-1", None)
    assert ambiguous.status_code == 404
    assert (ambiguous.json()["missing"], ambiguous.json()["value"]) == ("doc", "_decisions/D-2")
    assert missing.status_code == 404
    assert (missing.json()["missing"], missing.json()["value"]) == ("doc", "_decisions/D-3")


def test_error_when_project_index_unreachable(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """project-index につながらなければ 503 を返却し、つながった後は同じ要求が 200 になる（異常系）。"""
    # 準備
    mock_index.serve("sample", IndexSource(docs={None: _sample()}))
    env = make_server(mock_index)
    port = mock_index.port
    mock_index.stop()
    # 実行
    refused = env.client.get("/_api/sources/sample/docs")
    mock_index.start(port)
    recovered = env.client.get("/_api/sources/sample/docs")
    # 検証
    assert refused.status_code == 503
    assert refused.headers["content-type"].startswith("application/problem+json")
    assert refused.json()["projectIndex"]["address"] == mock_index.address
    assert refused.json()["projectIndex"]["reason"]
    assert recovered.status_code == 200


def test_error_when_project_index_disconnected(
    mock_index: MockIndex,
    make_server: Callable[..., ServerEnv],
    caplog: pytest.LogCaptureFixture,
) -> None:
    """project-index が応答の前に接続を切れば、失敗の種類が分かる理由を 503 とログに出力する（異常系）。"""
    # 準備
    mock_index.serve("sample", IndexSource(docs={None: _sample()}))
    env = make_server(mock_index)
    mock_index.resetting = {"/sources/sample/config", "/sources/sample/docs"}
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    # 検証
    assert response.status_code == 503
    assert response.headers["content-type"].startswith("application/problem+json")
    body = as_mapping(cast("PlainValue", response.json()))
    problem = as_mapping(body["projectIndex"])
    reason = str(problem["reason"])
    assert (problem["kind"], problem["address"]) == ("unreachable", mock_index.address)
    assert "ReadError" in reason
    assert "接続を拒否されました" not in reason
    logged = [text for text in caplog.messages if "project-index につながらない" in text]
    assert len(logged) == 1
    assert reason in logged[0]


def test_error_when_source_loading(
    mock_index: MockIndex,
    make_server: Callable[..., ServerEnv],
    caplog: pytest.LogCaptureFixture,
) -> None:
    """project-index が配信元を読み込み中なら、時間を空けた再実行を案内する 503 を返却する（異常系）。"""
    # 準備
    mock_index.serve("sample", IndexSource(docs={None: _sample()}))
    env = make_server(mock_index)
    mock_index.source_loading = True
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    # 検証
    body = as_mapping(cast("PlainValue", response.json()))
    assert response.status_code == 503
    assert response.headers["content-type"].startswith("application/problem+json")
    assert body["projectIndex"] == {
        "address": mock_index.address,
        "reason": SOURCE_LOADING_REASON,
        "kind": "loading",
    }
    assert body["detail"] == (
        "project-index が配信元を読み込み中です。しばらく待ってから、もう一度お試しください。"
    )
    assert body["nextSteps"] == []
    logged = [text for text in caplog.messages if "project-index につながらない" in text]
    assert len(logged) == 1
    assert SOURCE_LOADING_REASON in logged[0]


def test_error_when_project_index_timed_out(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """project-index が文書の取得の制限時間を過ぎても応答しなければ打ち切って 503 を返却する（異常系）。"""
    # 準備（問い合わせごとの制限時間は、文書の取得の制限時間より長くする）
    mock_index.serve("sample", IndexSource(docs={None: _sample()}))
    env = make_server(
        mock_index, timeouts={"project_index": {"read_sec": 10}, "document": {"fetch_sec": 1}}
    )
    mock_index.delay_sec = 3
    started = time.monotonic()
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    # 検証
    elapsed = time.monotonic() - started
    assert response.status_code == 503
    assert response.headers["content-type"].startswith("application/problem+json")
    problem = response.json()["projectIndex"]
    assert problem["kind"] == "timeout"
    assert problem["address"] == mock_index.address
    assert "待つ上限の 1 秒を超えました" in problem["reason"]
    assert "timeouts.document.fetch_sec" in problem["reason"]
    assert elapsed < 2.5


def _times(mock: MockIndex, event: str, path: str) -> list[float]:
    """偽物が `path` の要求を受け付けた・応答した時刻を並べる。"""
    return [at for kind, found, at in mock.timeline if kind == event and found == path]


def test_normal_when_requests_sent_concurrently(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """配信元の設定とリビジョンの一覧を同時に問い合わせ、文書の一覧をリビジョンの一覧の応答の後に問い合わせる（正常系）。"""
    # 準備（問い合わせごとに 1 秒、配信元の設定だけ 2 秒待つ偽物）
    mock_index.serve("sample", IndexSource(docs={None: _sample()}))
    env = make_server(mock_index)
    mock_index.timeline.clear()
    mock_index.delay_sec = 1
    mock_index.path_delays["/sources/sample/config"] = 2
    started = time.monotonic()
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    elapsed = time.monotonic() - started
    # 検証
    config_received = _times(mock_index, "received", "/sources/sample/config")[0]
    refs_received = _times(mock_index, "received", "/sources/sample/refs")[0]
    docs_received = _times(mock_index, "received", "/sources/sample/docs")[0]
    first_answered = min(at for kind, _, at in mock_index.timeline if kind == "answered")
    config_answered = _times(mock_index, "answered", "/sources/sample/config")[0]
    assert response.status_code == 200
    assert response.json()["path"] == "docs/doc-1"
    assert 3 <= elapsed < 4
    assert max(config_received, refs_received) < first_answered
    assert docs_received < config_answered


C0 = "0000000"
C1 = "1111111"
C2 = "2222222"


def _main_refs(commit: str) -> PlainDict:
    """main が `commit` を指すリビジョンの一覧の応答（IF-29）を作る。"""
    return {
        "git": True,
        "defaultRef": "main",
        "branches": [{"name": "main", "commit": commit}],
        "tags": [],
        "commits": [],
    }


def _named(name: str) -> list[PlainDict]:
    """文書 1 の `name` を `name` にした sample の文書の並び。"""
    return _sample(
        doc_1=doc("doc-1", "docs/doc-1.yaml", data={"id": "doc-1", "name": name}, version=name)
    )


def _cached_source() -> IndexSource:
    """main が変更の commit（C1）を指し、親の commit（C0）を持つ配信元 sample。"""
    current = _named("文書 1 の変更後")
    return IndexSource(
        docs={None: current, "main": current, C1: current, C0: _named("文書 1")},
        refs=_main_refs(C1),
    )


def _list_refs(mock: MockIndex, source_id: str = "sample") -> list[str | None]:
    """偽物が受け付けた文書の一覧の要求の `ref` を、受け付けた順に並べる。"""
    found: list[str | None] = []
    for _, raw, _ in mock.received:
        url = urlsplit(raw)
        if url.path == f"/sources/{source_id}/docs":
            found.append(parse_qs(url.query).get("ref", [None])[0])
    return found


def _view(body: PlainMapping) -> PlainDict:
    """応答の本文のうち保持の有無で変わってはいけない項目を取り出す。"""
    return {key: body[key] for key in ("path", "markdown", "tabs", "diff", "ref")}


def test_normal_when_document_list_reused(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """同じ配信元の同じ commit の文書の一覧を保持し、2 回目以降の取得では問い合わせない（正常系）。"""
    # 準備
    mock_index.serve("sample", _cached_source())
    env = make_server(mock_index)
    fresh = make_server(mock_index)
    paths = [
        "/_api/sources/sample/docs/docs/doc-1",
        "/_api/sources/sample/docs/docs/doc-2",
        f"/_api/sources/sample/docs/docs/doc-1?diff={C0}",
        f"/_api/sources/sample/docs/docs/doc-2?diff={C0}",
    ]
    mock_index.received.clear()
    # 実行
    responses = [env.client.get(path) for path in paths]
    listed = _list_refs(mock_index)
    expected = [_view(fresh.client.get(path).json()) for path in paths[1:]]
    # 検証
    assert [response.status_code for response in responses] == [200, 200, 200, 200]
    assert sorted(str(ref) for ref in listed) == [C0, C1]
    assert [_view(response.json()) for response in responses[1:]] == expected
    assert responses[0].json()["ref"] == "main"


class _Response(Protocol):
    """同時に送信した取得の応答のうち、確認に使用するステータスと本文。"""

    @property
    def status_code(self) -> int: ...

    def json(self) -> PlainValue: ...


def _send_together(env: ServerEnv, paths: list[str]) -> list[_Response]:
    """`paths` の取得を別々のスレッドで同時に送信し、応答を並べる。"""
    responses: dict[int, _Response] = {}

    def _get(index: int, path: str) -> None:
        responses[index] = env.client.get(path)

    threads = [threading.Thread(target=_get, args=(n, p)) for n, p in enumerate(paths)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=THREAD_WAIT_SEC)
    return [responses[n] for n in range(len(paths))]


def test_normal_when_document_list_shared(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """同じ組の文書の一覧を取得している間に届いた取得は、その問い合わせの結果を共有する（正常系）。"""
    # 準備（文書の一覧の問い合わせだけ 1 秒待つ偽物）
    mock_index.serve("sample", _cached_source())
    mock_index.path_delays["/sources/sample/docs"] = 1
    paths = [
        f"/_api/sources/sample/docs/docs/doc-1?ref=main&diff={C0}",
        f"/_api/sources/sample/docs/docs/doc-1?ref={C0}",
    ]
    shared_env = make_server(mock_index)
    mock_index.received.clear()
    # 実行（同時に送信する）
    shared = _send_together(shared_env, paths)
    shared_refs = _list_refs(mock_index)
    # 実行（文書の一覧の問い合わせに 500 を返却させて同時に送信し、戻してもう一度送信する）
    failing_env = make_server(mock_index)
    mock_index.failing.add("/sources/sample/docs")
    mock_index.received.clear()
    failed = _send_together(failing_env, paths)
    mock_index.failing.clear()
    retried = failing_env.client.get(paths[1])
    retried_refs = _list_refs(mock_index)
    # 実行（先に届いた取得をクライアントの側で取り消す）
    cancel_env = make_server(mock_index)
    mock_index.received.clear()
    held = threading.Event()
    mock_index.path_holds["/sources/sample/docs"] = held
    # 別のイベントループで送信すると、アプリの接続が終了したループに残るため、アプリのイベントループで送信する
    portal = cancel_env.client.portal
    assert portal is not None
    cancelled, survivor = portal.call(_cancel_first, cancel_env, paths[1], mock_index)
    held.set()
    cancel_refs = _list_refs(mock_index)
    # 検証
    assert [response.status_code for response in shared] == [200, 200]
    assert shared_refs.count(C0) == 1
    assert [response.status_code for response in failed] == [502, 502]
    assert retried.status_code == 200
    assert retried_refs.count(C0) == 2
    assert cancelled
    assert survivor.status_code == 200
    assert survivor.json()["markdown"] == as_mapping(shared[1].json())["markdown"]
    assert cancel_refs.count(C0) == 1


def _wait_for_list(mock: MockIndex) -> None:
    """偽物が文書の一覧の要求を受け付けるまで待つ（10 秒で打ち切る）。"""
    deadline = time.monotonic() + 10
    while not _list_refs(mock) and time.monotonic() < deadline:
        time.sleep(0.05)


async def _cancel_first(env: ServerEnv, path: str, mock: MockIndex) -> tuple[bool, httpx.Response]:
    """同じ取得を 2 つ送信し、先に送信した取得を文書の一覧の問い合わせが届いた後に取り消す。"""
    transport = httpx.ASGITransport(app=env.client.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        first = asyncio.create_task(client.get(path))
        # 先の取得の文書の一覧の問い合わせが偽物に届くまで待つ
        await asyncio.to_thread(_wait_for_list, mock)
        second = asyncio.create_task(client.get(path))
        await asyncio.sleep(0.2)
        first.cancel()
        try:
            await first
        except asyncio.CancelledError:
            cancelled = True
        else:
            cancelled = False
        hold = mock.path_holds.pop("/sources/sample/docs")
        hold.set()
        return cancelled, await second


def test_normal_when_revision_or_config_changed(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """ブランチが別の commit を指したときと、配信元の設定の応答が変わったときは文書の一覧を取り直す（正常系）。"""
    # 準備
    source = mock_index.serve("sample", _cached_source())
    env = make_server(mock_index)
    path = "/_api/sources/sample/docs/docs/doc-1"
    advanced = _named("文書 1 を進めた後")
    mock_index.received.clear()
    # 実行
    before = env.client.get(path)
    source.refs = _main_refs(C2)
    source.docs[C2] = advanced
    source.docs[None] = advanced
    moved = env.client.get(path)
    moved_refs = _list_refs(mock_index)
    source.nav = {"tabs": [{"title": "新しいタブ", "items": [{"auto": {"document": "sample"}}]}]}
    reconfigured = env.client.get(path)
    reconfigured_refs = _list_refs(mock_index)
    pinned = env.client.get(f"{path}?ref={C2}")
    pinned_refs = _list_refs(mock_index)
    # 検証
    assert before.status_code == 200
    assert moved_refs == [C1, C2]
    assert "文書 1 を進めた後" in moved.json()["markdown"]
    assert reconfigured.status_code == 200
    assert reconfigured_refs == [C1, C2, C2]
    assert [tab["title"] for tab in reconfigured.json()["tabs"]] == ["新しいタブ"]
    assert pinned.status_code == 200
    assert pinned_refs == reconfigured_refs


def test_normal_when_cache_limit_exceeded(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """保持する組が上限を超えたら、最も前に使用した組を捨てる（正常系）。"""
    # 準備（保持する文書の一覧の数より 1 つ多い commit）
    commits = [f"{n}{n}{n}{n}{n}{n}a" for n in range(DOCUMENT_LIST_CACHE_SIZE + 1)]
    source = IndexSource(docs={None: _sample()}, refs=_main_refs(commits[-1]))
    for commit in commits:
        source.docs[commit] = _sample()
    mock_index.serve("sample", source)
    env = make_server(mock_index)
    path = "/_api/sources/sample/docs/docs/doc-1"
    for commit in commits:
        env.client.get(f"{path}?ref={commit}")
    mock_index.received.clear()
    # 実行
    first = env.client.get(f"{path}?ref={commits[0]}")
    first_refs = _list_refs(mock_index)
    last = env.client.get(f"{path}?ref={commits[-1]}")
    last_refs = _list_refs(mock_index)
    # 検証
    assert first.status_code == 200
    assert first_refs == [commits[0]]
    assert last.status_code == 200
    assert last_refs == [commits[0]]


def test_normal_when_document_list_not_cacheable(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """Git 管理外の配信元は文書の一覧を保持せず、取得のたびに問い合わせる（正常系）。"""
    # 準備
    mock_index.serve("notes", IndexSource(docs={None: _sample()}, git=False))
    env = make_server(mock_index)
    mock_index.received.clear()
    # 実行
    responses = [env.client.get("/_api/sources/notes/docs") for _ in range(2)]
    # 検証
    assert [response.status_code for response in responses] == [200, 200]
    assert _list_refs(mock_index, "notes") == [None, None]


def test_normal_when_gzip_accepted(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """`Accept-Encoding` に gzip を含む要求に、応答を gzip で返却する（正常系）。"""
    # 準備
    mock_index.serve("sample", IndexSource(docs={None: _sample()}))
    env = make_server(mock_index)
    path = "/_api/sources/sample/docs/docs/doc-1"
    # 実行
    gzipped = env.client.get(path, headers={"Accept-Encoding": "gzip"})
    identity = env.client.get(path, headers={"Accept-Encoding": "identity"})
    # 検証
    assert gzipped.status_code == 200
    assert gzipped.headers["content-encoding"] == "gzip"
    assert "content-encoding" not in identity.headers
    assert gzipped.json() == identity.json()


def test_error_when_project_index_failed(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """project-index が 5xx を返却したら 502 と project-index の detail を返却する（異常系）。"""
    # 準備
    detail = "git archive --format=tar abc123: 20 秒を超えたため止めました"
    mock_index.serve("sample", IndexSource(docs={None: _sample()}))
    env = make_server(mock_index)
    mock_index.queued[("GET", "/sources/sample/config")] = [(500, {"detail": detail})]
    # 実行
    failed = env.client.get("/_api/sources/sample/docs")
    recovered = env.client.get("/_api/sources/sample/docs")
    # 検証
    assert failed.status_code == 502
    assert failed.headers["content-type"].startswith("application/problem+json")
    problem = failed.json()["projectIndex"]
    assert problem["kind"] == "failed"
    assert problem["address"] == mock_index.address
    assert problem["reason"] == detail
    assert recovered.status_code == 200


def test_normal_when_search_excluded(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """検索から除外される文書もサイドバーに並べ、page に `excluded: true` を付ける（正常系）。"""
    # 準備
    documents = [doc("doc-1", "docs/doc-1.yaml"), doc("doc-2", "docs/doc-2.yaml")]
    excluded = {"field": "id", "op": "eq", "values": ["doc-2"]}
    rows = [row("sample", ["docs/*.yaml"], search_exclude=excluded)]
    real_index.serve("sample", IndexSource(documents=rows, docs={None: documents}))
    env = make_server(real_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs")
    # 検証
    pages = {
        item["path"]: item["excluded"]
        for item in response.json()["tabs"][0]["items"]
        if item["kind"] == "page"
    }
    assert response.status_code == 200
    assert pages == {"docs/doc-1": False, "docs/doc-2": True}


def test_normal_when_edit_returned(
    write_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """直コミットできる YAML と Markdown の文書に、本文の編集の情報を返却する（正常系）。"""
    # 準備
    n1_text = (
        "# メモ n1 の原本\n"
        "id: n1\n"
        "title: 'メモ n1'\n"
        "status: draft\n"
        'summary: "概要"\n'
        "items:\n"
        "  - id: i1\n"
        "    body: '**本文**'\n"
        "rows:\n"
        "  - word: a\n"
        "    replacement: b\n"
        "  - word: c\n"
        "    replacement: d\n"
    )
    body_source(write_index, extra_files={"notes/n1.yaml": n1_text})
    env = make_server(write_index)
    refs = env.client.get("/_api/sources/sample/refs").json()
    head = next(item["commit"] for item in refs["branches"] if item["name"] == refs["defaultRef"])
    listed = httpx.get(f"{write_index.address}/sources/sample/docs", timeout=60).json()
    version = next(item["version"] for item in listed["documents"] if item["id"] == "n1")
    # 実行
    note = env.client.get("/_api/sources/sample/docs/notes/n1")
    guide = env.client.get("/_api/sources/sample/docs/files/guide.md")
    # 検証
    assert note.status_code == 200, note.json()
    body = note.json()
    edit = body["edit"]
    assert edit["language"] == "yaml"
    assert edit["source"] == n1_text
    assert load_yaml(edit["source"]) == note_value("n1")
    assert head.startswith(edit["baseCommit"]) or edit["baseCommit"].startswith(head)
    assert (edit["version"], edit["kind"]) == (version, "note")
    assert [(block["path"], block["type"]) for block in edit["blocks"]] == [
        ("status", "enum"),
        ("summary", "string"),
        ("#items[i1].body", "markdown"),
        ("rows", "table"),
    ]
    blocks = {block["path"]: block for block in edit["blocks"]}
    assert blocks["status"]["options"] == ["draft", "current"]
    assert blocks["rows"]["columns"] == ["word", "replacement"]
    assert blocks["rows"]["value"] == note_value("n1")["rows"]
    assert all(block["markdown"] in body["markdown"] for block in edit["blocks"])
    assert edit["titleBlock"]["path"] == "title"
    assert "title" not in blocks
    assert guide.status_code == 200, guide.json()
    guide_edit = guide.json()["edit"]
    assert guide_edit["language"] == "markdown"
    assert guide_edit["source"] == GUIDE_BODY
    assert (guide_edit["blocks"], guide_edit["titleBlock"]) == ([], None)


def _sqlite_log(path: Path) -> None:
    """SQLite の表 logs（行 1 件）のファイルを作る。"""
    import sqlite3
    from contextlib import closing

    with closing(sqlite3.connect(path)) as connection:
        connection.execute("create table logs (id text, message text)")
        connection.execute("insert into logs values ('l1', 'ログ')")
        connection.commit()


def test_normal_when_not_editable(
    write_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """書き込みの API が断る文書と既定のブランチでないリビジョンには edit を返却しない（正常系）。"""
    # 準備
    text = {"type": "string"}
    documents: list[PlainDict] = [
        {"id": "memo", "paths": ["memos/*.yaml"], "schema": "schemas/memo.schema.yaml"},
        {
            "id": "log",
            "sqlite": {
                "file": "logs.db",
                "table": "logs",
                "columns": [
                    {"name": "id", "description": "ID"},
                    {"name": "message", "description": "内容"},
                ],
            },
        },
    ]
    files = {
        "schemas/memo.schema.yaml": json.dumps(
            {"type": "object", "properties": {"id": text, "name": text}}
        ),
        "memos/m1.yaml": json.dumps({"id": "m1", "name": "メモ"}, ensure_ascii=False),
    }
    source = body_source(
        write_index,
        kinds=["note", "terms", {"id": "guide", "body": False}, "log"],
        write_api_kinds=["note", "terms", "guide", "log"],
        extra_documents=documents,
        extra_files=files,
    )
    old = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=source.develop,
        check=True,
        capture_output=True,
        text=True,
        timeout=COMMAND_WAIT_SEC,
    ).stdout.strip()
    (source.develop / "notes" / "n1.yaml").write_text(
        json.dumps(note_value("n1", summary="修正後の概要"), ensure_ascii=False), encoding="utf-8"
    )
    for args in (["commit", "-qam", "概要"], ["push", "-q"]):
        subprocess.run(
            ["git", *args],
            cwd=source.develop,
            check=True,
            capture_output=True,
            timeout=COMMAND_WAIT_SEC,
        )
    # SQLite の表は配信元のフォルダのファイルを読み込む
    _sqlite_log(source.repo / "logs.db")
    env = make_server(write_index)
    log_path = next(
        item["path"]
        for tab in env.client.get("/_api/sources/sample/docs/notes/n1").json()["tabs"]
        for item in tab["items"]
        if tab["title"] == "log"
    )
    # 実行
    responses = {
        name: env.client.get(f"/_api/sources/sample/docs/{path}")
        for name, path in {
            "guide": "files/guide.md",
            "memo": "memos/m1",
            "log": log_path,
            "old": f"notes/n1?ref={old}",
            "latest": "notes/n1",
        }.items()
    }
    # 検証
    for name in ("guide", "memo", "log", "old"):
        assert responses[name].status_code == 200, (name, responses[name].json())
        assert responses[name].json()["edit"] is None, name
        assert responses[name].json()["markdown"], name
    assert responses["latest"].json()["edit"] is not None


FOREIGN_CHART = 'flowchart TD\n  A[受付] --> B[保存]\n  click A href "id:plain/doc-6"'
FOREIGN_LINKED_DOC = (
    "id: doc-1\nname: 文書 1\ndescription: |-\n"
    "  [plain の文書](id:plain/doc-6) と [plain の項目](id:plain/doc-6#flow)\n"
    "  と [無い配信元](id:no-such-source/doc-6) と [無い文書](id:plain/no-such-doc)\n"
    "  と [文書 2](id:doc-2)\n\n"
    "  ```mermaid\n" + "".join(f"  {line}\n" for line in FOREIGN_CHART.splitlines()) + "  ```\n"
)
FOREIGN_CLICKED_DOC = DRAWN_DOC.replace(
    "id: doc-6\ntitle: 図の文書 6", "id: doc-9\ntitle: 図の文書 9"
).replace(
    "  frame: {label: 判定, nodes: [q, r]}\n",
    "  frame: {label: 判定, nodes: [q, r]}\n  clicks:\n    - {id: q, href: 'id:plain/doc-6'}\n",
)
IMAGED_DOC = (
    "id: doc-1\nname: 文書 1\ndescription: |-\n"
    "  ![構成図](./assets/doc-1/wide.png) と ![外の画像](https://example.com/a.png)\n"
    "  と ![配信元の外](../../outside.png) と `![コード](./assets/doc-1/wide.png)`\n"
)


def test_normal_when_cross_source_id_link_resolved(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """本文と図の配信元をまたぐ `id:` を、リンク先の配信元の文書の画面のパスへのリンクにする（正常系）。"""
    # 準備
    real_index.serve("plain", _drawn_source())
    source = _drawn_source()
    linked = doc("doc-1", "docs/doc-1.yaml", data=as_mapping(load_yaml(FOREIGN_LINKED_DOC)))
    clicked = doc(
        "doc-9", "drawn/doc-9.yaml", kind="drawn", data=as_mapping(load_yaml(FOREIGN_CLICKED_DOC))
    )
    source.docs[None] = [linked, *source.docs[None][1:], clicked]
    source.docs["old"] = [linked, *source.docs[None][1:]]
    real_index.serve("sample", source)
    env = make_server(real_index)
    # 実行
    at_old = env.client.get("/_api/sources/sample/docs/docs/doc-1", params={"ref": "old"})
    drawn = env.client.get("/_api/sources/sample/docs/drawn/doc-9")
    # 検証
    markdown = at_old.json()["markdown"]
    assert at_old.status_code == 200
    assert "[plain の文書](/plain/drawn/doc-6.yaml)" in markdown
    assert "[plain の項目](/plain/drawn/doc-6.yaml#処理の流れ)" in markdown
    assert 'click A href "/plain/drawn/doc-6.yaml"' in _maps(markdown)[0][0]
    assert "[無い配信元](id:no-such-source/doc-6)" in markdown
    assert "[無い文書](id:plain/no-such-doc)" in markdown
    assert "[文書 2](doc-2.yaml)" in markdown
    assert "old" not in re.findall(r"\]\((/plain/[^)]*)\)", markdown)[0]
    assert at_old.json()["conversionError"] is None
    assert drawn.status_code == 200
    flow = next(lines for lines, _ in _maps(drawn.json()["markdown"]) if lines[0] == "flowchart TD")
    assert 'click q "/plain/drawn/doc-6.yaml"' in flow


def test_normal_when_image_path_resolved(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """本文の画像の相対パスを、本文の画像の取得の URL（解決した commit つき）にする（正常系）。"""
    # 準備
    rows = [row("sample", ["docs/*.yaml"]), row("notes", ["notes/files.yaml"], records="files")]
    imaged = doc("doc-1", "docs/doc-1.yaml", data=as_mapping(load_yaml(IMAGED_DOC)))
    note = doc(
        "notes/a.md",
        "notes/files.yaml",
        kind="notes",
        record_index=0,
        body_path="notes/a.md",
        body="# A の本文\n\n![図](./assets/a/fig.png)\n",
        data={"path": "a.md"},
    )
    source = IndexSource(
        documents=rows, default_ref="main", docs={None: [imaged, *_sample()[1:], note]}
    )
    real_index.serve("sample", source)
    env = make_server(real_index)
    refs = env.client.get("/_api/sources/sample/refs", params={"commits": 0}).json()
    commit = next(branch["commit"] for branch in refs["branches"] if branch["name"] == "main")
    # 実行
    response = env.client.get("/_api/sources/sample/docs/docs/doc-1", params={"ref": "main"})
    body_doc = env.client.get("/_api/sources/sample/docs/notes/a.md")
    # 検証
    markdown = response.json()["markdown"]
    assert response.status_code == 200
    assert (
        f"![構成図](/_api/sources/sample/files/docs/assets/doc-1/wide.png?ref={commit})" in markdown
    )
    assert "![外の画像](https://example.com/a.png)" in markdown
    assert "![配信元の外](../../outside.png)" in markdown
    assert "`![コード](./assets/doc-1/wide.png)`" in markdown
    assert response.json()["conversionError"] is None
    assert body_doc.status_code == 200
    assert (
        f"![図](/_api/sources/sample/files/notes/assets/a/fig.png?ref={commit})"
        in body_doc.json()["markdown"]
    )
    assert body_doc.json()["conversionError"] is None


def test_normal_when_image_path_resolved_without_git(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """Git 管理外の配信元は、本文の画像の URL に ref を付けない（正常系）。"""
    # 準備
    n1 = doc(
        "n1",
        "docs/n1.yaml",
        data={"id": "n1", "name": "N1", "description": "![図](./assets/n1/fig.png)"},
    )
    mock_index.serve("notes", IndexSource(docs={None: [n1]}, git=False))
    env = make_server(mock_index)
    # 実行
    response = env.client.get("/_api/sources/notes/docs/docs/n1")
    # 検証
    assert response.status_code == 200
    assert "![図](/_api/sources/notes/files/docs/assets/n1/fig.png)" in response.json()["markdown"]
    assert "?ref=" not in response.json()["markdown"]
    assert response.json()["linkRef"] is None


def test_normal_when_link_ref_returned(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """本文の画像の URL と、配信していない先へのリンクの GitHub の URL に入れたリビジョンを `linkRef` で返却する（正常系）。"""
    # 準備
    linked = "![構成図](./assets/doc-1/wide.png) と [設定](../project-index.yaml)"
    # 文書 2 より前の日時にし、main の先頭の親の commit にも同じ文書 1 を入れる
    doc_1 = doc(
        "doc-1",
        "docs/doc-1.yaml",
        data={
            "id": "doc-1",
            "name": "文書 1",
            "description": linked,
            "items": [{"key": "k1", "label": "名称 1", "notes": linked}],
        },
        updated=UPDATED,
    )
    real_index.serve(
        "sample",
        IndexSource(default_ref="main", docs={None: _sample(doc_1=doc_1)}, github="example/sample"),
    )
    env = make_server(real_index)
    refs = cast(
        "dict[str, list[dict[str, str]]]",
        env.client.get("/_api/sources/sample/refs", params={"commits": 2}).json(),
    )
    head = next(branch["commit"] for branch in refs["branches"] if branch["name"] == "main")
    parent = refs["commits"][1]["commit"]
    # 実行
    at_head = env.client.get("/_api/sources/sample/docs/docs/doc-1", params={"ref": "main"})
    at_parent = env.client.get("/_api/sources/sample/docs/docs/doc-1", params={"ref": parent})
    at_name = env.client.get("/_api/sources/sample/docs/docs/doc-1", params={"ref": "main~1"})
    # 検証
    assert (at_head.status_code, at_parent.status_code, at_name.status_code) == (200, 200, 200)
    assert at_head.json()["linkRef"] == head
    assert at_parent.json()["linkRef"] == parent
    assert at_name.json()["linkRef"] == "main~1"
    rewritten = (
        "![構成図](/_api/sources/sample/files/docs/assets/doc-1/wide.png?ref={ref})"
        " と [設定](https://github.com/example/sample/blob/{ref}/project-index.yaml)"
    )
    head_markdown = cast("str", at_head.json()["markdown"])
    parent_markdown = cast("str", at_parent.json()["markdown"])
    name_markdown = cast("str", at_name.json()["markdown"])
    # 段落と表のセル
    assert head_markdown.count(rewritten.format(ref=head)) == 2
    assert parent_markdown.count(rewritten.format(ref=parent)) == 2
    assert name_markdown.count(rewritten.format(ref="main~1")) == 2
    # `linkRef` を同じ値にすると、どちらの commit の本文も同じになる
    assert parent_markdown.replace(parent, head) == head_markdown


README_BODY = (
    "# 概要\n\n"
    "[文書 2](docs/doc-2.yaml) と [設定](project-index.yaml) と [フォルダ](docs/)\n"
    "と [無い文書の項目](docs/no-such.md#sec) と [見出し](#readme) と [外部のページ](https://example.com/)\n"
    "と [配信元の外](../outside.md) と ![図](docs/assets/readme/fig.png) と `[コード](project-index.yaml)`\n"
)


def _readme_source() -> IndexSource:
    """直下の README・管理用の YAML の行の文書 a・文書 1 に相対リンクを持ち、`github.repository` を持つ配信元を作る。"""
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("root", ["files.yaml"], records="files"),
        row("notes", ["notes/files.yaml"], records="files"),
    ]
    linked = doc(
        "doc-1",
        "docs/doc-1.yaml",
        data={"id": "doc-1", "name": "文書 1", "description": "[設定](../project-index.yaml)"},
    )
    readme = doc(
        "README.md",
        "files.yaml",
        kind="root",
        record_index=0,
        body_path="README.md",
        body=README_BODY,
        data={"path": "README.md"},
    )
    note = doc(
        "notes/a.md",
        "notes/files.yaml",
        kind="notes",
        record_index=0,
        body_path="notes/a.md",
        body="# A の本文\n\n[B](./b.md) と [設定](../project-index.yaml)\n",
        data={"path": "a.md"},
    )
    note_b = doc(
        "notes/b.md",
        "notes/files.yaml",
        kind="notes",
        record_index=1,
        body_path="notes/b.md",
        body="# B の本文\n",
        data={"path": "b.md"},
    )
    return IndexSource(
        documents=rows,
        default_ref="main",
        docs={None: [linked, *_sample()[1:], readme, note, note_b]},
        github="example/sample",
    )


def test_normal_when_unserved_link_rewritten_to_github(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """本文の配信していない先への相対リンクを、GitHub のファイル・フォルダの URL にする（正常系）。"""
    # 準備
    real_index.serve("sample", _readme_source())
    env = make_server(real_index)
    refs = cast(
        "dict[str, list[dict[str, str]]]",
        env.client.get("/_api/sources/sample/refs", params={"commits": 0}).json(),
    )
    commit = next(branch["commit"] for branch in refs["branches"] if branch["name"] == "main")
    blob = f"https://github.com/example/sample/blob/{commit}"
    # 実行
    readme = env.client.get("/_api/sources/sample/docs/README.md", params={"ref": "main"})
    note = env.client.get("/_api/sources/sample/docs/notes/a.md", params={"ref": "main"})
    linked = env.client.get("/_api/sources/sample/docs/docs/doc-1.yaml", params={"ref": "main"})
    # 検証
    markdown = cast("str", readme.json()["markdown"])
    assert readme.status_code == 200
    assert "[文書 2](docs/doc-2.yaml)" in markdown
    assert f"[設定]({blob}/project-index.yaml)" in markdown
    assert f"[フォルダ](https://github.com/example/sample/tree/{commit}/docs)" in markdown
    assert f"[無い文書の項目]({blob}/docs/no-such.md#sec)" in markdown
    assert "[見出し](#readme)" in markdown
    assert "[外部のページ](https://example.com/)" in markdown
    assert "[配信元の外](../outside.md)" in markdown
    assert f"![図](/_api/sources/sample/files/docs/assets/readme/fig.png?ref={commit})" in markdown
    assert "`[コード](project-index.yaml)`" in markdown
    assert readme.json()["conversionError"] is None
    assert note.status_code == 200
    assert "[B](./b.md)" in note.json()["markdown"]
    assert f"[設定]({blob}/project-index.yaml)" in note.json()["markdown"]
    assert linked.status_code == 200
    assert f"[設定]({blob}/project-index.yaml)" in linked.json()["markdown"]
    assert linked.json()["conversionError"] is None


def test_normal_when_unserved_link_kept_without_github(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """`github` を持たない配信元と Git 管理外の配信元は、配信していない先への相対リンクを書き換えない（正常系）。"""
    # 準備
    plain = doc(
        "p1",
        "docs/p1.yaml",
        data={"id": "p1", "name": "P1", "description": "[設定](../project-index.yaml)"},
    )
    n1 = doc(
        "n1",
        "docs/n1.yaml",
        data={"id": "n1", "name": "N1", "description": "[設定](../project-index.yaml)"},
    )
    mock_index.serve("plain", IndexSource(docs={None: [plain]}))
    mock_index.serve("notes", IndexSource(docs={None: [n1]}, git=False, github="o/r"))
    env = make_server(mock_index)
    # 実行
    plain_response = env.client.get("/_api/sources/plain/docs/docs/p1")
    notes_response = env.client.get("/_api/sources/notes/docs/docs/n1")
    # 検証
    assert plain_response.status_code == 200
    assert "[設定](../project-index.yaml)" in plain_response.json()["markdown"]
    assert plain_response.json()["conversionError"] is None
    assert notes_response.status_code == 200
    assert "[設定](../project-index.yaml)" in notes_response.json()["markdown"]
    assert notes_response.json()["conversionError"] is None


def test_normal_when_generated_link_kept(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """変換が作るリンクと URL エンコードしたパスのリンクを GitHub の URL にしない（正常系）。"""
    # 準備
    decided = _decided_source()
    linked = doc(
        "doc-1",
        "docs/doc-1.yaml",
        data={
            "id": "doc-1",
            "name": "文書 1",
            "description": (
                "[文書 2](id:doc-2) と [手順](id:notes/手順.md)"
                " と [手順のパス](../notes/%E6%89%8B%E9%A0%86.md) と [手順の生のパス](../notes/手順.md)"
            ),
        },
    )
    steps = doc(
        "notes/手順.md",
        "notes/files.yaml",
        kind="notes",
        record_index=0,
        body_path="notes/手順.md",
        body="# 手順\n",
        data={"path": "手順.md"},
    )
    source = IndexSource(
        documents=[*decided.documents, row("notes", ["notes/files.yaml"], records="files")],
        default_ref="main",
        docs={None: [linked, *decided.docs[None][1:], steps]},
        nav=decided.nav,
        decision_folders=decided.decision_folders,
        decisions=decided.decisions,
        decision_texts=decided.decision_texts,
        github="example/sample",
    )
    real_index.serve("sample", source)
    env = make_server(real_index)
    # 実行
    linked_response = env.client.get(
        "/_api/sources/sample/docs/docs/doc-1.yaml", params={"ref": "main"}
    )
    decided_response = env.client.get(
        "/_api/sources/sample/docs/decided/doc-8", params={"ref": "main"}
    )
    # 検証
    markdown = cast("str", linked_response.json()["markdown"])
    assert linked_response.status_code == 200
    assert "[文書 2](doc-2.yaml)" in markdown
    assert "[手順](../notes/files.yaml)" in markdown
    assert "[手順のパス](../notes/%E6%89%8B%E9%A0%86.md)" in markdown
    assert "[手順の生のパス](../notes/手順.md)" in markdown
    assert "https://github.com/" not in markdown
    assert linked_response.json()["conversionError"] is None
    assert decided_response.status_code == 200
    assert "[D-1](../_decisions/D-1)" in decided_response.json()["markdown"]
    assert "https://github.com/" not in decided_response.json()["markdown"]


CELLS_SCHEMA = """\
type: object
title: 表を持つ文書
properties:
  id: {type: string, title: ID}
  name: {type: string, title: 名前}
  items:
    title: 一覧
    x-heading: 一覧
    x-shape: table
    items:
      properties:
        summary_text: {title: 説明, contentMediaType: text/markdown}
        value: {title: 値}
        entries: {type: array, title: 並び}
        target: {type: object, title: 対象}
  spec:
    type: object
    title: 仕様
    x-heading: 仕様
    x-shape: attributes
    properties:
      short: {title: 短い値}
      link: {title: リンク}
      image: {title: 画像}
      url: {title: URL}
      angle_url: {title: 山括弧の URL}
      code: {title: コード}
"""
# 100 文字目の手前で終わる 96 文字。後ろの記載が 100 文字目をまたぐ
CELL_LONG_HEAD = "あ" * 95 + " "


def _cells_source() -> IndexSource:
    """表と「項目 / 値」の表の値にリンクと画像を持つ文書 `cells` を持つ配信元を作る。"""
    cells = doc(
        "cells",
        "docs/cells.yaml",
        kind="cells",
        data={
            "id": "cells",
            "name": "表を持つ文書",
            "items": [
                {
                    "summary_text": (
                        "[文書 2](id:doc-2) と [項目](id:doc-6#flow) と ![構成図](./assets/doc-1/wide.png)"
                        " と [設定](../project-index.yaml) と [plain の文書](id:plain/doc-1)"
                        " と [無い文書](id:no-such-doc) と <cmd> | `[コード](id:doc-2)`"
                    ),
                    "value": "[文書 2](id:doc-2)",
                    "entries": ["[文書 2](id:doc-2)", "2 つ目"],
                    "target": {"page": "[文書 2](id:doc-2)"},
                }
            ],
            "spec": {
                "short": "[文書 2](id:doc-2) と ![構成図](./assets/doc-1/wide.png)",
                "link": f"{CELL_LONG_HEAD}[文書 2](id:doc-2) の後ろ",
                "image": f"{CELL_LONG_HEAD}![構成図](./assets/doc-1/wide.png) の後ろ",
                "url": f"{CELL_LONG_HEAD}https://example.com/very/long/path の後ろ",
                "angle_url": f"{CELL_LONG_HEAD}<https://example.com/very/long/path> の後ろ",
                "code": f"{CELL_LONG_HEAD}`[コード](id:doc-2)` の後ろ",
            },
        },
    )
    drawn = doc("doc-6", "drawn/doc-6.yaml", kind="drawn", data=as_mapping(load_yaml(DRAWN_DOC)))
    rows = [
        row("sample", ["docs/doc-*.yaml"]),
        row("cells", ["docs/cells.yaml"], as_mapping(load_yaml(CELLS_SCHEMA))),
        row("drawn", ["drawn/*.yaml"], as_mapping(load_yaml(DRAWN_SCHEMA))),
    ]
    return IndexSource(
        documents=rows,
        default_ref="main",
        docs={None: _sample(cells, drawn)},
        github="example/sample",
    )


def test_normal_when_cell_link_and_image_rewritten(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """表のセルと「項目 / 値」の表の値にある `id:` のリンク・画像・配信していない先へのリンクを、表の外の本文と同じ URL に書き換える（正常系）。"""
    # 準備
    real_index.serve("plain", IndexSource(docs={None: _sample()}))
    real_index.serve("sample", _cells_source())
    env = make_server(real_index)
    refs = cast(
        "dict[str, list[dict[str, str]]]",
        env.client.get("/_api/sources/sample/refs", params={"commits": 0}).json(),
    )
    commit = next(branch["commit"] for branch in refs["branches"] if branch["name"] == "main")
    image = f"![構成図](/_api/sources/sample/files/docs/assets/doc-1/wide.png?ref={commit})"
    # 実行
    response = env.client.get("/_api/sources/sample/docs/docs/cells.yaml", params={"ref": "main"})
    # 検証
    assert response.status_code == 200
    assert response.json()["conversionError"] is None
    lines = cast("str", response.json()["markdown"]).splitlines()
    # 表の 4 つの列（Markdown と定めた列・定めていない列・文字列の配列・オブジェクト）
    assert (
        f"| [文書 2](doc-2.yaml) と [項目](../drawn/doc-6.yaml#処理の流れ) と {image}"
        f" と [設定](https://github.com/example/sample/blob/{commit}/project-index.yaml)"
        " と [plain の文書](/plain/docs/doc-1.yaml) と [無い文書](id:no-such-doc)"
        r" と \<cmd> \| `[コード](id:doc-2)`"
        " | [文書 2](doc-2.yaml) | [文書 2](doc-2.yaml)・2 つ目 | page: [文書 2](doc-2.yaml) |"
    ) in lines
    # 「項目 / 値」の表の短い値
    assert f"| 短い値 | [文書 2](doc-2.yaml) と {image} |" in lines
    # 100 文字を超える値は、100 文字目をまたぐ記載の終わりまでをセルに含める
    assert f"| リンク | {CELL_LONG_HEAD}[文書 2](doc-2.yaml)… |" in lines
    assert f"| 画像 | {CELL_LONG_HEAD}{image}… |" in lines
    assert f"| URL | {CELL_LONG_HEAD}https://example.com/very/long/path… |" in lines
    assert f"| 山括弧の URL | {CELL_LONG_HEAD}<https://example.com/very/long/path>… |" in lines
    assert f"| コード | {CELL_LONG_HEAD}`[コード](id:doc-2)`… |" in lines


# 埋め込みの値に記載する、リンク・画像・行内のコード
EMBEDDED_TEXT = (
    "[カスタム 1](id:c-1) と ![図](./assets/fig.png) と [設定](../project-index.yaml)"
    " と [別の行](./other.yaml) と [plain の文書](id:plain/doc-1) と `[コード](id:c-1)`"
)
# 表・箇条書き・スカラーの値を指す埋め込みのマーカー
EMBED_MARKERS = (
    "<!-- embed: data/rows.yaml#rows -->\n\n"
    "<!-- embed: data/rows.yaml#names -->\n\n"
    "<!-- embed: data/rows.yaml#note -->\n"
)
# 埋め込みのマーカーを出力する変換のスクリプト
EMBED_CONVERTER = f"print({f'# カスタム 1\n\n{EMBED_MARKERS}'!r})\n"


def _embedded_source() -> IndexSource:
    """リンクを持つ値の文書と、そのマーカーを持つ 3 つの形式の文書を持つ配信元を作る。"""
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("custom", ["custom/*.yaml"], converter="md"),
        row("guide", ["guide/files.yaml"], records="files"),
        row("data", ["data/*.yaml"], {"type": "object"}),
    ]
    marked = doc(
        "doc-1",
        "docs/doc-1.yaml",
        data={"id": "doc-1", "name": "文書 1", "description": EMBED_MARKERS},
    )
    custom = doc("c-1", "custom/c-1.yaml", kind="custom", data={"id": "c-1", "name": "カスタム 1"})
    guide = doc(
        "guide/intro.md",
        "guide/files.yaml",
        kind="guide",
        record_index=0,
        body_path="guide/intro.md",
        body=f"# 案内\n\n{EMBED_MARKERS}",
        data={"path": "intro.md"},
    )
    values = doc(
        "rows",
        "data/rows.yaml",
        kind="data",
        data={
            "id": "rows",
            "rows": [{"ref": "c-1", "text": EMBEDDED_TEXT}],
            "names": [EMBEDDED_TEXT],
            "note": f"{EMBEDDED_TEXT}\n\n```text\n[ブロック](id:c-1)\n```",
        },
    )
    other = doc("other", "data/other.yaml", kind="data", data={"id": "other", "name": "別の行"})
    return IndexSource(
        documents=rows,
        docs={None: _sample(custom, guide, values, other, doc_1=marked)},
        files={None: {"scripts/convert.py": EMBED_CONVERTER.encode()}},
        github="example/custom",
    )


@pytest.mark.parametrize(
    ("path", "custom_path"),
    [
        pytest.param("guide/intro.md", "../custom/c-1.yaml", id="markdown-body"),
        pytest.param("docs/doc-1.yaml", "../custom/c-1.yaml", id="schema"),
        pytest.param("custom/c-1.yaml", "c-1.yaml", id="converter"),
    ],
)
def test_normal_when_embedded_link_and_image_rewritten(
    real_index: RealIndex, make_server: Callable[..., ServerEnv], path: str, custom_path: str
) -> None:
    """埋め込みのマーカーの場所に入る値にある `id:` のリンク・画像・相対リンクを、値を持つファイルを基準に解決して書き換える（正常系）。"""
    # 準備
    real_index.serve("plain", IndexSource(docs={None: _sample()}))
    real_index.serve("custom", _embedded_source())
    env = make_server(real_index)
    refs = cast(
        "dict[str, list[dict[str, str]]]",
        env.client.get("/_api/sources/custom/refs", params={"commits": 0}).json(),
    )
    commit = next(branch["commit"] for branch in refs["branches"] if branch["name"] == "develop")
    rewritten = (
        f"[カスタム 1]({custom_path})"
        f" と ![図](/_api/sources/custom/files/data/assets/fig.png?ref={commit})"
        f" と [設定](https://github.com/example/custom/blob/{commit}/project-index.yaml)"
        " と [別の行](../data/other.yaml) と [plain の文書](/plain/docs/doc-1.yaml)"
        " と `[コード](id:c-1)`"
    )
    # 実行
    response = env.client.get(f"/_api/sources/custom/docs/{path}")
    # 検証
    assert response.status_code == 200
    assert response.json()["conversionError"] is None
    markdown = cast("str", response.json()["markdown"])
    lines = markdown.splitlines()
    # 表のセル（値の全体が文書の ID のセルは変わらない）・箇条書き・スカラー
    assert f"| c-1 | {rewritten} |" in lines
    assert f"- {rewritten}" in lines
    assert rewritten in lines
    # コードブロックの中は変わらない
    assert "```text\n[ブロック](id:c-1)\n```" in markdown


def _angle_source() -> IndexSource:
    """山括弧を持つ文書 `angle` と、その見出しを指す文書 `doc-1` を持つ配信元を作る。"""
    angle = doc(
        "angle",
        "angle/angle.yaml",
        kind="angle",
        data={
            "id": "angle",
            "name": "山括弧",
            "keys": [
                {"key": "中止", "value": "<cmd>+<alt>+q"},
                {"key": "表", "value": "<table>"},
            ],
            "spec": {"type": "Promise<void>", "detail": f"<cmd>{ANGLE_LONG_TAIL}"},
            "body": f"<cmd> と \\<alt> を押す\n\n{ANGLE_KEPT}",
            "notes": ["<cmd> の補足"],
            "rules": [{"name": "<mdmark-table>", "detail": "部品"}],
        },
    )
    linked = doc(
        "doc-1",
        "docs/doc-1.yaml",
        data={
            "id": "doc-1",
            "name": "文書 1",
            "description": "[部品](id:angle#rules[<mdmark-table>])",
            "items": [{"key": "k1", "label": "angle#rules[<mdmark-table>]"}],
        },
    )
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("angle", ["angle/*.yaml"], as_mapping(load_yaml(ANGLE_SCHEMA))),
    ]
    return IndexSource(documents=rows, docs={None: _sample(angle, doc_1=linked)})


def test_normal_when_angle_brackets_in_value(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """値にある山括弧をエスケープし、`<br>`・HTML コメント・URL のリンク・コードの中は変えない（正常系）。"""
    # 準備
    real_index.serve("sample", _angle_source())
    env = make_server(real_index)
    # 実行
    angle = env.client.get("/_api/sources/sample/docs/angle/angle")
    linked = env.client.get("/_api/sources/sample/docs/docs/doc-1")
    # 検証
    markdown = cast("str", angle.json()["markdown"])
    assert angle.status_code == 200
    # 表のセル
    assert "| 中止 | \\<cmd>+\\<alt>+q |" in markdown
    assert "| 表 | \\<table> |" in markdown
    # 「項目 / 値」の表と、100 文字を超える値のセル・行の詳細
    assert "| 型 | Promise\\<void> |" in markdown
    assert re.search(r"^\| 詳細 \| \\<cmd> を押すあ+… \|$", markdown, re.M)
    assert f"\n\\<cmd>{ANGLE_LONG_TAIL}\n\n<!-- /row-detail -->" in markdown
    # 本文（エスケープ済みの `\<alt>` は変わらない）・箇条書き・見出し
    assert "\n\\<cmd> と \\<alt> を押す\n" in markdown
    assert "\n- \\<cmd> の補足\n" in markdown
    assert "\n### \\<mdmark-table>\n" in markdown
    # `<br>`・URL のリンク・表のマーカー・コードの中は、値のまま変わらない
    assert ANGLE_KEPT in markdown
    assert angle.json()["conversionError"] is None
    # 見出しを指す `id:` のリンクと参照の項目
    linked_markdown = cast("str", linked.json()["markdown"])
    assert linked.status_code == 200
    assert "[部品](../angle/angle.yaml#mdmark-table)" in linked_markdown
    assert (
        "[山括弧 / rules\\[\\<mdmark-table>\\]](../angle/angle.yaml#mdmark-table)"
        in linked_markdown
    )
    assert linked.json()["conversionError"] is None


def _symbol_source() -> IndexSource:
    """書式の記号を持つ文書 `symbol` と、その見出しを指す文書 `doc-1` を持つ配信元を作る。"""
    symbol = doc(
        "symbol",
        "symbol/symbol.yaml",
        kind="symbol",
        data={
            "id": "symbol",
            "name": "記号",
            "keys": [
                {"key": "glob", "value": "**/src/**/*.ts", "remark": r"**重要** a \| b"},
                {"key": "file", "value": "__main__.py", "remark": "-"},
                {"key": "regex", "value": r"re:\|\s*x\.py$", "remark": "-"},
                {"key": "strike", "value": "~~old~~.log", "remark": "-"},
                {"key": "mark", "value": "a==b and c==d", "remark": "-"},
                {"key": "footnote", "value": "^[a-z]+$", "remark": "-"},
                {"key": "any", "value": "*", "remark": "-"},
            ],
            "patterns": [
                "**/src/**/*.ts",
                "__main__.py",
                r"re:\|\s*x\.py$",
                "~~old~~.log",
                "a==b and c==d",
                "^[a-z]+$",
                "*",
                "-",
                "1.",
                ">= 0",
            ],
            "spec": {
                "pattern": r"re:\|\s*x\.py$",
                "detail": f"**/src/**/*.ts{SYMBOL_LONG_TAIL}",
            },
            "text": "**/src/**/*.ts",
            "kept": [
                "https://example.com/a_b_c",
                "www.example.com/a_b",
                "a_b@example.com",
                "[a_b](https://example.com/a_b)",
                "`**/*.md`",
            ],
            "body": r"本文 **重要** a \| b",
            "notes": {"前提": r"前提 **重要** a \| b"},
            "titled": r"題名あり **重要** a \| b",
            "untitled": r"題名なし **重要** a \| b",
            "rules": [{"name": "__main__.py", "detail": "起動"}],
        },
    )
    linked = doc(
        "doc-1",
        "docs/doc-1.yaml",
        data={
            "id": "doc-1",
            "name": "文書 1",
            "description": "[起動](id:symbol#rules[__main__.py])",
            "items": [{"key": "k1", "label": "symbol#rules[__main__.py]"}],
        },
    )
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("symbol", ["symbol/*.yaml"], as_mapping(load_yaml(SYMBOL_SCHEMA))),
    ]
    return IndexSource(documents=rows, docs={None: _sample(symbol, doc_1=linked)})


def test_normal_when_symbols_in_value(
    real_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """スキーマが Markdown と定めていない値にある書式の記号をエスケープし、Markdown と定めた値・リンク・URL・コードの中は変えない（正常系）。"""
    # 準備
    real_index.serve("sample", _symbol_source())
    env = make_server(real_index)
    # 実行
    symbol = env.client.get("/_api/sources/sample/docs/symbol/symbol")
    linked = env.client.get("/_api/sources/sample/docs/docs/doc-1")
    # 検証
    markdown = cast("str", symbol.json()["markdown"])
    assert symbol.status_code == 200
    assert symbol.json()["conversionError"] is None
    lines = markdown.splitlines()
    # 箇条書き
    assert r"- \*\*/src/\*\*/\*.ts" in lines
    assert r"- \_\_main\_\_.py" in lines
    assert r"- re:\\|\\s\*x\\.py$" in lines
    assert r"- \~\~old\~\~.log" in lines
    assert r"- a\=\=b and c\=\=d" in lines
    assert r"- \^[a-z]+$" in lines
    assert r"- \*" in lines
    assert r"- \-" in lines
    assert r"- 1\." in lines
    assert r"- \>= 0" in lines
    # 表のセル（Markdown と定めた列の `**重要**` は変わらない）
    assert r"| glob | \*\*/src/\*\*/\*.ts | **重要** a " in markdown
    assert r"| file | \_\_main\_\_.py |" in markdown
    assert r"| regex | re:\\\|\\s\*x\\.py$ |" in markdown
    assert r"| strike | \~\~old\~\~.log |" in markdown
    assert r"| mark | a\=\=b and c\=\=d |" in markdown
    assert r"| footnote | \^[a-z]+$ |" in markdown
    assert r"| any | \* |" in markdown
    # 「項目 / 値」の表と、100 文字を超える値のセル・行の詳細
    assert r"| 正規表現 | re:\\\|\\s\*x\\.py$ |" in markdown
    assert r"| 詳細 | \*\*/src/\*\*/\*.ts を参照あ" in markdown
    assert re.search(r"^\| 詳細 \| .* を参照あ+… \|$", markdown, re.M)
    assert (rf"\*\*/src/\*\*/\*.ts{SYMBOL_LONG_TAIL}" "\n\n<!-- /row-detail -->") in markdown
    # 本文の段落・見出し
    assert r"\*\*/src/\*\*/\*.ts" in lines
    assert r"### \_\_main\_\_.py" in lines
    # Markdown と定めた項目・`additionalProperties` のキー・`allOf` の要素で定めた項目
    assert r"本文 **重要** a \| b" in markdown
    assert r"前提 **重要** a \| b" in markdown
    assert r"題名あり **重要** a \| b" in markdown
    assert r"題名なし **重要** a \| b" in markdown
    # URL・メールアドレス・行内のコードは変わらず、リンクは文字のみエスケープする
    assert "- https://example.com/a_b_c" in lines
    assert "- www.example.com/a_b" in lines
    assert "- a_b@example.com" in lines
    assert r"- [a\_b](https://example.com/a_b)" in lines
    assert "- `**/*.md`" in lines
    # 見出しを指す `id:` のリンクと参照の項目
    linked_markdown = cast("str", linked.json()["markdown"])
    assert linked.status_code == 200
    assert linked.json()["conversionError"] is None
    assert "[起動](../symbol/symbol.yaml#__main__py)" in linked_markdown
    assert r"[記号 / rules\[\_\_main\_\_.py\]](../symbol/symbol.yaml#__main__py)" in linked_markdown


# 設定の設計書 c1（設定ファイルの値を表示するキーと、表示しないキーを持つ）
CONFIG_DOC: PlainDict = {
    "id": "c1",
    "title": "設定 c1",
    "settings": [
        {"key": "server.port", "file": "config/defaults.yaml", "description": "数（YAML）"},
        {"key": "limit.count", "file": "config/defaults.json", "description": "数（JSON）"},
        {"key": "retry.max", "file": "config/defaults.toml", "description": "数（TOML）"},
        {"key": "server.debug", "file": "config/defaults.yaml", "description": "真偽"},
        {"key": "server.prefix", "file": "config/defaults.yaml", "description": "空の文字列"},
        {"key": "server.proxy", "file": "config/defaults.yaml", "description": "null"},
        {"key": "server.hosts", "file": "config/defaults.yaml", "description": "空の配列"},
        {"key": "server.origins[]", "file": "config/defaults.yaml", "description": "配列"},
        {"key": "server.pattern", "file": "config/defaults.yaml", "description": "記号"},
        {"key": "auth", "file": "config/defaults.yaml", "description": "親"},
        {
            "key": "auth.token",
            "file": "config/defaults.yaml",
            "description": "秘密",
            "secret": True,
        },
        {"key": "notifies[]", "file": "config/defaults.yaml", "description": "通知先"},
        {
            "key": "notifies[].webhook_url",
            "file": "config/defaults.yaml",
            "description": "通知先の URL",
            "secret": True,
        },
    ],
    "overrides": [
        {"file": "config/settings.prod.yaml", "key": "server.port", "description": "本番の数"},
        {"file": "config/settings.prod.yaml", "key": "auth.token", "description": "本番の秘密"},
    ],
}


def _column(rows: list[list[str]], title: str) -> list[str]:
    """表の 1 つの列のセルを、見出し行を除いて並べる。"""
    index = rows[0].index(title)
    return [cells[index] for cells in rows[1:]]


def test_normal_when_config_defaults_added(
    write_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """設定の設計書のキー一覧と環境ごとの差分に、同じリビジョンの設定ファイルの値を加えて返却する（正常系）。"""
    # 準備
    source = config_source(write_index, {"c1": CONFIG_DOC})
    old = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=source.develop,
        check=True,
        capture_output=True,
        text=True,
        timeout=COMMAND_WAIT_SEC,
    ).stdout.strip()
    (source.develop / "config" / "defaults.yaml").write_text(
        CONFIG_FILES["config/defaults.yaml"].replace("port: 8080", "port: 8081"), encoding="utf-8"
    )
    for args in (["commit", "-qam", "数"], ["push", "-q"]):
        subprocess.run(
            ["git", *args],
            cwd=source.develop,
            check=True,
            capture_output=True,
            timeout=COMMAND_WAIT_SEC,
        )
    env = make_server(write_index)
    url = "/_api/sources/sample/docs/configs/c1"
    # 実行
    latest = env.client.get(url)
    at_old = env.client.get(url, params={"ref": old})
    compared = env.client.get(url, params={"diff": old})
    # 検証
    assert latest.status_code == 200, latest.json()
    body = cast("PlainDict", latest.json())
    settings = table_rows(str(body["markdown"]), "キー一覧")
    overrides = table_rows(str(body["markdown"]), "環境ごとの差分")
    assert settings[0] == ["キー", "ファイル", "既定値", "説明", "秘密"]
    assert _column(settings, "既定値") == [
        "8081",
        "20",
        "3",
        "false",
        '""',
        "null",
        "[]",
        "a.example・b.example",
        r"a\|b \*c\*",
        "",
        "",
        "",
        "",
    ]
    assert overrides == [
        ["ファイル", "キー", "値", "説明"],
        ["config/settings.prod.yaml", "server.port", "9090", "本番の数"],
        ["config/settings.prod.yaml", "auth.token", "", "本番の秘密"],
    ]
    assert "dummy-secret" not in latest.text
    assert "dummy-webhook" not in latest.text
    # 編集の情報は、設計書の値のみから作成する
    edit = as_mapping(body["edit"])
    assert edit["source"] == (source.develop / "configs" / "c1.yaml").read_text(encoding="utf-8")
    blocks = {str(block["path"]): block for block in map(as_mapping, as_sequence(edit["blocks"]))}
    # 真偽の列を持つキー一覧は、表示した場所では編集できない
    assert list(blocks) == ["id", "overrides"]
    assert blocks["overrides"]["value"] == CONFIG_DOC["overrides"]
    assert blocks["overrides"]["columns"] == ["file", "key", "description"]
    # リビジョンを指した場合は、そのリビジョンの設定ファイルの値にする
    assert at_old.status_code == 200, at_old.json()
    old_rows = table_rows(cast("str", at_old.json()["markdown"]), "キー一覧")
    assert _column(old_rows, "既定値")[0] == "8080"
    # 設定ファイルのみの変更は、文書の変更にしない
    assert compared.status_code == 200, compared.json()
    assert compared.json()["diff"]["change"] is None


def test_normal_when_config_default_unavailable(
    write_index: RealIndex,
    make_server: Callable[..., ServerEnv],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """設定ファイルか値を取得できないキーを空欄にし、文書を 200 で返却する（正常系）。"""
    # 準備
    home = tmp_path / "home"
    user_settings = home / ".config" / "sample" / "settings.yaml"
    user_settings.parent.mkdir(parents=True)
    user_settings.write_text("home: home-only-value\n", encoding="utf-8")
    monkeypatch.setenv("HOME", str(home))
    partial: PlainDict = {
        "id": "c2",
        "title": "設定 c2",
        "settings": [
            {"key": "server.port", "file": "config/defaults.yaml", "description": "取得できる"},
            {"key": "server.port", "file": "config/none.yaml", "description": "無いファイル"},
            {"key": "home", "file": "~/.config/sample/settings.yaml", "description": "ホーム"},
            {"key": "SAMPLE_PORT", "file": "環境変数", "description": "環境変数"},
            {"key": "outside", "file": "../outside.yaml", "description": "配信元の外"},
            {"key": "server.port", "file": "config/broken.yaml", "description": "構文の誤り"},
            {"key": "server.none", "file": "config/defaults.yaml", "description": "無いキー"},
            {
                "key": "notifies[].webhook_url",
                "file": "config/defaults.yaml",
                "description": "配列の要素のキー",
            },
        ],
    }
    nothing: PlainDict = {
        "id": "c3",
        "title": "設定 c3",
        "settings": [
            {"key": "SAMPLE_PORT", "file": "環境変数", "description": "数"},
            {"key": "SAMPLE_HOST", "file": "環境変数", "description": "名前"},
        ],
    }
    source = config_source(write_index, {"c2": partial, "c3": nothing})
    (source.repo.parent / "outside.yaml").write_text("outside: outside-value\n", encoding="utf-8")
    env = make_server(write_index)
    # 実行
    some = env.client.get("/_api/sources/sample/docs/configs/c2")
    none = env.client.get("/_api/sources/sample/docs/configs/c3")
    # 検証
    assert some.status_code == 200, some.json()
    assert some.json()["conversionError"] is None
    rows = table_rows(cast("str", some.json()["markdown"]), "キー一覧")
    assert _column(rows, "説明") == [
        "取得できる",
        "無いファイル",
        "ホーム",
        "環境変数",
        "配信元の外",
        "構文の誤り",
        "無いキー",
        "配列の要素のキー",
    ]
    assert _column(rows, "既定値") == ["8080", "", "", "", "", "", "", ""]
    assert "home-only-value" not in some.text
    assert "outside-value" not in some.text
    assert none.status_code == 200, none.json()
    assert table_rows(cast("str", none.json()["markdown"]), "キー一覧") == [
        ["キー", "ファイル", "説明"],
        [r"SAMPLE\_PORT", "環境変数", "数"],
        [r"SAMPLE\_HOST", "環境変数", "名前"],
    ]


def test_normal_when_config_defaults_in_document(
    write_index: RealIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """設計書が `default`・`value` を持つ行は設計書の値、持たない行は設定ファイルの値を返却する（正常系）。"""
    # 準備
    document: PlainDict = {
        "id": "old-c4",
        "title": "設定 c4",
        "settings": [
            {
                "key": "server.port",
                "file": "config/defaults.yaml",
                "default": "7000",
                "description": "設計書の値",
            },
            {
                "key": "server.timeout",
                "file": "config/defaults.yaml",
                "description": "設定ファイルの値",
            },
        ],
        "overrides": [
            {
                "file": "config/settings.prod.yaml",
                "key": "server.port",
                "value": "7001",
                "description": "設計書の差分",
            }
        ],
    }
    config_source(write_index, {"old-c4": document})
    env = make_server(write_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs/configs/old-c4")
    # 検証
    assert response.status_code == 200, response.json()
    markdown = cast("str", response.json()["markdown"])
    assert table_rows(markdown, "キー一覧") == [
        ["キー", "ファイル", "既定値", "説明"],
        ["server.port", "config/defaults.yaml", "7000", "設計書の値"],
        ["server.timeout", "config/defaults.yaml", "45", "設定ファイルの値"],
    ]
    assert table_rows(markdown, "環境ごとの差分") == [
        ["ファイル", "キー", "値", "説明"],
        ["config/settings.prod.yaml", "server.port", "7001", "設計書の差分"],
    ]


BASH_BLOCK = "```bash\nuv run pytest\n```"
YAML_BLOCK = "```yaml\nport: 1\n```"
SCALARS = {"kind": "定期", "command": BASH_BLOCK, "limit": 3, "owner": "運用"}
CODE_SCHEMA = """\
type: object
title: コードブロックを持つ文書
properties:
  id: {type: string, title: ID}
  name: {type: string, title: 名前}
  four:
    type: object
    title: 4 つの並び
    x-heading: 4 つの並び
    properties: &scalars
      kind: {title: 種類}
      command: {title: 実行}
      limit: {title: 上限}
      owner: {title: 担当}
  three:
    type: object
    title: 3 つの並び
    x-heading: 3 つの並び
    properties: {kind: {title: 種類}, command: {title: 実行}, example: {title: 例}}
  attributes:
    type: object
    title: 属性
    x-heading: 属性
    x-shape: attributes
    properties: *scalars
  rows:
    title: 一覧
    x-heading: 一覧
    x-shape: table
    items:
      properties:
        name: {title: 名前}
        text: {title: 説明}
        example: {title: 例}
        detail: {title: 詳細}
"""


def _code_block_source() -> IndexSource:
    """コードブロックを持つ値の文書 `code` と、その配列を埋め込む文書 1 を持つ配信元を作る。"""
    code = doc(
        "code",
        "code/code.yaml",
        kind="code",
        data={
            "id": "code",
            "name": "コードブロック",
            "four": SCALARS,
            "three": {
                "kind": "手動",
                "command": BASH_BLOCK,
                "example": f"次を指定する。\n\n{YAML_BLOCK}",
            },
            "attributes": SCALARS,
            "rows": [
                {
                    "name": "文の後",
                    "text": f"次を実行する。\n\n{BASH_BLOCK}",
                    "example": YAML_BLOCK,
                },
                {
                    "name": "先頭",
                    "text": BASH_BLOCK,
                    "example": "1 行",
                    "detail": {"note": "補足の文", "code": YAML_BLOCK},
                },
                {"name": "対象外", "text": "記号は ``` で囲む", "example": "1 行目\n2 行目"},
            ],
        },
    )
    embedding = doc(
        "doc-1",
        "docs/doc-1.yaml",
        data={
            "id": "doc-1",
            "name": "文書 1",
            "description": "<!-- embed: code/code.yaml#rows -->",
        },
    )
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("code", ["code/*.yaml"], as_mapping(load_yaml(CODE_SCHEMA))),
    ]
    return IndexSource(documents=rows, docs={None: _sample(code, doc_1=embedding)})


def test_normal_when_code_block_in_value(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """コードブロックを持つ値を、「項目 / 値」の表の後か行の詳細に、コードブロックのまま出力する（正常系）。"""
    # 準備
    mock_index.serve("sample", _code_block_source())
    env = make_server(mock_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs/code/code.yaml")
    embedded = env.client.get("/_api/sources/sample/docs/docs/doc-1.yaml")
    # 検証
    assert response.status_code == 200
    assert embedded.status_code == 200
    markdown = cast("str", response.json()["markdown"])
    embedded_markdown = cast("str", embedded.json()["markdown"])
    # 4 つの並びと `x-shape: attributes`: 残りの 3 項目の表の後に、コードブロックを配置する
    four = (
        "| 項目 | 値 |\n| --- | --- |\n| 種類 | 定期 |\n| 上限 | 3 |\n| 担当 | 運用 |\n<!-- /table -->\n\n"
        "**実行**\n\n```bash\nuv run pytest\n```\n"
    )
    assert four in _section(markdown, "4 つの並び")
    assert four in _section(markdown, "属性")
    # 3 つの並び: 残りの 1 項目の表の後に、2 つの項目を記載順に配置する
    assert (
        "| 項目 | 値 |\n| --- | --- |\n| 種類 | 手動 |\n<!-- /table -->\n\n"
        "**実行**\n\n```bash\nuv run pytest\n```\n\n"
        "**例**\n\n次を指定する。\n\n```yaml\nport: 1\n```\n"
    ) in _section(markdown, "3 つの並び")
    # 配列の表と行の詳細
    assert (
        "| 名前 | 説明 | 例 | 詳細 |\n| --- | --- | --- | --- |\n"
        "| 文の後 | 次を実行する。… | … |  |\n"
        "| 先頭 | … | 1 行 | … |\n"
        "| 対象外 | 記号は ``` で囲む | 1 行目<br>2 行目 |  |\n<!-- /table -->\n\n"
        '<!-- row-detail: {"at": 1} -->\n\n'
        "**説明**\n\n次を実行する。\n\n```bash\nuv run pytest\n```\n\n"
        "**例**\n\n```yaml\nport: 1\n```\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 2} -->\n\n'
        "**説明**\n\n```bash\nuv run pytest\n```\n\n"
        "**詳細**\n\n**note**\n\n補足の文\n\n**code**\n\n```yaml\nport: 1\n```\n\n<!-- /row-detail -->"
    ) in _section(markdown, "一覧")
    assert '"at": 3' not in markdown
    # 埋め込みの表（列名はキー）
    assert (
        "| name | text | example | detail |\n| --- | --- | --- | --- |\n"
        "| 文の後 | 次を実行する。… | … |  |\n"
        "| 先頭 | … | 1 行 | … |\n"
        "| 対象外 | 記号は ``` で囲む | 1 行目<br>2 行目 |  |\n<!-- /table -->\n\n"
        '<!-- row-detail: {"at": 1} -->\n\n'
        "**text**\n\n次を実行する。\n\n```bash\nuv run pytest\n```\n\n"
        "**example**\n\n```yaml\nport: 1\n```\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 2} -->\n\n'
        "**text**\n\n```bash\nuv run pytest\n```\n\n"
        "**detail**\n\n**note**\n\n補足の文\n\n**code**\n\n```yaml\nport: 1\n```\n\n<!-- /row-detail -->"
    ) in embedded_markdown
    assert '"at": 3' not in embedded_markdown


VALUE_TABLE = "| 値 | 意味 |\n| --- | --- |\n| a | 開始 |"
MARKED_VALUE_TABLE = '<!-- table: {"kind": "data"} -->\n\n| 値 |\n| --- |\n| b |\n\n<!-- /table -->'
TABLE_SCHEMA = """\
type: object
title: 表を持つ文書
properties:
  id: {type: string, title: ID}
  name: {type: string, title: 名前}
  three:
    type: object
    title: 3 つの並び
    x-heading: 3 つの並び
    properties: {kind: {title: 種類}, values: {title: 値}, owner: {title: 担当}}
  rows:
    title: 一覧
    x-heading: 一覧
    x-shape: table
    items:
      properties:
        name: {title: 名前}
        text: {title: 説明}
        example: {title: 例}
        detail: {title: 詳細}
"""


def _table_source() -> IndexSource:
    """表を持つ値の文書 `table` と、その配列を埋め込む文書 1 を持つ配信元を作る。"""
    table = doc(
        "table",
        "table/table.yaml",
        kind="table",
        data={
            "id": "table",
            "name": "表",
            "three": {
                "kind": "定期",
                "values": f"次の値を指定する。\n\n{VALUE_TABLE}",
                "owner": "運用",
            },
            "rows": [
                {
                    "name": "文の後",
                    "text": f"次の値を指定する。\n\n{VALUE_TABLE}",
                    "example": BASH_BLOCK,
                },
                {"name": "先頭", "text": VALUE_TABLE},
                {"name": "マーカー", "text": MARKED_VALUE_TABLE},
                {"name": "入れ子", "detail": {"note": "補足の文", "table": VALUE_TABLE}},
                {
                    "name": "箇条書き",
                    "text": "次を確認する。\n\n- 項目\n\n  | 順 |\n  | --- |\n  | 1 |",
                },
                {"name": "縦線", "text": "a | b のどちらか"},
                {"name": "セルの数", "text": "| a | b |\n| --- |"},
                {"name": "コードの中", "text": "```md\n| a |\n| --- |\n```"},
            ],
        },
    )
    embedding = doc(
        "doc-1",
        "docs/doc-1.yaml",
        data={
            "id": "doc-1",
            "name": "文書 1",
            "description": "<!-- embed: table/table.yaml#rows -->",
        },
    )
    rows = [
        row("sample", ["docs/*.yaml"]),
        row("table", ["table/*.yaml"], as_mapping(load_yaml(TABLE_SCHEMA))),
    ]
    return IndexSource(documents=rows, docs={None: _sample(table, doc_1=embedding)})


def test_normal_when_table_in_value(
    mock_index: MockIndex, make_server: Callable[..., ServerEnv]
) -> None:
    """Markdown の表を持つ値を、オブジェクトの配列の表の行の詳細に、表のまま出力する（正常系）。"""
    # 準備
    mock_index.serve("sample", _table_source())
    env = make_server(mock_index)
    # 実行
    response = env.client.get("/_api/sources/sample/docs/table/table.yaml")
    embedded = env.client.get("/_api/sources/sample/docs/docs/doc-1.yaml")
    # 検証
    assert response.status_code == 200
    assert embedded.status_code == 200
    markdown = cast("str", response.json()["markdown"])
    embedded_markdown = cast("str", embedded.json()["markdown"])
    # 「項目 / 値」の表: 改行を含む値と同じく、全文を行の詳細に配置する
    assert (
        "| 項目 | 値 |\n| --- | --- |\n"
        "| 種類 | 定期 |\n| 値 | 次の値を指定する。… |\n| 担当 | 運用 |\n<!-- /table -->\n\n"
        '<!-- row-detail: {"at": 2} -->\n\n'
        "次の値を指定する。\n\n| 値 | 意味 |\n| --- | --- |\n| a | 開始 |\n\n<!-- /row-detail -->"
    ) in _section(markdown, "3 つの並び")
    # 配列の表と行の詳細
    assert (
        "| 名前 | 説明 | 例 | 詳細 |\n| --- | --- | --- | --- |\n"
        "| 文の後 | 次の値を指定する。… | … |  |\n"
        "| 先頭 | … |  |  |\n"
        "| マーカー | … |  |  |\n"
        "| 入れ子 |  |  | … |\n"
        "| 箇条書き | 次を確認する。… |  |  |\n"
        "| 縦線 | a \\| b のどちらか |  |  |\n"
        "| セルの数 | \\| a \\| b \\|<br>\\| --- \\| |  |  |\n"
        "| コードの中 | … |  |  |\n<!-- /table -->\n\n"
        '<!-- row-detail: {"at": 1} -->\n\n'
        "**説明**\n\n次の値を指定する。\n\n| 値 | 意味 |\n| --- | --- |\n| a | 開始 |\n\n"
        "**例**\n\n```bash\nuv run pytest\n```\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 2} -->\n\n'
        "**説明**\n\n| 値 | 意味 |\n| --- | --- |\n| a | 開始 |\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 3} -->\n\n'
        '**説明**\n\n<!-- table: {"kind": "data"} -->\n\n| 値 |\n| --- |\n| b |\n\n<!-- /table -->\n\n'
        "<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 4} -->\n\n'
        "**詳細**\n\n**note**\n\n補足の文\n\n"
        "**table**\n\n| 値 | 意味 |\n| --- | --- |\n| a | 開始 |\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 5} -->\n\n'
        "**説明**\n\n次を確認する。\n\n- 項目\n\n  | 順 |\n  | --- |\n  | 1 |\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 8} -->\n\n'
        "**説明**\n\n```md\n| a |\n| --- |\n```\n\n<!-- /row-detail -->"
    ) in _section(markdown, "一覧")
    # 埋め込みの表（列名はキー）
    assert (
        "| name | text | example | detail |\n| --- | --- | --- | --- |\n"
        "| 文の後 | 次の値を指定する。… | … |  |\n"
        "| 先頭 | … |  |  |\n"
        "| マーカー | … |  |  |\n"
        "| 入れ子 |  |  | … |\n"
        "| 箇条書き | 次を確認する。… |  |  |\n"
        "| 縦線 | a \\| b のどちらか |  |  |\n"
        "| セルの数 | \\| a \\| b \\|<br>\\| --- \\| |  |  |\n"
        "| コードの中 | … |  |  |\n<!-- /table -->\n\n"
        '<!-- row-detail: {"at": 1} -->\n\n'
        "**text**\n\n次の値を指定する。\n\n| 値 | 意味 |\n| --- | --- |\n| a | 開始 |\n\n"
        "**example**\n\n```bash\nuv run pytest\n```\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 2} -->\n\n'
        "**text**\n\n| 値 | 意味 |\n| --- | --- |\n| a | 開始 |\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 3} -->\n\n'
        '**text**\n\n<!-- table: {"kind": "data"} -->\n\n| 値 |\n| --- |\n| b |\n\n<!-- /table -->\n\n'
        "<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 4} -->\n\n'
        "**detail**\n\n**note**\n\n補足の文\n\n"
        "**table**\n\n| 値 | 意味 |\n| --- | --- |\n| a | 開始 |\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 5} -->\n\n'
        "**text**\n\n次を確認する。\n\n- 項目\n\n  | 順 |\n  | --- |\n  | 1 |\n\n<!-- /row-detail -->\n\n"
        '<!-- row-detail: {"at": 8} -->\n\n'
        "**text**\n\n```md\n| a |\n| --- |\n```\n\n<!-- /row-detail -->"
    ) in embedded_markdown


def _section(markdown: str, heading: str) -> str:
    """2 階層目の見出しの下の本文を、次の見出しまで返却する。"""
    return markdown.split(f"## {heading}\n", 1)[1].split("\n## ", 1)[0]


async def _cancel_while_connecting(settings: Path, mock: MockIndex) -> tuple[int, int]:
    """文書の取得を開始の直後に繰り返し取り消し、その後の取得のステータスと、アプリの終了後に残る接続の数を返却する。

    イベントループが終了すると残った接続も閉じられるため、アプリの終了と接続の計数を同じイベントループで行う。
    """
    terminal = load_terminal_config(settings)
    app = build_app(build_handlers(terminal), mdmark_version=terminal.mdmark_version)
    path = "/_api/sources/sample/docs/docs/doc-1.yaml"
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=LOCAL_BASE_URL
        ) as client,
    ):
        for seconds in (0.0005, 0.001, 0.002, 0.005):
            for _ in range(50):
                request = asyncio.create_task(client.get(path))
                await asyncio.sleep(seconds)
                request.cancel()
                await asyncio.gather(request, return_exceptions=True)
        response = await client.get(path)
    return response.status_code, await asyncio.to_thread(mock.remaining_connections)


def test_normal_when_request_canceled_while_connecting(
    sample_index: MockIndex, write_settings: Callable[..., Path]
) -> None:
    """接続の確立の途中で文書の取得を打ち切っても、project-index への接続を残さない（正常系）。"""
    # 準備
    sample_index.delay_sec = 0.02
    settings = write_settings(sample_index.address)
    # 実行
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always", ResourceWarning)
        status, remaining = asyncio.run(_cancel_while_connecting(settings, sample_index))
        gc.collect()
    # 検証
    assert status == 200
    assert remaining == 0
    assert [str(item.message) for item in caught if "unclosed" in str(item.message)] == []
