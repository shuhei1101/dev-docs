"""種類のスキーマの 1 つの定義から、キーを既定値つきで取り出す型。"""

from __future__ import annotations

from dataclasses import dataclass

from dev_docs.shared.plain_value import PlainMapping, PlainValue, mapping_of, text_of


@dataclass(frozen=True, slots=True, kw_only=True)
class SchemaNode:
    """種類のスキーマの 1 つの定義（最上位・`properties` の子・`items`）。"""

    # 包んだ定義そのもの（書き換えない）
    raw: PlainMapping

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
        return {
            key: SchemaNode.of(value)
            for key, value in mapping_of(self.raw.get("properties")).items()
        }

    def child(self, key: str) -> SchemaNode:
        """キーの子の定義を返却する（無ければ空の定義）。"""
        return SchemaNode.of(mapping_of(self.raw.get("properties")).get(key))

    @property
    def element(self) -> SchemaNode:
        """配列の要素の定義（`items`）を返却する。"""
        return SchemaNode.of(self.raw.get("items"))

    def without_heading(self) -> SchemaNode:
        """`x-heading` を `None` にした定義を返却する。"""
        return SchemaNode(raw={**self.raw, "x-heading": None})

    def get(self, key: str) -> PlainValue:
        """メソッドを持たないキーの値を返却する（無ければ `None`）。"""
        return self.raw.get(key)
