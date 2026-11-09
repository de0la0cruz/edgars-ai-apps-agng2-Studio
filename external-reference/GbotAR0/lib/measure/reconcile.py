"""Reconcile — command, not a ninth routine.

Desired = installation-plan + Owner ladder.
Observed = assets.scan_receipts.
Output = one next office+receipt, or silence when the digest is unchanged.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from assets import (  # noqa: E402
    digest_of,
    load_install_plan,
    measure_s13b_ladder,
    persist_ladder,
    scan_receipts,
)


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def persist_reconcile_digest(
    home: Path,
    sector: str,
    digest: str,
    prefix: str,
    blocker: str,
    next_act: str | None = None,
) -> dict:
    """P0b.1 — write LATEST.json; increment relook_unchanged_count on unchanged relook."""
    rec_dir = home / "state" / "reconcile"
    rec_dir.mkdir(parents=True, exist_ok=True)
    latest_p = rec_dir / f"{sector}.LATEST.json"
    metrics_p = rec_dir / "METRICS.json"
    prev = {}
    if latest_p.is_file():
        try:
            prev = json.loads(latest_p.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            prev = {}
    unchanged = bool(prev.get("digest") == digest and digest)
    payload = {
        "schema": "gbotar0.reconcile.latest/1.0",
        "sector": sector,
        "digest": digest,
        "prefix": prefix,
        "blocker": blocker,
        "next_act": next_act or "",
        "at": _now(),
        "unchanged": unchanged,
    }
    latest_p.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    metrics = {"schema": "gbotar0.reconcile.metrics/1.0", "relook_unchanged_count": 0}
    if metrics_p.is_file():
        try:
            metrics.update(json.loads(metrics_p.read_text(encoding="utf-8")))
        except (OSError, json.JSONDecodeError):
            pass
    if unchanged:
        metrics["relook_unchanged_count"] = int(metrics.get("relook_unchanged_count") or 0) + 1
    metrics["last_sector"] = sector
    metrics["last_at"] = payload["at"]
    metrics_p.write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf-8")
    return payload


def load_latest(home: Path, sector: str) -> dict:
    p = home / "state" / "reconcile" / f"{sector}.LATEST.json"
    if not p.is_file():
        return {}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def reconcile_sector(home: Path, worktree: Path, sector: str = "S13B") -> dict:
    """Command body. One next office+receipt, or silence if unchanged."""
    if sector != "S13B":
        return {"ok": False, "error": f"reconcile not implemented for {sector}", "silence": True}
    ladder = measure_s13b_ladder(home, worktree)
    persist_ladder(home, ladder)
    inbox_mtime = 0.0
    for root in (worktree / ".agng/inbox", home / "inbox-outbox"):
        if not root.is_dir():
            continue
        for p in root.rglob("*"):
            try:
                inbox_mtime = max(inbox_mtime, p.stat().st_mtime)
            except OSError:
                pass
    rec = persist_reconcile_digest(
        home, sector, ladder.get("digest") or "",
        ladder.get("prefix") or "", ladder.get("blocker") or "",
        next_act=ladder.get("next_act"),
    )
    return {
        "ok": True,
        "sector": sector,
        "silence": bool(rec.get("unchanged")),
        "prefix": ladder.get("prefix"),
        "blocker": ladder.get("blocker"),
        "next_act": ladder.get("next_act"),
        "digest": ladder.get("digest"),
        "reconcile": rec,
        "desired": "installation-plan + Owner ladder",
        "observed": "scan_receipts (capsule ignored)",
    }


def render_reconcile(result: dict) -> str:
    if result.get("silence"):
        return ""
    lines = [
        f"# reconcile {result.get('sector')}",
        f"prefix={result.get('prefix')}",
        f"blocker={result.get('blocker')}",
        f"next={result.get('next_act')}",
        f"digest={result.get('digest')}",
    ]
    return "\n".join(lines) + "\n"


def cmd_reconcile(argv: list[str]) -> int:
    home = Path.home() / "Desktop" / "GbotAR0"
    worktree = Path.home() / "Desktop" / "openai-codex-execution-prompt-ag-ng-2"
    sector = "S13B"
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--home",) and i + 1 < len(argv):
            home = Path(argv[i + 1]); i += 2; continue
        if a in ("--worktree",) and i + 1 < len(argv):
            worktree = Path(argv[i + 1]); i += 2; continue
        if not a.startswith("-"):
            sector = a
        i += 1
    result = reconcile_sector(home, worktree, sector)
    text = render_reconcile(result)
    if text:
        print(text, end="")
    return 0 if result.get("ok") else 2


if __name__ == "__main__":
    raise SystemExit(cmd_reconcile(sys.argv[1:]))
