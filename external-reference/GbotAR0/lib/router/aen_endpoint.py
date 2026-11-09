"""Current AEN attest endpoint_subject. Legal root only.

M-* is the Mini label. AEN refuses M-* as a root id.
Does not mint a key. Does not remint. Does not restart Path-1.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from . import HOME

ENDPOINTS_PATH = HOME / "machine" / "aen-endpoints.json"
_UUID = re.compile(
    r"^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$",
    re.I,
)
_SUBJECT = re.compile(
    r"^agentastic://([0-9A-Fa-f-]{36})/([0-9A-Fa-f-]{36})/([A-Za-z0-9-]+)$"
)

_FALLBACK = {
    "workspace_id": "0BF27119-EE7B-46C4-8FDB-4932DF49BFE6",
    "key": {
        "pubkey": "~/.aen-mesh/owner/owner-public.pem",
        "sha256": "d57094586d4b0283af0a37b67df671ea0dfc5b03315482f45c2e59ff7e4840b5",
    },
    "roots": {
        "A0": {
            "legal_root": "A0",
            "mini": "M-A0",
            "pane": "70970C8D-0CF6-4379-A6EC-33035550C6DA",
            "endpoint_subject": (
                "agentastic://0BF27119-EE7B-46C4-8FDB-4932DF49BFE6/"
                "70970C8D-0CF6-4379-A6EC-33035550C6DA/A0"
            ),
            "air": "A-A0",
        },
        "C0": {
            "legal_root": "C0",
            "mini": "M-C0",
            "pane": "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD",
            "endpoint_subject": (
                "agentastic://0BF27119-EE7B-46C4-8FDB-4932DF49BFE6/"
                "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD/C0"
            ),
            "air": "A-C0",
        },
        "G0": {
            "legal_root": "G0",
            "mini": "M-G0",
            "pane": "456D2584-5720-45BD-950D-460C9CDF98C4",
            "endpoint_subject": (
                "agentastic://0BF27119-EE7B-46C4-8FDB-4932DF49BFE6/"
                "456D2584-5720-45BD-950D-460C9CDF98C4/G0"
            ),
            "air": "A-G0",
        },
    },
}


def legal_root(lane: str | None) -> str | None:
    raw = (lane or "").strip().upper()
    if raw.startswith("M-"):
        raw = raw[2:]
    if raw.startswith("A-"):
        return None
    if raw in {"A0", "C0", "G0"}:
        return raw
    return None


def load_endpoints(path: Path | None = None) -> dict[str, Any]:
    dest = path or ENDPOINTS_PATH
    if dest.is_file():
        try:
            data = json.loads(dest.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            data = {}
        if isinstance(data.get("roots"), dict) and data["roots"]:
            return data
    return _FALLBACK


def pinned_row(lane: str | None, *, table: dict[str, Any] | None = None) -> dict[str, Any] | None:
    lid = legal_root(lane)
    if not lid:
        return None
    roots = (table or load_endpoints()).get("roots") or {}
    row = roots.get(lid)
    return dict(row) if isinstance(row, dict) else dict(_FALLBACK["roots"][lid])


def pinned_endpoint(lane: str | None) -> str | None:
    row = pinned_row(lane)
    if not row:
        return None
    return str(row.get("endpoint_subject") or "") or None


def parse_endpoint(raw: str | None) -> dict[str, str] | None:
    text = (raw or "").strip()
    m = _SUBJECT.match(text)
    if not m:
        return None
    ws, pane, tail = m.group(1).upper(), m.group(2).upper(), m.group(3).upper()
    if not (_UUID.match(ws) and _UUID.match(pane)):
        return None
    return {"workspace": ws, "pane": pane, "tail": tail}


def _uuid_or_none(value: str | None) -> str | None:
    """Uppercased UUID if it is one, else None. Live values must be well formed."""
    text = (value or "").strip().upper()
    return text if _UUID.match(text) else None


def _legalize_tail(tail: str | None, lane: str | None) -> str | None:
    lid = legal_root(lane) or legal_root(tail)
    if not lid:
        return None
    t = (tail or "").strip().upper()
    if t in {lid, f"M-{lid}"}:
        return lid
    if legal_root(t) == lid:
        return lid
    return lid if not t else None


def derive_endpoint_subject(
    lane: str | None,
    *,
    live: dict[str, Any] | None = None,
    endpoint: str | None = None,
    workspace: str | None = None,
    pane: str | None = None,
) -> str | None:
    """Concrete current subject. Legal root last. Existing pin only if live drifts."""
    lid = legal_root(lane)
    if not lid:
        return None
    row = pinned_row(lid)
    if not row:
        return None
    pinned = str(row.get("endpoint_subject") or "")
    pin_ws = str((load_endpoints().get("workspace_id") or _FALLBACK["workspace_id"])).upper()
    pin_pane = str(row.get("pane") or "").upper()

    # PREFER THE DERIVED SUBJECT. Caller-supplied live values (recovered from the
    # running agent env / discovered pane) outrank machine/aen-endpoints.json,
    # which is a pin that goes stale silently when the workspace changes. The AEN
    # server accepts only its own configured identity, so a derived subject either
    # matches and attests or is refused outright -- it cannot mis-bind a root.
    live_ws = _uuid_or_none(workspace)
    live_pane = _uuid_or_none(pane)
    expect_ws = live_ws or pin_ws
    expect_pane = live_pane or pin_pane
    derived = f"agentastic://{expect_ws}/{expect_pane}/{lid}"
    if live_ws and live_pane:
        return derived

    parsed = parse_endpoint(endpoint)
    if parsed:
        tail = _legalize_tail(parsed["tail"], lid)
        if tail == lid and parsed["pane"] == expect_pane and parsed["workspace"] == expect_ws:
            return f"agentastic://{expect_ws}/{expect_pane}/{lid}"
        return pinned

    live = live if isinstance(live, dict) else None
    if live is None:
        try:
            from .registry import load_route_live

            live = load_route_live()
        except Exception:
            live = None
    role = {}
    if live:
        roles = live.get("roles") if isinstance(live.get("roles"), dict) else {}
        role = roles.get(lid) if isinstance(roles.get(lid), dict) else {}
        live_ws = str(live.get("workspace_id") or "").upper()
        live_pane = str(role.get("terminal_id") or "").upper()
        live_ep = parse_endpoint(str(role.get("endpoint_subject") or ""))
        if live_pane == expect_pane and (not live_ws or live_ws == expect_ws):
            return f"agentastic://{expect_ws}/{expect_pane}/{lid}"
        if live_ep and live_ep["pane"] == expect_pane and live_ep["workspace"] == expect_ws:
            return f"agentastic://{expect_ws}/{expect_pane}/{lid}"

    if live_ws or live_pane:
        return derived
    return pinned


def attest_do(lane: str | None, *, endpoint: str | None = None) -> str:
    lid = legal_root(lane)
    if not lid:
        return "Two-call aen_attest. This pane only. Relay does not attest."
    row = pinned_row(lid) or {}
    ep = endpoint or derive_endpoint_subject(lid) or pinned_endpoint(lid)
    mini = row.get("mini") or f"M-{lid}"
    air = row.get("air") or f"A-{lid}"
    key = load_endpoints().get("key") or _FALLBACK["key"]
    pub = key.get("pubkey") or _FALLBACK["key"]["pubkey"]
    sha = key.get("sha256") or _FALLBACK["key"]["sha256"]
    return (
        f"Two-call aen_attest. This pane only. Attest as {lid}. "
        f"AEN legal root is {lid}. {mini} is the Mini label. AEN refuses {mini} as a root id. "
        f"AEN_ROOT_ID stays unset on the host. Existing endpoint_subject only: {ep}. "
        f"Existing Aug-22 key only. Do not mint a key. pubkey {pub} sha256 {sha}. "
        "1. Request the challenge. 2. Echo that exact challenge with this same endpoint_subject. "
        f"3. Then aen_status. Do not remint. Do not restart Path-1. "
        f"Do not treat Air {air} as this seat. Mini-only GREEN. Relay does not attest."
    )


__all__ = [
    "ENDPOINTS_PATH",
    "attest_do",
    "derive_endpoint_subject",
    "legal_root",
    "load_endpoints",
    "parse_endpoint",
    "pinned_endpoint",
    "pinned_row",
]
