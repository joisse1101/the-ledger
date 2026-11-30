"""Device pairing rules with no web or disk code: key checks, the short code, and the short-lived
in-memory stores for pairing requests, challenges and device credentials.

Every store takes a clock so tests move time without sleeping. Nothing here is written to disk: a
restart drops requests, challenges and credentials, which is the safe direction.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import secrets
import threading
import time
from dataclasses import dataclass
from typing import Callable, Optional

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature

PAIR_REQUEST_TTL_SECONDS = 600.0
CHALLENGE_TTL_SECONDS = 60.0
CREDENTIAL_TTL_SECONDS = 3600.0
SHORT_CODE_LENGTH = 6
COORDINATE_BYTES = 32
SIGNATURE_BYTES = 2 * COORDINATE_BYTES
MAX_NAME_LENGTH = 60

STATUS_PENDING = "pending"
STATUS_APPROVED = "approved"
STATUS_REJECTED = "rejected"

Clock = Callable[[], float]


def _b64url_decode(value: str) -> bytes:
    if not isinstance(value, str):
        raise ValueError("expected a base64url string")
    try:
        return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    except (binascii.Error, ValueError) as err:
        raise ValueError("not valid base64url") from err


def validate_public_key(jwk: object) -> dict:
    """The canonical `{kty, crv, x, y}` of a P-256 public JWK, or ValueError.

    Rejects other key types and curves, a private `d` member, and a point that is not on the curve."""
    if not isinstance(jwk, dict):
        raise ValueError("the public key must be a JSON object")
    if "d" in jwk:
        raise ValueError("send the public key only, never a private one")
    if jwk.get("kty") != "EC" or jwk.get("crv") != "P-256":
        raise ValueError("the public key must be an EC P-256 key")
    x, y = _b64url_decode(jwk.get("x")), _b64url_decode(jwk.get("y"))
    if len(x) != COORDINATE_BYTES or len(y) != COORDINATE_BYTES:
        raise ValueError("the public key coordinates must be 32 bytes")
    try:
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), b"\x04" + x + y)
    except ValueError as err:
        raise ValueError("the public key is not a point on P-256") from err
    return {"kty": "EC", "crv": "P-256", "x": jwk["x"], "y": jwk["y"]}


def _uncompressed_point(jwk: dict) -> bytes:
    return b"\x04" + _b64url_decode(jwk["x"]) + _b64url_decode(jwk["y"])


def short_code(jwk: dict) -> str:
    """First 6 characters of the unpadded uppercase base32 of SHA-256 over `0x04 || x || y`.

    That is the same byte string WebCrypto's `exportKey("raw")` gives, so the browser derives the same code."""
    digest = hashlib.sha256(_uncompressed_point(jwk)).digest()
    return base64.b32encode(digest).decode("ascii").rstrip("=")[:SHORT_CODE_LENGTH]


def verify_signature(jwk: dict, message: str, signature: str) -> bool:
    """True when `signature` (base64url of WebCrypto's raw `r || s`) signs the UTF-8 `message`."""
    try:
        raw = _b64url_decode(signature)
    except ValueError:
        return False
    if len(raw) != SIGNATURE_BYTES:
        return False
    der = encode_dss_signature(
        int.from_bytes(raw[:COORDINATE_BYTES], "big"), int.from_bytes(raw[COORDINATE_BYTES:], "big")
    )
    key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), _uncompressed_point(jwk))
    try:
        key.verify(der, message.encode("utf-8"), ec.ECDSA(hashes.SHA256()))
    except InvalidSignature:
        return False
    return True


@dataclass
class PairRequest:
    id: str
    name: str
    public_key_jwk: dict
    short_code: str
    created_at: float
    status: str = STATUS_PENDING
    device_id: Optional[str] = None


class PairRequests:
    """Pairing requests waiting for the PC. Each lives `ttl` seconds from creation, whatever its status."""

    def __init__(self, ttl: float = PAIR_REQUEST_TTL_SECONDS, clock: Clock = time.time) -> None:
        self._ttl = ttl
        self._clock = clock
        self._lock = threading.Lock()
        self._requests: dict[str, PairRequest] = {}

    def create(self, name: str, public_key_jwk: dict) -> PairRequest:
        request = PairRequest(
            id=secrets.token_urlsafe(16),
            name=name,
            public_key_jwk=public_key_jwk,
            short_code=short_code(public_key_jwk),
            created_at=self._clock(),
        )
        with self._lock:
            self._drop_expired()
            self._requests[request.id] = request
        return request

    def get(self, request_id: str) -> Optional[PairRequest]:
        with self._lock:
            self._drop_expired()
            return self._requests.get(request_id)

    def pending(self) -> list[PairRequest]:
        with self._lock:
            self._drop_expired()
            return [r for r in self._requests.values() if r.status == STATUS_PENDING]

    def resolve(self, request_id: str, status: str, device_id: Optional[str] = None) -> Optional[PairRequest]:
        """Mark a still-pending request approved or rejected; None when unknown, expired or already decided."""
        with self._lock:
            self._drop_expired()
            request = self._requests.get(request_id)
            if request is None or request.status != STATUS_PENDING:
                return None
            request.status = status
            request.device_id = device_id
            return request

    def _drop_expired(self) -> None:
        now = self._clock()
        self._requests = {i: r for i, r in self._requests.items() if r.created_at + self._ttl > now}


class Challenges:
    """Single-use nonces a device signs to prove it holds its key."""

    def __init__(self, ttl: float = CHALLENGE_TTL_SECONDS, clock: Clock = time.time) -> None:
        self._ttl = ttl
        self._clock = clock
        self._lock = threading.Lock()
        self._nonces: dict[str, float] = {}  # nonce -> expires at

    def issue(self) -> tuple[str, float]:
        nonce = secrets.token_urlsafe(24)
        with self._lock:
            now = self._clock()
            self._nonces = {n: at for n, at in self._nonces.items() if at > now}
            expires_at = now + self._ttl
            self._nonces[nonce] = expires_at
        return nonce, expires_at

    def consume(self, nonce: str) -> bool:
        """True once for a live nonce; the nonce is gone afterwards, whatever happens next."""
        with self._lock:
            expires_at = self._nonces.pop(nonce, None)
        return expires_at is not None and expires_at > self._clock()


class DeviceCredentials:
    """Random credentials a device earns by proof. They last `ttl` seconds and are never stored."""

    def __init__(self, ttl: float = CREDENTIAL_TTL_SECONDS, clock: Clock = time.time) -> None:
        self._ttl = ttl
        self._clock = clock
        self._lock = threading.Lock()
        self._credentials: dict[str, tuple[str, float]] = {}  # credential -> (device id, expires at)

    def issue(self, device_id: str) -> tuple[str, float]:
        credential = secrets.token_urlsafe(32)
        with self._lock:
            now = self._clock()
            self._credentials = {c: e for c, e in self._credentials.items() if e[1] > now}
            expires_at = now + self._ttl
            self._credentials[credential] = (device_id, expires_at)
        return credential, expires_at

    def resolve(self, credential: Optional[str]) -> Optional[str]:
        """The device id a live credential belongs to, else None."""
        if not credential:
            return None
        with self._lock:
            entry = self._credentials.get(credential)
        if entry is None or entry[1] <= self._clock():
            return None
        return entry[0]

    def revoke_device(self, device_id: str) -> None:
        with self._lock:
            self._credentials = {c: e for c, e in self._credentials.items() if e[0] != device_id}

    def clear(self) -> None:
        with self._lock:
            self._credentials = {}
