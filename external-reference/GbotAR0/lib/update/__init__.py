"""Referential update plane. Ship shards Mini → box. Do not paste the corpus."""

from .apply import apply_pack
from .card import card, write_card
from .delta import apply, build
from .index import diff, load_shipped, snapshot
from .ship import pack_files, ship

__all__ = [
    "apply",
    "apply_pack",
    "build",
    "card",
    "diff",
    "load_shipped",
    "pack_files",
    "ship",
    "snapshot",
    "write_card",
]
