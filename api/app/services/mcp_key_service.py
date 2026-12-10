"""MCP keys: create (shown once), list, revoke, and resolving a presented key to its id."""

from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
import threading
import time
from dataclasses import replace
from datetime import datetime, timezone
from typing import Callable, Optional

from app.core.log_context import log_event
from app.domain.mcp_keys import KeyInfo
from app.repositories import mcp_key_store
from app.repositories.mcp_key_store import McpKey, McpKeyStore
from app.services.errors import InvalidInput, NotFound

log = logging.getLogger(__name__)

KEY_PREFIX = "lk_"
MAX_NAME_LENGTH = 64
LAST_USED_WRITE_INTERVAL = 60.0

# POSIX seconds; tests replace it to fix `created_at` and `last_used`.
clock: Callable[[], float] = time.time

_stores: dict[str, McpKeyStore] = {}
_lock = threading.Lock()
# The loaded keys for one file path, so `resolve` does not re-read the file on every request.
_cache: Optional[tuple[str, list[McpKey]]] = None
_last_persisted: dict[str, float] = {}


def _store() -> McpKeyStore:
    """One store per file path, so its lock covers every writer of that file."""
    path = mcp_key_store.mcp_keys_path()
    return _stores.setdefault(str(path), McpKeyStore(path))


def _keys() -> list[McpKey]:
    """The keys, from the cache when it is for the current file. Call with `_lock` held."""
    global _cache
    path = str(mcp_key_store.mcp_keys_path())
    if _cache is None or _cache[0] != path:
        _cache = (path, _store().load())
    return _cache[1]


def _invalidate() -> None:
    global _cache
    _cache = None


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def _iso(seconds: Optional[float]) -> Optional[str]:
    return None if seconds is None else datetime.fromtimestamp(seconds, tz=timezone.utc).isoformat()


def _info(key: McpKey) -> KeyInfo:
    return KeyInfo(key.id, key.name, _iso(key.created_at) or "", _iso(key.last_used))


def create(name: str) -> tuple[KeyInfo, str]:
    """Make a key. Returns its list entry and the key value, which exists nowhere else afterwards."""
    cleaned = name.strip() if isinstance(name, str) else ""
    if not cleaned or len(cleaned) > MAX_NAME_LENGTH:
        raise InvalidInput(f"the key name must be 1 to {MAX_NAME_LENGTH} characters")
    with _lock:
        if any(existing.name.casefold() == cleaned.casefold() for existing in _keys()):
            raise InvalidInput("another key already has this name")
        value = KEY_PREFIX + secrets.token_urlsafe(32)
        key = McpKey(id=secrets.token_hex(8), name=cleaned, hash=_hash(value), created_at=clock(), last_used=None)
        _store().save(key)
        _invalidate()
    # The attribute is `id`, not `key_id`: the formatter masks any attribute whose name contains "key".
    log_event(log, logging.INFO, "mcp_key.create", "MCP key created", id=key.id)
    return _info(key), value


def list_keys() -> list[KeyInfo]:
    with _lock:
        keys = sorted(_keys(), key=lambda key: key.created_at)
    return [_info(key) for key in keys]


def revoke(key_id: str) -> None:
    with _lock:
        removed = _store().remove(key_id)
        _invalidate()
        _last_persisted.pop(key_id, None)
    if not removed:
        raise NotFound("no such key")
    log_event(log, logging.INFO, "mcp_key.revoke", "MCP key revoked", id=key_id)


def resolve(presented: Optional[str]) -> Optional[str]:
    """The id of the key whose hash matches `presented`, or None. A hit updates `last_used`."""
    if not presented:
        return None
    digest = _hash(presented)
    with _lock:
        keys = _keys()
        matched: Optional[McpKey] = None
        for key in keys:  # no early exit, so timing does not show which key matched
            if hmac.compare_digest(key.hash, digest):
                matched = key
        if matched is None:
            return None
        now = clock()
        updated = replace(matched, last_used=now)
        keys[keys.index(matched)] = updated
        if now - _last_persisted.get(matched.id, 0.0) >= LAST_USED_WRITE_INTERVAL:
            _store().save(updated)
            _last_persisted[matched.id] = now
        return matched.id
