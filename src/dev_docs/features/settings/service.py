"""設定画面からの `sources[]` の保存の依頼。"""

from __future__ import annotations

import logging
from collections.abc import Sequence

from dev_docs.features.settings.types import SourceEntry
from dev_docs.integrations.project_index.client import ProjectIndexClient
from dev_docs.integrations.project_index.types import OUTSIDE_READ_DEFAULT, SettingsSourcesView
from dev_docs.shared.plain_value import PlainDict

logger = logging.getLogger(__name__)


def _to_row(entry: SourceEntry) -> PlainDict:
    """既定値と同じキーを送信しない `sources[]` の 1 行にする。"""
    row: PlainDict = {}
    if entry.id is not None:
        row["id"] = entry.id
    row["config"] = list(entry.config)
    if not entry.enabled:
        row["enabled"] = False
    if entry.outside_read != OUTSIDE_READ_DEFAULT:
        row["outside_read"] = entry.outside_read
    if entry.storage is not None:
        row["storage"] = {"type": entry.storage.type}
    scope: PlainDict = {}
    if entry.scope.read:
        scope["read"] = list(entry.scope.read)
    if entry.scope.write is not None:
        scope["write"] = list(entry.scope.write)
    if scope:
        row["scope"] = scope
    return row


async def save_sources(
    client: ProjectIndexClient,
    sources: Sequence[SourceEntry],
    *,
    expected_version: str | None = None,
) -> SettingsSourcesView:
    """送信された `sources[]` を内容のバージョンとともに project-index へ送信し、読み直した後の行・状態・内容のバージョンを返却する。"""
    view = await client.put_settings_sources(
        [_to_row(entry) for entry in sources], expected_version=expected_version
    )
    logger.info("端末の設定の sources の保存を依頼した（%s 行）", len(sources))
    return view
