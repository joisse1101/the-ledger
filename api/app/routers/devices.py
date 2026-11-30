"""Device pairing: requests, the PC's approval, the device list, revoking, and proofs."""

from __future__ import annotations

from typing import Annotated, Optional

from fastapi import APIRouter, Header, HTTPException, Request

from app.core.security import is_local
from app.schemas.devices import PairRequestBody, ProofBody, device_json, pair_request_json
from app.services import device_service

router = APIRouter()

DEVICE_HEADER = "x-ledger-device"


def _require_local(request: Request, what: str) -> None:
    # A valid token or device credential never authorizes this: only the PC decides who is paired.
    if not is_local(request):
        raise HTTPException(status_code=403, detail=f"{what} requires a local request")


@router.post("/api/devices/pair-requests")
def post_pair_request(body: PairRequestBody) -> dict:
    return pair_request_json(device_service.create_pair_request(body.name, body.public_key_jwk))


@router.get("/api/devices/pair-requests/{request_id}")
def get_pair_request(request_id: str) -> dict:
    return pair_request_json(device_service.pair_request(request_id))


@router.post("/api/devices/pair-requests/{request_id}/approve")
def post_approve(request_id: str, request: Request) -> dict:
    _require_local(request, "approving a pairing")
    device = device_service.approve(request_id)
    return device_json(device, device_service.sessions_open_by(device.id))


@router.post("/api/devices/pair-requests/{request_id}/reject")
def post_reject(request_id: str, request: Request) -> dict:
    _require_local(request, "rejecting a pairing")
    device_service.reject(request_id)
    return {"rejected": request_id}


@router.get("/api/devices")
def get_devices(
    request: Request, x_ledger_device: Annotated[Optional[str], Header()] = None
) -> dict:
    local = is_local(request)
    if not local and device_service.resolve_credential(x_ledger_device) is None:
        raise HTTPException(status_code=403, detail="listing devices needs a device proof")
    return {
        "devices": [device_json(d, device_service.sessions_open_by(d.id)) for d in device_service.list_devices()],
        "pending": [pair_request_json(r) for r in device_service.pending_requests()] if local else [],
    }


@router.delete("/api/devices/{device_id}")
def delete_device(
    device_id: str, request: Request, x_ledger_device: Annotated[Optional[str], Header()] = None
) -> dict:
    device_service.revoke(
        device_id,
        local=is_local(request),
        caller_device_id=device_service.resolve_credential(x_ledger_device),
    )
    return {"revoked": device_id}


@router.get("/api/devices/challenge")
def get_challenge() -> dict:
    nonce, expires_at = device_service.issue_challenge()
    return {"nonce": nonce, "expires_at": expires_at}


@router.post("/api/devices/proof")
def post_proof(body: ProofBody) -> dict:
    credential, expires_at = device_service.prove(body.device_id, body.nonce, body.signature)
    return {"credential": credential, "expires_at": expires_at}
