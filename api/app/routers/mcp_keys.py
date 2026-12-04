"""MCP keys: listed, created and revoked only from the machine running the app."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app.core.security import is_local
from app.schemas.mcp_keys import CreateKeyBody, key_json
from app.services import mcp_key_service

router = APIRouter()


def _require_local(request: Request) -> None:
    # A token, a device credential or an MCP key never authorizes this: only the PC decides who holds a key.
    if not is_local(request):
        raise HTTPException(status_code=403, detail="MCP keys require a local request")


@router.get("/api/mcp-keys")
def get_mcp_keys(request: Request) -> dict:
    _require_local(request)
    return {"keys": [key_json(info) for info in mcp_key_service.list_keys()]}


@router.post("/api/mcp-keys")
def post_mcp_key(body: CreateKeyBody, request: Request) -> dict:
    _require_local(request)
    info, value = mcp_key_service.create(body.name)
    return key_json(info, value)


@router.delete("/api/mcp-keys/{key_id}")
def delete_mcp_key(key_id: str, request: Request) -> dict:
    _require_local(request)
    mcp_key_service.revoke(key_id)
    return {"revoked": key_id}
