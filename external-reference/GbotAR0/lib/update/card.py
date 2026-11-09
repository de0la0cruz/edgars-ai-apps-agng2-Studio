"""LOOK card the Bot reads. ~200 tokens. Never the corpus."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .index import HOME, STATE, diff, load_index, load_shipped, snapshot

PINNED = (
    "skills/wf_calibrate.md",
    "skills/operating.md",
    "skills/grill_me.md",
    "skills/update.md",
    "cards/RELAY.md",
    "cards/ROUTINES.md",
    "cards/UPDATE.md",
    "docs/operations/EIGHT.ROUTINES.md",
    "docs/operations/WRITE_FORWARD.BOT.PACKET.md",
)

DESKTOP_SHARD = Path.home() / "Desktop" / "GbotAR0-shard.tgz"
BOX_COPY = "/workspace/mirrors/gbotar0-shard.tgz"
BOX_DEST = "/home/box/GbotAR0"


def card(*, refresh: bool = False) -> dict[str, Any]:
    prior = load_index()
    old = prior.get("by_path") or {}
    delta = diff(old)
    if refresh:
        snapshot()
    version = json.loads((HOME / "app.json").read_text(encoding="utf-8")).get("version")
    n = delta["live_n"]
    changed = list(delta.get("changed") or []) + list(delta.get("added") or [])
    material = bool(changed or delta.get("removed"))
    shipped = load_shipped()
    shipped_by = shipped.get("by_path") or {}
    live_vs_ship = diff(shipped_by) if shipped_by else None
    if not shipped_by:
        needs_ship = True
    else:
        needs_ship = bool(
            (live_vs_ship or {}).get("changed")
            or (live_vs_ship or {}).get("added")
            or (live_vs_ship or {}).get("removed")
        )
    shard_present = DESKTOP_SHARD.is_file()
    return {
        "ok": True,
        "schema": "gbotar0.update.card/1.1",
        "look": True,
        "version": version,
        "prior_version": prior.get("version"),
        "shipped_version": shipped.get("version"),
        "material": material,
        "needs_ship": needs_ship,
        "changed": changed if material else list((live_vs_ship or {}).get("changed") or []) + list((live_vs_ship or {}).get("added") or []),
        "removed": list(delta.get("removed") or []),
        "same_n": delta.get("same_n"),
        "refer_n": n,
        "desktop_shard": str(DESKTOP_SHARD) if shard_present else None,
        "box_copy": BOX_COPY,
        "box_apply": f"gbotar0 update apply {BOX_COPY} --dest {BOX_DEST}",
        "box_first_hop": f"mkdir -p /tmp/gbotar0-shard && tar xzf {BOX_COPY} -C /tmp/gbotar0-shard && python3 /tmp/gbotar0-shard/APPLY.py --dest {BOX_DEST} --pack {BOX_COPY}",
        "pinned": list(PINNED),
        "do": (
            "name update ship. CopyToBox GbotAR0-shard.tgz. box apply. verify version. do not paste."
            if needs_ship
            else "shards staged. CopyToBox if box version lags Mini. box: update apply. do not paste."
        ),
        "mac": "gbotar0 update ship",
        "box": f"gbotar0 update apply {BOX_COPY} --dest {BOX_DEST}   # old box: APPLY.py --dest {BOX_DEST}",
        "bot": (
            "call update_card. compare to box `gbotar0 version`. "
            "needs_ship=true → name update ship. "
            "box version != Mini version → name CopyToBox + update apply. "
            "versions match → silence. never paste file bodies."
        ),
        "never": [
            "paste lib/ or OWNER.MANUAL into chat",
            "shard file bodies in TTY",
            "compose a second writer on box",
            "silence because Mini already wrote — box still needs the shard",
            "treat full GbotAR0-mirror.tgz as the routine path",
        ],
        "note": "Mini is SoT. Sharded tarball is the Mini→box hop. Full tarball is cold-box fallback.",
    }


def write_card(rec: dict[str, Any]) -> Path:
    STATE.mkdir(parents=True, exist_ok=True)
    path = STATE / "CARD.json"
    path.write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    lines = [
        f"# UPDATE {rec.get('version')}",
        f"shipped: {rec.get('shipped_version')}",
        f"needs_ship: {rec.get('needs_ship')}",
        f"material: {rec.get('material')}",
        "",
        "CHANGED",
        *[f"- {p}" for p in (rec.get("changed") or [])[:40] or ["(none)"]],
        "",
        rec.get("do") or "",
        "",
        f"mac: {rec.get('mac')}",
        f"box: {rec.get('box')}",
        "",
    ]
    (STATE / "CARD.md").write_text("\n".join(lines), encoding="utf-8")
    return path
