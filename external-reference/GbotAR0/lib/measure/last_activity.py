"""Reconcile last outbound activity beyond router LAST_SEND.

Router inject writes LAST_SEND. Raw `dev send` / Agentastic pane appends and
`.context/relay/` packets often do not. Summon must see the newer surface.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HEADER_RE = re.compile(r"^##\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\s*$", re.M)
TITLE_RE = re.compile(r"^#\s+(.+)$", re.M)


def _parse_iso(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        t = str(s).strip()
        if t.endswith("Z"):
            return datetime.fromisoformat(t.replace("Z", "+00:00"))
        return datetime.fromisoformat(t)
    except ValueError:
        return None


def _from_mtime(path: Path) -> str:
    return datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )


def _pane_activity(bind: dict[str, Any]) -> dict[str, Any] | None:
    """Newest Agentastic triad-pane inbox append (raw dev send / notify)."""
    wt = Path(str(bind.get("worktree") or "")).expanduser()
    if not wt.is_dir():
        return None
    live_path = wt / ".agentastic/.state/route-live-LATEST.json"
    if not live_path.is_file():
        return None
    try:
        live = json.loads(live_path.read_text(encoding="utf-8"))
    except Exception:
        return None
    roles = live.get("roles") if isinstance(live, dict) else {}
    roles = roles if isinstance(roles, dict) else {}
    best: dict[str, Any] | None = None
    for role in ("A0", "C0", "G0"):
        r = roles.get(role) if isinstance(roles.get(role), dict) else {}
        tid = str(r.get("terminal_id") or r.get("pane") or "").strip()
        if not tid:
            continue
        inbox = wt / ".agentastic" / "inbox" / f"{tid}.md"
        if not inbox.is_file():
            continue
        try:
            text = inbox.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        # Prefer trailing header (newest append)
        headers = list(HEADER_RE.finditer(text))
        at = headers[-1].group(1) if headers else _from_mtime(inbox)
        title = None
        if headers:
            chunk = text[headers[-1].end() : headers[-1].end() + 400]
            m = TITLE_RE.search(chunk)
            if m:
                title = m.group(1).strip()[:160]
        cand = {
            "source": "agentastic_pane",
            "at": at,
            "role": role,
            "mini": r.get("mini") or f"M-{role}",
            "pane": tid,
            "path": str(inbox),
            "title": title,
            "delivery": "PANE_APPENDED",
            "ok": True,
            "note": "Observed on Agentastic pane inbox — may bypass router LAST_SEND",
        }
        if best is None or (_parse_iso(cand["at"]) or datetime.min.replace(tzinfo=timezone.utc)) > (
            _parse_iso(best["at"]) or datetime.min.replace(tzinfo=timezone.utc)
        ):
            best = cand
    return best


def _relay_activity(home: Path, bind: dict[str, Any]) -> dict[str, Any] | None:
    """Newest .context/relay packet (Mini or worktree)."""
    roots = [
        home / ".context" / "relay",
        Path(str(bind.get("worktree") or "")).expanduser() / ".context" / "relay",
    ]
    best: dict[str, Any] | None = None
    for root in roots:
        if not root.is_dir():
            continue
        for p in root.iterdir():
            if not p.is_file() or p.name.endswith(".sha256") or p.name.startswith("."):
                continue
            try:
                at = _from_mtime(p)
            except OSError:
                continue
            cand = {
                "source": "relay_packet",
                "at": at,
                "path": str(p),
                "title": p.name,
                "delivery": "RELAY_PACKET",
                "ok": True,
                "note": "Relay packet on disk — confirm pane append separately",
            }
            if best is None or (_parse_iso(cand["at"]) or datetime.min.replace(tzinfo=timezone.utc)) > (
                _parse_iso(best["at"]) or datetime.min.replace(tzinfo=timezone.utc)
            ):
                best = cand
    return best


def _inject_log_activity(bind: dict[str, Any]) -> dict[str, Any] | None:
    wt = Path(str(bind.get("worktree") or "")).expanduser()
    logdir = wt / ".agentastic" / ".state" / "route-log"
    if not logdir.is_dir():
        return None
    logs = sorted(logdir.glob("inject-roots-*.log"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not logs:
        return None
    p = logs[0]
    try:
        text = p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    ok = "dev_send ok" in text or "dev_send_fallback ok" in text
    return {
        "source": "inject_log",
        "at": _from_mtime(p),
        "path": str(p),
        "title": p.name,
        "delivery": "OK" if ok else "FAILED",
        "ok": ok,
        "note": "Latest Agentastic inject-roots log",
    }


def reconcile_last_activity(
    home: Path,
    bind: dict[str, Any],
    *,
    last_send: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Pick newest among LAST_SEND, pane append, relay packet, inject log."""
    candidates: list[dict[str, Any]] = []
    if last_send and last_send.get("present"):
        candidates.append(
            {
                "source": "router_last_send",
                "at": last_send.get("at"),
                "path": last_send.get("path"),
                "title": last_send.get("message_id") or last_send.get("target"),
                "delivery": last_send.get("delivery"),
                "ok": last_send.get("ok"),
                "to_lane": last_send.get("target"),
                "message_id": last_send.get("message_id"),
                "note": last_send.get("note") or "Router LAST_SEND",
            }
        )
    for fn in (_pane_activity, _relay_activity, _inject_log_activity):
        try:
            if fn is _relay_activity:
                hit = fn(home, bind)  # type: ignore[misc]
            else:
                hit = fn(bind)  # type: ignore[misc]
        except Exception:
            hit = None
        if hit:
            candidates.append(hit)

    def sort_key(c: dict[str, Any]) -> datetime:
        return _parse_iso(c.get("at")) or datetime.min.replace(tzinfo=timezone.utc)

    candidates.sort(key=sort_key, reverse=True)
    newest = candidates[0] if candidates else None
    router = next((c for c in candidates if c.get("source") == "router_last_send"), None)
    stale_router = bool(
        newest
        and router
        and newest.get("source") != "router_last_send"
        and sort_key(newest) > sort_key(router)
    )
    out = {
        "schema": "gbotar0.last_activity/1.0",
        "present": newest is not None,
        "newest": newest,
        "router_last_send": router,
        "stale_router_last_send": stale_router,
        "candidates_n": len(candidates),
        "law": "Pane/relay activity can outrun router LAST_SEND; pin the newest.",
    }
    # Persist for doctor / other planes
    dest = home / "state/router"
    dest.mkdir(parents=True, exist_ok=True)
    path = dest / "LAST_ACTIVITY.json"
    path.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    out["path"] = str(path)
    return out


__all__ = ["reconcile_last_activity"]
