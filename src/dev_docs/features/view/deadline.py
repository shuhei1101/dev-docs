"""文書の取得・本文のプレビュー・本文の画像の取得に共通の、全体の制限時間での打ち切り。"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import TYPE_CHECKING

from dev_docs.shared.errors import ProjectIndexUnreachableError, timeout_reason

if TYPE_CHECKING:
    from dev_docs.main import Handlers

# 文書の取得全体を待つ上限を変更する端末の設定のキー
FETCH_TIMEOUT_KEY = "timeouts.document.fetch_sec"


@asynccontextmanager
async def fetch_deadline(handlers: Handlers) -> AsyncGenerator[None]:
    """中の処理の全体を打ち切り、時間切れを project-index につながらないエラーに変える。"""
    limit = handlers.terminal.timeouts.document.fetch_sec

    def expired() -> ProjectIndexUnreachableError:
        return ProjectIndexUnreachableError(
            address=handlers.project_index.address,
            reason=timeout_reason(limit, FETCH_TIMEOUT_KEY),
            kind="timeout",
        )

    # 途中の問い合わせを待つ処理も取り消すため、問い合わせを待つ時間は残り時間を超えない
    deadline = asyncio.timeout(limit)
    try:
        async with deadline:
            yield
    except TimeoutError as error:
        raise expired() from error
    except ProjectIndexUnreachableError as error:
        when = deadline.when()
        # 問い合わせの打ち切りが同時に発生した: 案内する設定のキーを文書の取得のキーにする
        if (
            error.kind == "timeout"
            and when is not None
            and asyncio.get_running_loop().time() >= when
        ):
            raise expired() from error
        raise
