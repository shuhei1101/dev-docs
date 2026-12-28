"""YAML の読み込みと往復編集の読み込み・書き込み。"""

from __future__ import annotations

from collections.abc import MutableMapping
from io import StringIO
from typing import Protocol, override

from ruamel.yaml import YAML
from ruamel.yaml.comments import CommentedMap
from ruamel.yaml.error import MarkedYAMLError, YAMLError
from ruamel.yaml.nodes import ScalarNode

from dev_docs.shared.plain_value import PlainValue

YAML_WIDTH = 4096
YAML_INDENT = {"mapping": 2, "sequence": 4, "offset": 2}


class YamlLoadError(ValueError):
    """YAML として読み込めないことを、ファイル・行・列・理由で表す。"""

    def __init__(
        self,
        reason: str,
        *,
        file: str | None = None,
        line: int | None = None,
        column: int | None = None,
    ) -> None:
        super().__init__(reason)
        self.file = file
        self.line = line
        self.column = column
        self.reason = reason

    @override
    def __str__(self) -> str:
        place = ":".join(str(part) for part in (self.file, self.line, self.column) if part)
        return f"{place}: {self.reason}" if place else self.reason


def _error_from(error: Exception, file: str | None, text: str) -> YamlLoadError:
    """ruamel.yaml の誤りを、1 始まりの行と列を持つ `YamlLoadError` にする。"""
    mark = getattr(error, "problem_mark", None)
    # 誤りの 1 行目だけを理由にする
    reason = (getattr(error, "problem", None) or str(error)).strip().splitlines()[0]
    context = getattr(error, "context", None)
    if context:
        reason = f"{context}: {reason}"
    if mark is None:
        return YamlLoadError(reason, file=file)
    # ストリームの終わりで見つけた誤りは、最後の行に収める
    line = min(mark.line + 1, max(len(text.splitlines()), 1))
    return YamlLoadError(reason, file=file, line=line, column=mark.column + 1)


class _SafeYaml(Protocol):
    """safe の方式の ruamel.yaml の `YAML` のうち、読み込みと書き出しで使用するメソッド。"""

    def load(self, stream: str, /) -> PlainValue: ...

    def dump(self, data: PlainValue, stream: StringIO, /) -> None: ...


class _RoundtripYaml(Protocol):
    """往復編集の方式の ruamel.yaml の `YAML` のうち、読み込みと書き出しで使用するメソッド。"""

    def load(self, stream: str, /) -> object: ...

    def dump(self, data: CommentedMap, stream: StringIO, /) -> None: ...


def _safe(yaml: _SafeYaml) -> _SafeYaml:
    """ruamel.yaml の `YAML` を、safe の方式の型で受ける（ruamel.yaml は引数の型を持たない）。"""
    return yaml


def _roundtrip(yaml: _RoundtripYaml) -> _RoundtripYaml:
    """ruamel.yaml の `YAML` を、往復編集の方式の型で受ける。"""
    return yaml


def load_yaml(text: str, *, file: str | None = None) -> PlainValue:
    """YAML の文字列を素の値で読み込む。"""
    yaml = _safe(YAML(typ="safe", pure=True))
    try:
        return yaml.load(text)
    # 位置を持たない YAMLError（使用できない制御文字）と ValueError（無い日付など）も、読み込めない YAML として扱う
    except (YAMLError, ValueError) as error:
        raise _error_from(error, file, text) from error


def load_roundtrip(text: str, *, file: str | None = None) -> CommentedMap:
    """コメントと順序を保つ往復編集の構造で YAML を読み込む。"""
    yaml = YAML(typ="rt", pure=True)
    # 引用符つきの文字列を、引用符の種類を持つ文字列で読み込む（書き出しで同じ引用符になる）
    yaml.preserve_quotes = True
    try:
        value = _roundtrip(yaml).load(text)
    except MarkedYAMLError as error:
        raise _error_from(error, file, text) from error
    if value is None:
        return CommentedMap()
    if not isinstance(value, CommentedMap):
        raise YamlLoadError("最上位が辞書ではありません", file=file)
    return value


def dump_roundtrip(doc: CommentedMap) -> str:
    """往復編集の値を、コメント・順序・字下げを保って文字列にする。"""
    yaml = YAML(typ="rt", pure=True)
    yaml.width = YAML_WIDTH
    yaml.indent(**YAML_INDENT)
    yaml.preserve_quotes = True
    yaml.representer.add_representer(str, _represent_str)
    stream = StringIO()
    _roundtrip(yaml).dump(doc, stream)
    return stream.getvalue()


def dump_yaml(value: PlainValue) -> str:
    """素の値を、ブロックの書式の YAML の文字列にする（末尾の改行を含む）。"""
    yaml = YAML(typ="safe", pure=True)
    yaml.default_flow_style = False
    yaml.allow_unicode = True
    stream = StringIO()
    _safe(yaml).dump(value, stream)
    return stream.getvalue()


class _CommentStore(Protocol):
    """ruamel.yaml の辞書のコメントのうち、キーごとのコメント。"""

    @property
    def items(self) -> MutableMapping[str, object]: ...


class _OrderedMap(Protocol):
    """ruamel.yaml の `CommentedMap` のうち、位置への挿入とコメント。"""

    @property
    def ca(self) -> _CommentStore: ...

    def insert(self, pos: int, key: str, value: object, /) -> None: ...


def _ordered(node: _OrderedMap) -> _OrderedMap:
    """`CommentedMap` を、位置への挿入とコメントを持つ型で受ける。"""
    return node


def roundtrip_entries(node: CommentedMap) -> MutableMapping[str, object]:
    """往復編集の辞書を、キーが文字列で値の型を問わない辞書の型で受ける（ruamel.yaml は型引数を持たない）。"""
    return node


def rename_roundtrip_key(node: CommentedMap, old: str, new: str) -> None:
    """往復編集の辞書のキーを、同じ位置・同じコメントのまま改名する。"""
    entries = roundtrip_entries(node)
    ordered = _ordered(node)
    position = list(entries).index(old)
    comment = ordered.ca.items.pop(old, None)
    value = entries.pop(old)
    ordered.insert(position, new, value)
    if comment is not None:
        ordered.ca.items[new] = comment


class _ScalarRepresenter(Protocol):
    """スカラーを書き出す ruamel.yaml の representer のうち、使用するメソッド。"""

    def represent_scalar(self, tag: str, value: str, style: str | None = None) -> ScalarNode: ...


def _represent_str(representer: _ScalarRepresenter, data: str) -> ScalarNode:
    """改行を含む引用符なしの文字列をブロックのリテラル（`|-`）で書き出す。"""
    if "\n" in data:
        return representer.represent_scalar("tag:yaml.org,2002:str", data, style="|")
    return representer.represent_scalar("tag:yaml.org,2002:str", data)
