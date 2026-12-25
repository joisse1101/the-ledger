"""The copy of the history store that an upgrade saves beside it before it changes anything."""

from __future__ import annotations

import filecmp
import itertools
import os
import sqlite3
import uuid
from pathlib import Path
from typing import Iterator


def _copy_names(store: Path, suffix: str) -> Iterator[Path]:
    """`<name><suffix>`, then `-2`, `-3` and so on."""
    first = store.with_name(store.name + suffix)
    yield first
    for number in itertools.count(2):
        yield first.with_name(f"{first.name}-{number}")


def save_copy(conn: sqlite3.Connection, suffix: str) -> None:
    """Copy the store beside itself, under the next free name, so a copy is never overwritten. When the newest
    copy already holds the same bytes, no other is kept: an upgrade that keeps failing runs at every open and
    would fill the disk. The copy is written under another name first, so a copy cut short is never mistaken
    for a whole one. The caller holds the write lock."""
    store = Path(next(row[2] for row in conn.execute("PRAGMA database_list") if row[1] == "main"))
    newest = None
    for copy in _copy_names(store, suffix):
        if not copy.exists():
            break
        newest = copy
    partial = store.with_name(f"{store.name}{suffix}.{uuid.uuid4().hex}.partial")
    try:
        # A second connection, because one that is in a write transaction cannot be the source of a backup.
        source = sqlite3.connect(store)
        try:
            source.execute("PRAGMA query_only = ON")
            target = sqlite3.connect(partial)
            try:
                source.backup(target)
            finally:
                target.close()
        finally:
            source.close()
        if newest is None or not filecmp.cmp(newest, partial, shallow=False):
            os.replace(partial, copy)
    finally:
        partial.unlink(missing_ok=True)
