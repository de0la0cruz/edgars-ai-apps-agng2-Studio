"""H1 capability primitives for a future CERG product successor."""

from .catalog import CatalogAdapter
from .contracts import (
    CatalogEntry,
    FrozenCatalog,
    MembraneHold,
    StagingResult,
    WindowResult,
)
from .staging import CreateOnceStager
from .window_reader import BoundedWindowReader

__all__ = [
    "BoundedWindowReader",
    "CatalogAdapter",
    "CatalogEntry",
    "CreateOnceStager",
    "FrozenCatalog",
    "MembraneHold",
    "StagingResult",
    "WindowResult",
]

