"""画面（React の SPA）のビルドを返却する。"""

from __future__ import annotations

import html
import json
from collections.abc import Mapping, Sequence
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, Response
from starlette.routing import BaseRoute, Match
from starlette.types import Scope

from dev_docs.features.settings.types import ScreenTimeouts
from dev_docs.shared.errors import ScreenBuildMissingError

SCREEN_DIST_DIR = Path(__file__).parent.parent / "screen"
EXCLUDED_PREFIXES = ("_api", "mcp", "_admin")
NON_GET_METHODS = ("POST", "PUT", "PATCH", "DELETE")
IMMUTABLE_CACHE = "public, max-age=31536000, immutable"
NO_CACHE = "no-cache"
ASSETS_PREFIX = "assets/"
MDMARK_VERSION_META = "mdmark-version"
# 画面の制限時間（秒）の JSON を入れる meta の名前
TIMEOUTS_META = "dev-docs-timeouts"


def build_screen_router(
    dist_dir: Path, *, mdmark_version: str, timeouts: ScreenTimeouts
) -> APIRouter:
    """画面のビルド（`index.html` と `assets/`）を返却するルーターを作る。"""
    router = APIRouter()

    @router.get("/{path:path}", include_in_schema=False)
    def screen(path: str) -> Response:
        # API・MCP の誤ったパスには画面を返却しない
        if path.split("/", 1)[0] in EXCLUDED_PREFIXES:
            raise HTTPException(status_code=404)
        if path.startswith(ASSETS_PREFIX):
            root = dist_dir.resolve()
            file = (root / path).resolve()
            if not file.is_relative_to(root) or not file.is_file():
                raise HTTPException(status_code=404)
            return FileResponse(file, headers={"Cache-Control": IMMUTABLE_CACHE})
        index = dist_dir / "index.html"
        if not index.is_file():
            raise ScreenBuildMissingError(
                message=f"画面のビルドがありません（{index}）",
                next_steps=[
                    "frontend/ で画面をビルドする（vite build。出力先は src/dev_docs/screen/）"
                ],
            )
        return HTMLResponse(
            _with_metas(
                index.read_text(encoding="utf-8"),
                {
                    MDMARK_VERSION_META: mdmark_version,
                    TIMEOUTS_META: json.dumps(
                        {"apiSec": timeouts.api_sec, "mdmarkSec": timeouts.mdmark_sec}
                    ),
                },
            ),
            headers={"Cache-Control": NO_CACHE},
        )

    @router.api_route("/{path:path}", methods=list(NON_GET_METHODS), include_in_schema=False)
    def reject(path: str, request: Request) -> None:
        # API・MCP・管理の頭のパス: 他のルートに無いメソッドなら 405、パス自体が無ければ 404
        if path.split("/", 1)[0] in EXCLUDED_PREFIXES:
            allowed = _allowed_methods(request.app.router.routes, request.scope, router)
            if allowed:
                raise HTTPException(status_code=405, headers={"Allow": ", ".join(allowed)})
            raise HTTPException(status_code=404)
        # 画面のパス: 画面の配信は GET だけを受ける
        raise HTTPException(status_code=405, headers={"Allow": "GET"})

    return router


def _allowed_methods(routes: Sequence[BaseRoute], scope: Scope, own: APIRouter) -> list[str]:
    """画面の配信のルーターを除くルートのうち、パスに該当しメソッドが合わないルートのメソッドを返却する。"""
    allowed: list[str] = []
    for route in routes:
        # 画面の配信のルーター自身（GET の全てのパスに該当する）は照合しない
        included = getattr(route, "original_router", None)
        if included is own or route in own.routes:
            continue
        # 取り込んだルーター: 該当した子のメソッドを返却しないため、中のルートを照合する
        if isinstance(included, APIRouter):
            allowed.extend(_allowed_methods(included.routes, scope, own))
            continue
        match, _ = route.matches(scope)
        if match == Match.PARTIAL:
            allowed.extend(sorted(getattr(route, "methods", None) or ()))
    return list(dict.fromkeys(allowed))


def _with_metas(index_html: str, metas: Mapping[str, str]) -> str:
    """`index.html` の最初の `<head>` の直後に、名前ごとの値の meta を入れる。"""
    tags = "".join(
        f'<meta name="{name}" content="{html.escape(content)}">' for name, content in metas.items()
    )
    return index_html.replace("<head>", f"<head>{tags}", 1)
