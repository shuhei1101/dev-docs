"""端末の設定の取得・保存のルート。"""

from __future__ import annotations

from typing import TYPE_CHECKING

from fastapi import APIRouter, Depends

from dev_docs.features.settings.service import save_sources
from dev_docs.features.settings.types import (
    SettingsSourceRow,
    SettingsSourcesRequest,
    SettingsSourcesResponse,
    SettingsSourceStatus,
    SettingsSourcesView,
    SourceScope,
    SourceStorage,
    settings_status,
)
from dev_docs.integrations.project_index import models
from dev_docs.integrations.project_index.types import SourceState
from dev_docs.server.origin import require_same_origin

if TYPE_CHECKING:
    from dev_docs.main import Handlers

__all__ = ["build_settings_router", "save_sources"]


def _row(
    raw: models.SettingsSourceRow, state: SourceState | None, item: SettingsSourceStatus | None
) -> SettingsSourceRow:
    """project-index の行に状態を重ねる。"""
    return SettingsSourceRow(
        id=state.id if state is not None and state.id is not None else raw.id,
        config=list(raw.config),
        enabled=raw.enabled,
        scope=SourceScope(read=list(raw.scope.read), write=raw.scope.write),
        status=settings_status(state.status) if state is not None else "pending_reload",
        errors=item.errors if item is not None else [],
        config_version=item.config_version if item is not None else None,
        outside_read=raw.outside_read,
        storage=SourceStorage.model_validate(raw.storage.model_dump(mode="json"))
        if raw.storage is not None
        else None,
    )


def build_settings_router(handlers: Handlers) -> APIRouter:
    """端末の設定の取得・保存のルートを持つルーターを作る。"""
    router = APIRouter(tags=["settings"])

    @router.get("/_api/settings/sources", name="get_settings_sources")
    async def get_sources() -> SettingsSourcesView:
        view = await handlers.project_index.settings_sources()
        items = SettingsSourcesResponse.from_states(view.states).sources
        rows = [
            _row(
                raw,
                view.states[index] if index < len(view.states) else None,
                items[index] if index < len(items) else None,
            )
            for index, raw in enumerate(view.rows)
        ]
        return SettingsSourcesView(
            settings_path=view.settings_path, sources=rows, version=view.version
        )

    @router.put(
        "/_api/settings/sources",
        name="put_settings_sources",
        dependencies=[Depends(require_same_origin)],
    )
    async def put_sources(body: SettingsSourcesRequest) -> SettingsSourcesResponse:
        view = await save_sources(
            handlers.project_index, body.sources, expected_version=body.expected_version
        )
        return SettingsSourcesResponse.from_view(view)

    return router
