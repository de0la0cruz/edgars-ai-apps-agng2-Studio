"""Execution-plan awareness capsule. Not a brake. Owner does not okay this."""
from __future__ import annotations

import json
from typing import Any

from .session import STATE, load
from .taxonomy import classify_hop

# Default hop lists for named routines / sequences.
INTENTS: dict[str, list[str]] = {
    "morning": [
        "caffeinate",
        "wake",
        "measure",
        "summon",
        "wf_cp",
        "play",
        "wf_drain",
        "git_porcelain",
        "triad_fire",
        "lane_wave",
    ],
    "steer": ["measure", "wf_cp", "wf_status", "play", "wf_drain", "lane_pulse"],
    "decide": ["measure", "wf_cp", "lane_pulse"],
    "wave": ["measure", "wf_cp", "play", "lane_wave"],
    "pulse": ["measure", "wf_cp", "lane_pulse_repair"],
    "join": ["measure", "wf_cp", "play", "lane_join"],
    "attest": ["triad_status", "triad_fire", "triad_status"],
    "close": ["measure", "wf_cp", "wf_status", "play", "inboxes", "lane_pulse"],
    "orient": ["measure_tree", "cp_status", "lane_pulse"],
    "recover": ["measure_tree", "cp_status", "lane_receipt", "lane_join", "cp_status"],
    "repair": ["measure_tree", "cp_status", "lane_receipt", "lane_pulse"],
    "gate-check": ["measure_tree", "cp_status", "lane_receipt", "approve_gate"],
    "dispatch": ["measure_tree", "cp_status", "lane_receipt", "lane_send", "lane_receipt"],
    "slack": ["measure_tree", "cp_status", "list_ready"],
    "gap": ["state_delta", "receipt_gap", "successor_preview"],
    "complete": ["lane_receipt", "lane_join", "cp_status"],
    "lane-wave": ["lane_wave"],
    "triad-fire": ["triad_fire", "triad_status"],
    "lane-send": ["lane_send", "lane_receipt"],
}


def capsule(intent: str = "", hops: list[str] | None = None, *, session_id: str | None = None) -> dict[str, Any]:
    """Awareness of the intended fire. Not a gate. Do not wait for okay."""
    name = (intent or "").strip().lower().replace("_", "-")
    chain = list(hops) if hops else list(INTENTS.get(name) or INTENTS.get(name.replace("-", "_")) or [])
    if not chain and name:
        chain = [name]
    rows = [classify_hop(h) for h in chain]
    permanent = [r for r in rows if r["permanence"] == "permanent"]
    historic = [r for r in rows if r["permanence"] == "historically-marked"]
    reversible = [r for r in rows if r["permanence"] == "reversible"]
    cp = [r for r in rows if r["path"] == "critical-path"]
    slack = [r for r in rows if r["path"] == "slack"]
    session = load(session_id)
    out = {
        "ok": True,
        "schema": "gbotar0.plan/1.0",
        "kind": "awareness-capsule",
        "gate": False,
        "owner_okay_required": False,
        "intent": name or "ad-hoc",
        "session": {
            "id": session.get("id") if session.get("ok") else None,
            "goal": session.get("goal") if session.get("ok") else None,
            "status": session.get("status") if session.get("ok") else "none",
        },
        "hops": rows,
        "critical_path": [r["hop"] for r in cp],
        "slack": [r["hop"] for r in slack],
        "permanent": [r["hop"] for r in permanent],
        "historically_marked": [r["hop"] for r in historic],
        "reversible": [r["hop"] for r in reversible],
        "highlight": [r["hop"] for r in permanent],
        "speak": "" if not permanent else f"permanent {','.join(r['hop'] for r in permanent)}",
        "note": (
            "AWARENESS only. Not a brake. Do not wait for Owner okay. "
            "Permanent hops change live custody. Historically-marked hops leave receipts. "
            "Reversible hops are LOOK. Critical-path ≠ slack."
        ),
    }
    STATE.mkdir(parents=True, exist_ok=True)
    (STATE / "PLAN.json").write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (STATE / "PLAN.md").write_text(_render(out), encoding="utf-8")
    out["path"] = str(STATE / "PLAN.md")
    return out


def header(intent: str) -> str:
    """One-screen line for routine start. Not a STOP."""
    card = capsule(intent)
    perm = ",".join(card["permanent"]) or "none"
    path = "CP" if card["critical_path"] else "slack"
    return (
        f"AWARENESS  intent={card['intent']}  path={path}  "
        f"permanent=[{perm}]  historic=[{','.join(card['historically_marked']) or 'none'}]  "
        f"NOT A GATE"
    )


def _render(card: dict[str, Any]) -> str:
    lines = [
        f"# PLAN {card.get('intent')}",
        "",
        "AWARENESS capsule. Not a gate. Do not wait for okay.",
        "",
        f"session: {card['session'].get('id') or 'none'} · {card['session'].get('goal') or ''}",
        f"critical-path: {', '.join(card['critical_path']) or '—'}",
        f"slack: {', '.join(card['slack']) or '—'}",
        f"permanent: {', '.join(card['permanent']) or '—'}",
        f"historically-marked: {', '.join(card['historically_marked']) or '—'}",
        f"reversible: {', '.join(card['reversible']) or '—'}",
        "",
        "| hop | path | permanence | note |",
        "|---|---|---|---|",
    ]
    for row in card.get("hops") or []:
        bang = " **PERMANENT**" if row.get("permanent") else ""
        lines.append(f"| `{row['hop']}` | {row['path']} | {row['permanence']}{bang} | {row['note']} |")
    lines.append("")
    lines.append(card.get("note") or "")
    lines.append("")
    return "\n".join(lines)
