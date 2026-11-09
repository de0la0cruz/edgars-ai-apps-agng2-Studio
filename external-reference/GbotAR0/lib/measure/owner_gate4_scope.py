"""Owner-scoped Gate4 pin (T2413U-style). LOOK + one consume. Never sets Gate4 tool GREEN.

A pin lets may-act treat exactly the aggregate `GATE4_BLOCKED: tool ≠ GREEN` HOLD as
satisfied for ONE named intent+lane, while every other check (host flap, pane liveness,
LAST_SEND, ER debt, MEASURE_STALE, ANDON) still applies. Single-use; expires; the
stamp is create-once and consumption is recorded beside it, never by editing it.

Pin file: state/owner/OWNER_DECISION_*_GATE4_SCOPE_*.<ts>.v1.json with .sha256 sidecar.
Consumed marker: state/owner/gate4-scope-consumed/<sha>.json
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCHEMA = "gbotar0.owner_gate4_scope/1.0"
GATE4_DETAIL = "tool ≠ GREEN"


def _home() -> Path:
    return Path(__file__).resolve().parents[2]


def _consumed_dir(home: Path) -> Path:
    return home / "state/owner/gate4-scope-consumed"


def _check(path: Path, intent: str, lane: str | None, now: datetime, home: Path) -> dict[str, Any]:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 65536:
        raise ValueError("PIN_NOT_REGULAR")
    raw = path.read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    side = path.with_name(path.name + ".sha256")
    if not side.is_file() or side.read_text(encoding="utf-8").split()[0] != sha:
        raise ValueError("PIN_SIDECAR_MISMATCH")
    d = json.loads(raw)
    sc = d.get("gate4Scope") or {}
    if d.get("schema") != SCHEMA or d.get("createOnce") is not True:
        raise ValueError("PIN_SCHEMA")
    if sc.get("intent") != intent or str(sc.get("lane") or "").upper() != str(lane or "").upper():
        raise ValueError("PIN_SCOPE_MISMATCH")
    if sc.get("replacesOnly") != f"GATE4_BLOCKED: {GATE4_DETAIL}" or sc.get("singleUse") is not True:
        raise ValueError("PIN_SCOPE_SHAPE")
    fl = d.get("flags") or {}
    if fl.get("gate4ToolGreen") is not False or fl.get("productGreen") is not False:
        raise ValueError("PIN_CLAIMS_GREEN")
    refs = d.get("refs") or {}
    for k in ("h2OpenSha256", "ownerT2412uSha256", "blueprintSha256"):
        if not re.fullmatch(r"[0-9a-f]{64}", str(refs.get(k) or "")):
            raise ValueError("PIN_REFS_MISSING:" + k)
    exp = datetime.fromisoformat(str(d["expiresAtUtc"]).replace("Z", "+00:00"))
    if exp.tzinfo is None or now >= exp:
        raise ValueError("PIN_EXPIRED")
    if (_consumed_dir(home) / f"{sha}.json").exists():
        raise ValueError("PIN_CONSUMED")
    return {"ok": True, "sha256": sha, "path": str(path), "expiresAtUtc": d["expiresAtUtc"],
            "ownerWord": d.get("ownerWord"), "scope": sc}


def find_pin(intent: str, lane: str | None, *, home: Path | None = None,
             now: datetime | None = None) -> dict[str, Any]:
    """Newest valid unexpired unconsumed pin for exactly intent+lane, else ok=False + misses."""
    home = home or _home()
    now = now or datetime.now(timezone.utc)
    misses = []
    owner = home / "state/owner"
    cands = sorted(owner.glob("OWNER_DECISION_*_GATE4_SCOPE_*.v1.json"), reverse=True)
    for p in cands:
        try:
            return _check(p, intent, lane, now, home)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            misses.append(f"{p.name}:{exc}")
    return {"ok": False, "misses": misses or ["NO_PIN"]}


def consume(sha: str, *, ir: str | None, note: str = "", home: Path | None = None) -> dict[str, Any]:
    home = home or _home()
    if not re.fullmatch(r"[0-9a-f]{64}", sha):
        raise SystemExit("sha must be 64hex")
    d = _consumed_dir(home)
    d.mkdir(parents=True, exist_ok=True)
    p = d / f"{sha}.json"
    if p.exists():
        raise SystemExit(f"already consumed: {p}")
    rec = {"schema": "gbotar0.owner_gate4_scope_consumed/1.0", "pinSha256": sha, "ir": ir,
           "consumedAtUtc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "note": note, "gate4ToolGreen": False, "productGreen": False, "injectedNeqDone": True}
    p.write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    return {"ok": True, "path": str(p), **rec}


def main(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print("usage: gate4-scope status <intent> --lane L | consume <pinsha> --ir IR [--note T]")
        return 0
    op = argv[0]
    def flag(n):
        return argv[argv.index(n) + 1] if n in argv and argv.index(n) + 1 < len(argv) else None
    if op == "status":
        print(json.dumps(find_pin(argv[1], flag("--lane")), indent=2, ensure_ascii=False))
        return 0
    if op == "consume":
        print(json.dumps(consume(argv[1], ir=flag("--ir"), note=flag("--note") or ""), indent=2))
        return 0
    print("unknown op", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
