"""Owner-authored HOLD registry. Measure reads JSON only. Does not lift HOLDs."""
from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Detroit")
HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))


def _iso() -> str:
    return datetime.now(ET).isoformat(timespec="seconds")


def _sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def holds_json_path() -> Path:
    return HOME / "state/HOLDS.json"


def load_holds_registry() -> dict:
    p = holds_json_path()
    if not p.exists():
        return {"schema": "gbotar0.holds/1.0", "holds": [], "missing": True}
    return json.loads(p.read_text(encoding="utf-8"))


def _norm(s: str) -> str:
    return " ".join((s or "").strip().lower().split())


def lookup_hold(ref: str, registry: dict | None = None) -> dict | None:
    registry = registry if registry is not None else load_holds_registry()
    needle = _norm(ref)
    if not needle:
        return None
    exact = None
    fuzzy = None
    for h in registry.get("holds") or []:
        ids = [h.get("id") or "", h.get("text") or ""] + list(h.get("aliases") or [])
        norms = [_norm(x) for x in ids if x]
        if needle in norms:
            exact = h
            break
        if any(needle in x or x in needle for x in norms if x):
            fuzzy = fuzzy or h
    return exact or fuzzy


def hold_is_effective(h: dict | None) -> bool:
    if not h:
        return False
    if h.get("status") in ("lifted", "note"):
        return False
    if h.get("effective") is False:
        return False
    if h.get("status") == "scoped" and h.get("except"):
        return False
    return True


def effective_holds_for_sector(sec: dict, registry: dict | None = None) -> list[dict]:
    registry = registry if registry is not None else load_holds_registry()
    out = []
    seen = set()
    for ref in sec.get("holds") or []:
        h = lookup_hold(str(ref), registry)
        if not h or not hold_is_effective(h):
            continue
        hid = h.get("id") or h.get("text")
        if hid in seen:
            continue
        seen.add(hid)
        out.append(h)
    return out


def applied_labels(sec: dict, registry: dict | None = None) -> list[str]:
    return [str(h.get("id") or h.get("text")) for h in effective_holds_for_sector(sec, registry)]


def generate_hold_pred(measured_at: str) -> dict:
    registry = load_holds_registry()
    p = holds_json_path()
    h = lookup_hold("generate_post_056", registry)
    if not h:
        value = "NOT_IN_HOLDS_FILE"
        present = False
        note = "No generate_post_056 row in HOLDS.json."
    elif hold_is_effective(h):
        value = str(h.get("text") or h.get("id"))
        present = True
        note = "Owner-authored HOLD; tower does not lift."
    else:
        value = "SCOPED_LIFT"
        present = False
        exc = h.get("except") or {}
        note = exc.get("note") or "GENERATE scoped exception; not binding for 057+."
    return {
        "name": "generate_hold",
        "value": value,
        "path": str(p),
        "sha256": _sha256_file(p) if p.exists() else None,
        "bytes": p.stat().st_size if p.exists() else None,
        "measured_at": measured_at,
        "present": present,
        "search_scope": [str(p)],
        "positive_control": {"path": str(p), "present": p.exists()},
        "note": note,
    }


def render_holds_md(registry: dict | None = None) -> str:
    registry = registry if registry is not None else load_holds_registry()
    lines = [
        "# Standing HOLDs",
        "",
        f"Refreshed: {registry.get('refreshed') or _iso()}",
        "",
        "SoT: `state/HOLDS.json`. This markdown is a render. Measure reads JSON only.",
        "Lifting a HOLD = edit HOLDS.json in the same beat as the Owner chat decision.",
        "",
    ]
    if registry.get("refreshed_note"):
        lines += [registry["refreshed_note"], ""]
    for h in registry.get("holds") or []:
        status = h.get("status") or "binding"
        eff = "effective" if hold_is_effective(h) else "not-binding"
        lines.append(f"- `{h.get('id')}` [{status}/{eff}] {h.get('text')}")
        if h.get("except"):
            exc = h["except"]
            lines.append(f"  - except: {exc.get('scope')} ({exc.get('at')})")
    lines.append("")
    return "\n".join(lines)


def write_holds_md(registry: dict | None = None) -> Path:
    dest = HOME / "state/HOLDS.md"
    dest.write_text(render_holds_md(registry), encoding="utf-8")
    return dest


def holds_owner_authored_summary(registry: dict | None = None) -> list[str]:
    registry = registry if registry is not None else load_holds_registry()
    out = []
    for h in registry.get("holds") or []:
        hid = h.get("id") or h.get("text")
        if hold_is_effective(h):
            out.append(str(hid))
        elif h.get("status") == "scoped":
            out.append(f"{hid}=SCOPED_LIFT")
        elif h.get("status") == "lifted":
            out.append(f"{hid}=LIFTED")
    return out
