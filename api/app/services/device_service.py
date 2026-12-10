"""Device pairing: requests, approval, the device list, revoking, and proving a device holds its key."""

from __future__ import annotations

import logging
import time
import uuid
from typing import Callable, Optional

from app import deps
from app.core.log_context import log_event
from app.domain import device_pairing
from app.domain.device_pairing import PairRequest
from app.repositories import device_store
from app.repositories.device_store import Device, DeviceStore
from app.services.errors import Forbidden, InvalidInput, NotFound

log = logging.getLogger(__name__)

# POSIX seconds; tests replace it to fix `paired_at` and `last_seen`.
clock: Callable[[], float] = time.time

_stores: dict[str, DeviceStore] = {}
_revoke_listeners: list[Callable[[str], None]] = []
_open_sessions: Callable[[str], list[str]] = lambda device_id: []


def _store() -> DeviceStore:
    """One store per file path, so its lock covers every writer of that file."""
    path = device_store.devices_path()
    return _stores.setdefault(str(path), DeviceStore(path))


def on_revoke(listener: Callable[[str], None]) -> None:
    """Call `listener(device_id)` after a device is revoked; the terminal feature closes its connections here."""
    if listener not in _revoke_listeners:
        _revoke_listeners.append(listener)


def set_open_sessions_provider(provider: Callable[[str], list[str]]) -> None:
    """How the device list learns which portal sessions a device has open (none until terminals register)."""
    global _open_sessions
    _open_sessions = provider


def create_pair_request(name: str, public_key: object) -> PairRequest:
    cleaned = name.strip() if isinstance(name, str) else ""
    if not cleaned or len(cleaned) > device_pairing.MAX_NAME_LENGTH:
        raise InvalidInput(f"the device name must be 1 to {device_pairing.MAX_NAME_LENGTH} characters")
    try:
        jwk = device_pairing.validate_public_key(public_key)
    except ValueError as err:
        raise InvalidInput(str(err)) from err
    request = deps.pair_requests.create(cleaned, jwk)
    # The short code is what a person compares across two screens, so it is never logged.
    log_event(log, logging.INFO, "device_pairing.request", "Pairing requested", pairing_id=request.id)
    return request


def pair_request(request_id: str) -> PairRequest:
    request = deps.pair_requests.get(request_id)
    if request is None:
        raise NotFound("no such pairing request")
    return request


def pending_requests() -> list[PairRequest]:
    return deps.pair_requests.pending()


def approve(request_id: str) -> Device:
    pending = pair_request(request_id)
    device_id = uuid.uuid4().hex
    if deps.pair_requests.resolve(request_id, device_pairing.STATUS_APPROVED, device_id) is None:
        raise NotFound("this pairing request was already decided")
    now = clock()
    device = Device(
        id=device_id, name=pending.name, public_key_jwk=pending.public_key_jwk, paired_at=now, last_seen=now
    )
    _store().save(device)
    log_event(
        log, logging.INFO, "device_pairing.approve", "Pairing approved", pairing_id=request_id, device_id=device_id
    )
    return device


def reject(request_id: str) -> None:
    pair_request(request_id)
    if deps.pair_requests.resolve(request_id, device_pairing.STATUS_REJECTED) is None:
        raise NotFound("this pairing request was already decided")
    log_event(log, logging.INFO, "device_pairing.reject", "Pairing rejected", pairing_id=request_id)


def list_devices() -> list[Device]:
    return sorted(_store().load(), key=lambda device: device.paired_at)


def device_names() -> dict[str, str]:
    """Paired device id -> name; a revoked device is absent."""
    return {device.id: device.name for device in _store().load()}


def sessions_open_by(device_id: str) -> list[str]:
    return _open_sessions(device_id)


def revoke(device_id: str, *, local: bool, caller_device_id: Optional[str]) -> None:
    """Unpair a device. The PC may revoke any; a device only itself."""
    if not local and caller_device_id != device_id:
        raise Forbidden("only the PC can revoke another device")
    if not _store().remove(device_id):
        raise NotFound("no such device")
    deps.device_credentials.revoke_device(device_id)
    for listener in list(_revoke_listeners):
        listener(device_id)
    log_event(log, logging.INFO, "device_pairing.revoke", "Device revoked", device_id=device_id)


def issue_challenge() -> tuple[str, float]:
    return deps.challenges.issue()


def prove(device_id: str, nonce: str, signature: str) -> tuple[str, float]:
    """A credential for a device that signed a live challenge. Every failure reads the same to the caller."""
    nonce_is_live = deps.challenges.consume(nonce)  # used up whether or not the signature verifies
    device = next((d for d in _store().load() if d.id == device_id), None)
    if device is None or not nonce_is_live or not device_pairing.verify_signature(
        device.public_key_jwk, nonce, signature
    ):
        # Every failure reads the same to the caller, and the log names no device or nonce either.
        log_event(log, logging.WARNING, "device_pairing.proof_refused", "Device proof refused", result="refused")
        raise Forbidden("the proof was refused")
    _store().save(Device(device.id, device.name, device.public_key_jwk, device.paired_at, clock()))
    return deps.device_credentials.issue(device.id)


def resolve_credential(credential: Optional[str]) -> Optional[str]:
    """The device id behind an `x-ledger-device` header value, or None. A live credential updates last seen."""
    device_id = deps.device_credentials.resolve(credential)
    if device_id is None:
        return None
    device = next((d for d in _store().load() if d.id == device_id), None)
    if device is None:
        return None
    _store().save(Device(device.id, device.name, device.public_key_jwk, device.paired_at, clock()))
    return device_id
