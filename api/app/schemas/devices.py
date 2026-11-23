"""Request bodies and JSON shapes for the device routes."""

from __future__ import annotations

from pydantic import BaseModel

from app.domain.device_pairing import PairRequest
from app.repositories.device_store import Device


class PairRequestBody(BaseModel):
    name: str
    public_key_jwk: dict


class ProofBody(BaseModel):
    device_id: str
    nonce: str
    signature: str


def pair_request_json(request: PairRequest) -> dict:
    """What the waiting device polls: never the key, only the code and, once approved, its id."""
    return {"id": request.id, "name": request.name, "short_code": request.short_code, "status": request.status,
            "device_id": request.device_id}


def device_json(device: Device, sessions: list[str]) -> dict:
    return {"id": device.id, "name": device.name, "paired_at": device.paired_at, "last_seen": device.last_seen,
            "sessions": sessions}
