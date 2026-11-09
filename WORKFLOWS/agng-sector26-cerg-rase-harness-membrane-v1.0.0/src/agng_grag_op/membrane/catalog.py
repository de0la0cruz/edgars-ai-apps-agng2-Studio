"""Pure views over an exact, caller-supplied source catalog."""

from __future__ import annotations

from typing import Dict, Optional

from .contracts import CatalogEntry, FrozenCatalog, MembraneHold


class CatalogAdapter:
    """Index a frozen catalog without scanning or writing the filesystem."""

    def __init__(self, catalog: FrozenCatalog) -> None:
        if not isinstance(catalog, FrozenCatalog):
            raise TypeError("FrozenCatalog is required")
        self._catalog = catalog
        self._by_id: Dict[str, CatalogEntry] = {
            entry.witness_id: entry for entry in catalog.entries
        }

    @property
    def snapshot_sha256(self) -> str:
        return self._catalog.snapshot_sha256

    def get(self, witness_id: str) -> CatalogEntry:
        try:
            return self._by_id[witness_id]
        except KeyError as error:
            raise MembraneHold("INSUFFICIENT_EVIDENCE", "witness is absent from frozen catalog") from error

    def list_page(self, *, cursor: Optional[int] = None, limit: int = 100) -> dict:
        if cursor is None:
            cursor = 0
        if isinstance(cursor, bool) or not isinstance(cursor, int) or cursor < 0:
            raise MembraneHold("BOUNDARY_RISK", "catalog cursor must be non-negative")
        if isinstance(limit, bool) or not isinstance(limit, int) or limit <= 0 or limit > 1000:
            raise MembraneHold("BOUNDARY_RISK", "catalog page limit must be within 1..1000")
        selected = self._catalog.entries[cursor : cursor + limit]
        next_cursor = cursor + len(selected)
        return {
            "terminal": "EXACT_RESULT",
            "snapshot_sha256": self._catalog.snapshot_sha256,
            "entries": selected,
            "next_cursor": next_cursor if next_cursor < len(self._catalog.entries) else None,
        }

