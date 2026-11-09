"""Mixed register: instruction + referent. Instruction is not act."""
from __future__ import annotations

import json
from pathlib import Path


def _home(home: Path | None = None) -> Path:
    try:
        from mirror import HOME as LEV_HOME  # type: ignore

        return Path(home) if home else Path(LEV_HOME)
    except Exception:
        return Path(home) if home else Path(__file__).resolve().parents[2]


def inbox_ready_do(home: Path | None = None) -> list[str]:
    """Read-only glance. Not drain/ack. Empty if no unacked .ready."""
    root = _home(home)
    p = root / "state/inbox/LATEST.json"
    if not p.exists():
        return []
    try:
        ib = json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return []
    inject = ib.get("inject_ready_lanes") or []
    owner_n = ib.get("owner_inject_ready_total") or 0
    if not owner_n or not inject:
        return []
    lanes = ",".join(inject)
    return [
        f"Owner inject unacked on `{lanes}` (owner_inject={owner_n}; "
        f"*OWNER_INJECT*.ready only — a chase `.ready` is not an Owner packet) — "
        f"`gbotar0 inboxes` (read-only; do not drain/ack)."
    ]


def last_send_do(home: Path | None = None) -> list[str]:
    """Pin LAST_SEND / newer LAST_ACTIVITY into DO NOW when delivery is visible."""
    root = _home(home)
    out: list[str] = []
    # Prefer reconciled activity when router LAST_SEND is stale
    act_path = root / "state/router/LAST_ACTIVITY.json"
    if act_path.exists():
        try:
            act = json.loads(act_path.read_text(encoding="utf-8"))
        except Exception:
            act = None
        if isinstance(act, dict) and act.get("stale_router_last_send"):
            newest = act.get("newest") or {}
            out.append(
                f"LAST_ACTIVITY **{newest.get('delivery')}** via `{newest.get('source')}` "
                f"at `{newest.get('at')}` — {newest.get('title') or '—'} "
                f"(router LAST_SEND stale; later dev send/pane did not refresh it)."
            )
            # Still mention overnight router inject as secondary
            p = root / "state/router/LAST_SEND.json"
            if p.exists():
                try:
                    ls = json.loads(p.read_text(encoding="utf-8"))
                    out.append(
                        f"Router LAST_SEND (older) `{ls.get('delivery')}` "
                        f"`{ls.get('message_id') or '—'}` → `{ls.get('to_lane') or ls.get('target')}` "
                        f"at `{ls.get('at')}`."
                    )
                except Exception:
                    pass
            return out
    p = root / "state/router/LAST_SEND.json"
    if not p.exists():
        return out
    try:
        ls = json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return out
    delivery = str(ls.get("delivery") or "UNKNOWN")
    msg = ls.get("message_id") or "—"
    lane = ls.get("to_lane") or ls.get("target") or "—"
    at = ls.get("at") or "—"
    if delivery == "OK":
        return [
            f"LAST_SEND OK `{msg}` → `{lane}` at `{at}` — SPOOL_ONLY inbox write; "
            f"sent-to-inbox ≠ on-TTY — run tty-inject (`state/router/LAST_SEND.json`)."
        ]
    if delivery in ("DISK_QUEUED", "FAILED", "BLOCKED", "PACKAGED", "UNKNOWN"):
        return [
            f"LAST_SEND **{delivery}** `{msg}` → `{lane}` at `{at}` — "
            f"visible delivery pin (not inbox pile); see `gbotar0 summon`."
        ]
    return out


def fresh_incoming_do(home: Path | None = None) -> list[str]:
    """Owner addressed sentence — never a bare count, never incoming_total."""
    root = _home(home)
    p = root / "state/inbox/LATEST.json"
    if not p.exists():
        return []
    try:
        ib = json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return []
    out: list[str] = []
    for row in ib.get("lanes") or []:
        if not isinstance(row, dict):
            continue
        if (row.get("addressed_fresh_24h_count") or 0) <= 0:
            continue
        sentence = row.get("addressed_sentence")
        if sentence:
            out.append(f"{sentence} — `gbotar0 incoming {str(row.get('id') or '').upper()}` (LOOK; addressed ≠ in flight).")
        else:
            lid = row.get("id") or "?"
            issued = ",".join(row.get("addressed_issued_by") or []) or "—"
            cards = ",".join(row.get("addressed_cards") or []) or "—"
            build = "none BUILD" if "BUILD" not in [str(c).upper() for c in (row.get("addressed_cards") or [])] else "includes BUILD"
            out.append(
                f"{lid}: {row.get('addressed_fresh_24h_count')} fresh addressed · issuedBy {issued} · "
                f"cards {cards} · {build} — `gbotar0 incoming {str(lid).upper()}` (LOOK)."
            )
    return out


def donow_pin(home: Path | None = None) -> list[str]:
    """Visible DO NOW = inject_ready ∪ addressed ∪ spool-ack (ordered)."""
    return inbox_ready_do(home) + fresh_incoming_do(home) + last_send_do(home)


def play_from_jump(j: dict | None) -> dict:
    """Derive a DO/DON'T/REFER card from a jump. Does not invent a next act."""
    pin = donow_pin()
    if not j:
        return {
            "schema": "gbotar0.play/1.0",
            "id": None,
            "owner": None,
            "do": pin + ["Run `gbotar0 measure` — no jump card yet."],
            "dont": ["Do not stamp LIVE / remint / start Path-1 / lift HOLDs."],
            "refer": [],
            "next_act": None,
            "jumpIsNotAct": True,
            "do_now_pin": pin,
        }
    sid = j.get("id")
    owner = j.get("next_act_owner") or "UNDETERMINED"
    next_act = j.get("next_act") or "UNDETERMINED — no next_act on measure"
    holds = list(j.get("holds") or [])
    # Prefer executable route cards when a predicate/successor id is known
    route_dos: list[str] = []
    pred = j.get("predicate_id") or j.get("gate_id") or j.get("successor_id")
    if not pred and isinstance(sid, str) and sid.upper().startswith(("S13_", "S12_", "WO-", "GATE_")):
        pred = sid
    if pred:
        route_dos = [
            f"Resolve successor as executable route (not prose): `gbotar0 route resolve {pred}`",
            f"Verify plane (no inject): `capp0 route resolve {pred}`",
            f"Dry-run inject package only when ready: `gbotar0 route inject {pred}` (INJECTED ≠ DONE)",
        ]
    do = pin + route_dos + [
        f"Open the spine: `gbotar0 go {sid}` then `gbotar0 open {sid}`.",
        f"Named next act (owner **{owner}**, not the tower): {next_act}",
    ]
    if owner and "Capp0" in str(owner):
        do.append("Verify on Capp0 (read-only): `capp0 next` · hash with `capp0 receipt <rel>`.")
        do.append("If a courier hop is required: `gbotar0 capp0-ask` — Owner pastes; do not invent a hop.")
    dont = [
        "Do not stamp LIVE, remint S12A, start Path-1, or lift HOLDs.",
        "Jump is not act. Opening a path is not Gate 4.",
        "Signer PRESENT is not provision OK. Mirror is not canon.",
        "Do not invent Mini lane / pane / session — use Instruction Router.",
        "Do not treat historical incoming_total as DO NOW — use inject_ready ∪ addressed ∪ spool-ack.",
    ]
    for h in holds:
        dont.append(f"HOLD binds: `{h}`")
    refer = [
        {
            "name": "INSTRUCTION_ROUTER",
            "value": "SOP",
            "path": "docs/sops/INSTRUCTION_ROUTER.SOP.md",
            "sha256": None,
        },
        {
            "name": "AGNG_INSTRUCTION_ROUTER",
            "value": "worktree",
            "path": "/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2/docs/operations/INSTRUCTION_ROUTER.SOP.md",
            "sha256": None,
        },
    ]
    for loc in j.get("locations") or []:
        refer.append(
            {
                "name": loc.get("name"),
                "value": "PRESENT" if loc.get("present") else "ABSENT",
                "path": loc.get("path"),
                "sha256": None,
            }
        )
    for p in j.get("predicates") or []:
        refer.append(
            {
                "name": p.get("name"),
                "value": p.get("value"),
                "path": p.get("path"),
                "sha256": (p.get("sha256") or "") or None,
            }
        )
    return {
        "schema": "gbotar0.play/1.0",
        "id": sid,
        "owner": owner,
        "do": do,
        "dont": dont,
        "refer": refer,
        "next_act": next_act,
        "state": j.get("state"),
        "primary_path": j.get("primary_path"),
        "measure_digest": j.get("measure_digest"),
        "jumpIsNotAct": True,
        "route_predicate": pred,
        "do_now_pin": pin,
    }


def render_play(play: dict, heading: str = "DO NOW") -> str:
    lines = [
        f"## {heading}",
        "",
        f"Spine: `{play.get('id') or '—'}` · owner `{play.get('owner') or '—'}` · jump ≠ act",
        "",
    ]
    pin = play.get("do_now_pin") or []
    if pin:
        lines.append("### Pin (inject_ready ∪ addressed ∪ spool-ack)")
        lines.append("")
        for i, step in enumerate(pin, 1):
            lines.append(f"{i}. {step}")
        lines.append("")
        lines.append("### Next")
        lines.append("")
        # Continue numbering after pin
        start = len(pin) + 1
        rest = [s for s in (play.get("do") or []) if s not in pin]
        for i, step in enumerate(rest, start):
            lines.append(f"{i}. {step}")
    else:
        for i, step in enumerate(play.get("do") or [], 1):
            lines.append(f"{i}. {step}")
    lines += ["", "## DO NOT", ""]
    for item in play.get("dont") or []:
        lines.append(f"- {item}")
    refs = play.get("refer") or []
    if refs:
        lines += ["", "## REFER (bytes that warrant the move)", ""]
        seen = set()
        for r in refs:
            key = (r.get("name"), r.get("path"))
            if key in seen:
                continue
            seen.add(key)
            sha = (r.get("sha256") or "")[:16]
            sha_s = f" sha=`{sha}`" if sha else ""
            path = r.get("path") or "—"
            lines.append(f"- `{r.get('name')}` **{r.get('value')}** `{path}`{sha_s}")
    lines.append("")
    return "\n".join(lines)
