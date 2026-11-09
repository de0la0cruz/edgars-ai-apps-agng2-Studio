"""Lean state paths."""
from __future__ import annotations
from pathlib import Path

HOME = Path(__file__).resolve().parents[2]
STATE = HOME / "state" / "lean"
CHASE_DIR = STATE / "chases"
PING_DIR = STATE / "pings"
WATCH_DIR = STATE / "watches"
PROVIDER_STATE = STATE / "PROVIDER_ROTATION.json"
LAST_PING = STATE / "LAST_PING.json"
NOW = STATE / "NOW.json"
SESSIONS = HOME / "sessions" / "DESKTOP_CU_SESSION_REGISTRY.md"
