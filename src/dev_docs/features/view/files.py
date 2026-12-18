"""本文の画像の取得。"""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass
from typing import TYPE_CHECKING

from dev_docs.features.view import document as document_module
from dev_docs.shared.errors import DocumentNotFoundError, ProjectIndexUnreachableError

if TYPE_CHECKING:
    from dev_docs.integrations.project_index.types import FileContent, RefList
    from dev_docs.main import Handlers

# `ref` が 40 桁の commit で Git の配信元の応答の `Cache-Control`
IMMUTABLE_CACHE = "public, max-age=31536000, immutable"
# 長期のキャッシュを付ける `ref` の形式
FULL_COMMIT = re.compile(r"^[0-9a-f]{40}$")
# 取得全体の制限時間（文書の取得と同じ値）
DOCUMENT_FETCH_TIMEOUT_SEC: float = document_module.DOCUMENT_FETCH_TIMEOUT_SEC
NO_CACHE = "no-cache"


@dataclass(frozen=True, slots=True, kw_only=True)
class ImageFile:
    """画面の API が返却するファイルの中身と応答のヘッダー。"""

    content: bytes
    media_type: str
    cache_control: str


async def _fetch(handlers: Handlers, source: str, path: str, ref: str | None) -> ImageFile:
    """ファイルの中身を取得し、キャッシュの指定を決める（制限時間の外側は `get_file` が持つ）。"""
    client = handlers.project_index
    segments = path.split("/")
    # 配信元のフォルダの外を指す・正規化されていないパスは問い合わせずに断る
    if any(segment in {"", ".", ".."} for segment in segments):
        raise DocumentNotFoundError(message=f"ファイルがありません: {path}", missing=[path])
    if ref is None or not FULL_COMMIT.match(ref):
        content = await client.file(source, path, ref=ref)
        return ImageFile(
            content=content.content, media_type=content.media_type, cache_control=NO_CACHE
        )
    try:
        async with asyncio.TaskGroup() as group:
            file_task = group.create_task(client.file(source, path, ref=ref))
            refs_task = group.create_task(client.refs(source, commits=0))
    except ExceptionGroup as group_error:
        raise group_error.exceptions[0] from None
    found: FileContent = file_task.result()
    refs: RefList = refs_task.result()
    return ImageFile(
        content=found.content,
        media_type=found.media_type,
        cache_control=IMMUTABLE_CACHE if refs.git else NO_CACHE,
    )


async def get_file(
    handlers: Handlers, source: str, path: str, *, ref: str | None = None
) -> ImageFile:
    """配信元・リビジョン・パスのファイルを project-index から取得し、キャッシュの指定を決める。"""
    limit = DOCUMENT_FETCH_TIMEOUT_SEC
    try:
        async with asyncio.timeout(limit):
            return await _fetch(handlers, source, path, ref)
    except TimeoutError as error:
        raise ProjectIndexUnreachableError(
            address=handlers.project_index.address,
            reason=f"{limit:g} 秒以内に応答がありませんでした",
            kind="timeout",
        ) from error
