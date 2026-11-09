"""GbotAR0 Instruction Router — Layer A+B composition. Models do not invent the roster."""
from __future__ import annotations

__all__ = [
    "HOME",
    "load_registry",
    "verify_lane",
    "resolve_successor",
    "compile_envelope",
    "preflight",
    "inject_successor",
    "render_route_card",
]

from pathlib import Path

HOME = Path(__file__).resolve().parents[2]
