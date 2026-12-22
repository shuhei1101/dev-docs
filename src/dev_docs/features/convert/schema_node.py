"""種類のスキーマの 1 つの定義から、キーを既定値つきで取り出す型。"""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass

from dev_docs.shared.plain_value import PlainMapping, PlainValue, mapping_of, mappings_of, text_of

# 値が Markdown の本文であることを表す `contentMediaType` の値
MARKDOWN_MEDIA_TYPE = "text/markdown"


def _with_all_of(definition: PlainMapping) -> Iterator[PlainMapping]:
    """定義と、その `allOf` の要素（入れ子を含む）を順に並べる。"""
    yield definition
    for part in mappings_of(definition.get("allOf")):
        yield from _with_all_of(part)


@dataclass(frozen=True, slots=True, kw_only=True)
class SchemaNode:
    """種類のスキーマの 1 つの定義（最上位・`properties` の子・`items`）。"""

    # 包んだ定義そのもの（書き換えない）
    raw: PlainMapping
    # 親の定義の `allOf` の要素と `additionalProperties` から見つけた、同じ項目の `raw` 以外の定義（Markdown と定めた値かの判定だけに使用する）
    others: tuple[PlainMapping, ...] = ()

    @classmethod
    def of(cls, value: PlainValue) -> SchemaNode:
        """素の値を包む（辞書でなければ空の定義）。"""
        return cls(raw=mapping_of(value))

    def title_or(self, key: str) -> str:
        """`title`（無いか空ならキー）を返却する。"""
        return text_of(self.raw, "title", key)

    def heading_or(self, key: str) -> str:
        """`x-heading`、無ければ `title`、無ければキーを返却する。"""
        return text_of(self.raw, "x-heading", self.title_or(key))

    @property
    def heading(self) -> PlainValue:
        """`x-heading` の値をそのまま返却する。"""
        return self.raw.get("x-heading")

    @property
    def shape(self) -> str | None:
        """`x-shape` を返却する（文字列でなければ `None`）。"""
        value = self.raw.get("x-shape")
        return value if isinstance(value, str) else None

    @property
    def x_key(self) -> str | None:
        """`x-key` を返却する（無いか空なら `None`）。"""
        value = self.raw.get("x-key")
        return value if isinstance(value, str) and value else None

    @property
    def hidden(self) -> bool:
        """`x-hidden` が `true` かを返却する。"""
        return self.raw.get("x-hidden") is True

    @property
    def is_string(self) -> bool:
        """文字列（`enum` を含む）の項目かを返却する。"""
        return self.raw.get("type") == "string" or "enum" in self.raw

    @property
    def properties(self) -> dict[str, SchemaNode]:
        """`properties` のキーごとの定義を並びのまま返却する。"""
        return {key: self.child(key) for key in mapping_of(self.raw.get("properties"))}

    def child(self, key: str) -> SchemaNode:
        """キーの子の定義を返却する（無ければ空の定義）。"""
        raw = mapping_of(self.raw.get("properties")).get(key)
        # 定義ごとに、`properties` にキーがあればその値、無ければ `additionalProperties` の値
        found = [
            mapping_of(definition.get("properties")).get(
                key, definition.get("additionalProperties")
            )
            for definition in self._definitions()
        ]
        return self._node(raw, found)

    @property
    def element(self) -> SchemaNode:
        """配列の要素の定義（`items`）を返却する。"""
        found = [definition.get("items") for definition in self._definitions()]
        return self._node(self.raw.get("items"), found)

    @property
    def is_markdown(self) -> bool:
        """同じ項目の定義のどれかが、値を Markdown の本文と定めているかを返却する。"""
        return any(
            definition.get("contentMediaType") == MARKDOWN_MEDIA_TYPE
            for definition in self._definitions()
        )

    def _definitions(self) -> list[PlainMapping]:
        """同じ項目の全ての定義（`raw`・`others` と、それぞれの `allOf` の要素）を並べる。"""
        return [part for item in (self.raw, *self.others) for part in _with_all_of(item)]

    @staticmethod
    def _node(raw: PlainValue, found: Sequence[PlainValue]) -> SchemaNode:
        """`raw` の定義に、`found` のうち `raw` でない辞書の定義を添えて包む。"""
        others = tuple(item for item in found if isinstance(item, Mapping) and item is not raw)
        return SchemaNode(raw=mapping_of(raw), others=others)

    def without_heading(self) -> SchemaNode:
        """`x-heading` を `None` にした定義を返却する。"""
        return SchemaNode(raw={**self.raw, "x-heading": None}, others=self.others)

    def get(self, key: str) -> PlainValue:
        """メソッドを持たないキーの値を返却する（無ければ `None`）。"""
        return self.raw.get(key)
