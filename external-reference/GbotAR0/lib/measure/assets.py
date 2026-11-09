"""S13B (and later) installation-plan asset scan + honest ladder.

INJECTED ≠ DONE. WF_CAPSULE mail is not an asset. 07 BLOCKED is the
honest prefix; 08 is not implied. Zip PRESENT is predicate 01 only.
"""
from __future__ import annotations

import hashlib
import json
import os
import time
from pathlib import Path
from typing import Any

CAPSULE_CLASS = "S13B_WF_CAPSULE"
LADDER_FILE = "state/assets/S13B.json"

PREFIXES = (
    "ABSENT_ARCHIVE",
    "STAGED_01",
    "BOUND_02",
    "PLANNED_03",
    "WITNESS_04",
    "SCHEMA_05",
    "HOST_06",
    "BLOCKED_07_HUMAN_HOLDOUT",
    "SHADOW_08",
)

STEP_PREFIX = {
    1: "STAGED_01",
    2: "BOUND_02",
    3: "PLANNED_03",
    4: "WITNESS_04",
    5: "SCHEMA_05",
    6: "HOST_06",
    7: "BLOCKED_07_HUMAN_HOLDOUT",
    8: "SHADOW_08",
}

# Filenames / documentClass tokens that count as a step (not capsules).
STEP_MARKERS: dict[int, tuple[str, ...]] = {
    1: ("PACKAGE_VERIFICATION", "S13B-01", "CANDIDATE_NOT_ADOPTED", "package_verify"),
    2: ("PARENT_BINDING", "S13B-02"),
    3: ("MODE_AND_PLAN", "S13B-03", "M_C0_S13B-03"),
    4: ("CORPUS_WITNESS_PROFILE", "S13B-04", "M_C0_S13B-04"),
    5: ("SCHEMA_AND_STAGING", "S13B-05", "M_C0_S13B-05"),
    6: ("HOST_PROFILE", "S13B-06", "M_C0_S13B-06"),
    7: ("PROBE_SET", "S13B-07", "OWNER_S13B-07"),
    8: ("SHADOW_EVALUATION", "S13B-08", "M_C0_S13B-08"),
}

HOLDOUT_TERMINALS = (
    "BLOCKED_S13B_HUMAN_REVIEWED_HOLDOUT_REQUIRED",
    "BLOCKED_07_HUMAN_HOLDOUT",
    "HUMAN_HOLDOUT",
)


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _read_json(path: Path) -> dict[str, Any] | None:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, UnicodeDecodeError):
        return None
    return raw if isinstance(raw, dict) else None


def load_install_plan(home: Path, worktree: Path, sector: str = "S13B") -> dict[str, Any]:
    sector_l = sector.lower()
    candidates = [
        worktree / f"WORKFLOWS/agng-sector13b-corpus-epistemics-resource-governance-v1.0.0/machine/installation-plan.json",
        worktree / f"WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.0.0/machine/installation-plan.json",
    ]
    for p in candidates:
        if p.is_file() and (sector_l in p.as_posix() or sector == "S13"):
            data = _read_json(p)
            if data:
                return data
    # S13B-specific first
    p13b = worktree / "WORKFLOWS/agng-sector13b-corpus-epistemics-resource-governance-v1.0.0/machine/installation-plan.json"
    if p13b.is_file():
        return _read_json(p13b) or {}
    return {}


def _is_capsule(data: dict[str, Any] | None, path: Path) -> bool:
    if data:
        cls = str(data.get("documentClass") or data.get("class") or "")
        if cls == CAPSULE_CLASS or "WF_CAPSULE" in cls:
            return True
    name = path.name.upper()
    return name.startswith("WF_CAPSULE.") or ".WF_CAPSULE." in name


def _digits_step(val: Any) -> int | None:
    if isinstance(val, int) and 1 <= val <= 11:
        return val
    if isinstance(val, str):
        digits = "".join(ch for ch in val if ch.isdigit())
        if digits:
            n = int(digits[-2:] if len(digits) >= 2 else digits)
            if 1 <= n <= 11:
                return n
    return None


def _step_of(data: dict[str, Any] | None, path: Path) -> int | None:
    """Own identity first. Never classify from predecessor citations in the body."""
    if data:
        for key in ("nodeId", "step", "stepId", "step_id"):
            n = _digits_step(data.get(key))
            if n is not None:
                return n
        cls = str(data.get("documentClass") or data.get("requiredReceipt") or "")
        if cls:
            for n, marks in STEP_MARKERS.items():
                if cls in marks:
                    return n
    name = path.name
    for n, marks in STEP_MARKERS.items():
        if any(m in name for m in marks):
            return n
    return None


def _terminal_of(data: dict[str, Any] | None) -> str:
    if not data:
        return ""
    # Prefer an explicit holdout left-terminal over a freeze/status token.
    left = data.get("leftTerminal")
    if isinstance(left, str) and any(h in left for h in HOLDOUT_TERMINALS):
        return left
    for key in ("terminal", "status", "state", "result"):
        val = data.get(key)
        if isinstance(val, str) and val:
            return val
    return ""


def _walk_json(root: Path) -> list[Path]:
    if not root.is_dir():
        return []
    out: list[Path] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in {".git", "__pycache__", "node_modules", ".venv"}]
        for fn in filenames:
            if fn.endswith(".json"):
                out.append(Path(dirpath) / fn)
    return out


def scan_receipts(home: Path, worktree: Path, sector: str = "S13B") -> dict[str, Any]:
    """Walk worktree .agng/state + Mini receipts + inbox-outbox. Ignore capsules."""
    sector_l = sector.lower()
    roots = [
        worktree / f".agng/state/a0/{sector_l}",
        worktree / f".agng/state/c0/{sector_l}",
        worktree / f".agng/state/g0/{sector_l}",
        worktree / f".agng/state/owner/{sector_l}",
        home / "receipts",
        home / "inbox-outbox",
        home / "state/owner/waits",
        worktree / ".agng/receipts",
    ]
    extra = worktree / ".agng/state/a0/s13b"
    if extra.is_dir() and extra not in roots:
        roots.append(extra)

    items: list[dict[str, Any]] = []
    latest_mtime = 0.0
    for root in roots:
        for path in _walk_json(root):
            data = _read_json(path)
            if _is_capsule(data, path):
                continue
            # keep only sector-relevant files when scanning Mini dumps
            name = path.name
            posix = path.as_posix()
            if root in (home / "receipts", home / "inbox-outbox", worktree / ".agng/receipts"):
                hay = f"{name} {posix} {json.dumps(data) if data else ''}"
                if sector not in hay and sector_l not in hay.lower() and "S13B" not in hay:
                    continue
            step = _step_of(data, path)
            if step is None:
                continue
            try:
                mtime = path.stat().st_mtime
            except OSError:
                mtime = 0.0
            latest_mtime = max(latest_mtime, mtime)
            items.append({
                "step": step,
                "path": str(path),
                "sha256": _sha256_file(path) if path.is_file() else "",
                "terminal": _terminal_of(data),
                "documentClass": (data or {}).get("documentClass") or (data or {}).get("requiredReceipt") or "",
                "mtime": mtime,
            })

    by_step: dict[int, list[dict[str, Any]]] = {}
    for it in items:
        by_step.setdefault(int(it["step"]), []).append(it)

    return {
        "items": items,
        "by_step": {str(k): v for k, v in sorted(by_step.items())},
        "latest_mtime": latest_mtime,
        "go_sector_lag_s": (time.time() - latest_mtime) if latest_mtime else None,
    }


def _holdout_accepted(observed: dict[str, Any]) -> bool:
    """08+ only if 07 is accepted: Owner yes + holdout sha present.

    A later ACCEPTED receipt with holdout_sha supersedes older BLOCKED
    step-7 siblings (create-once succession). Scanning BLOCKED first and
    returning False left the ladder parked after Owner wrote the sha.
    """
    accepted = False
    for it in observed.get("by_step", {}).get("7", []) or []:
        term = str(it.get("terminal") or "")
        if "ACCEPTED" in term or term == "ok":
            wait = Path(it.get("path") or "")
            data = _read_json(wait) if wait.is_file() else None
            if data and (data.get("holdout_sha") or data.get("holdoutSha") or data.get("human_holdout_sha")):
                accepted = True
                break
    return accepted


def derive_ladder(plan: dict[str, Any], observed: dict[str, Any]) -> dict[str, Any]:
    present = {int(k) for k in (observed.get("by_step") or {}) if (observed["by_step"][k])}
    if not present:
        prefix = "ABSENT_ARCHIVE"
        blocker = "no installation-plan receipts on disk"
        next_act = "stage/verify"
    else:
        max_present = max(present)
        # consecutive prefix from 1
        consec = 0
        for n in range(1, 12):
            if n in present:
                consec = n
            else:
                break
        # 07 BLOCKED is honest even if 08 shadow/addendum files exist.
        holdout = False
        blocker = ""
        next_act = ""
        if 7 in present:
            if _holdout_accepted(observed):
                holdout = False
            else:
                for it in observed["by_step"].get("7", []):
                    term = str(it.get("terminal") or "")
                    if any(h in term for h in HOLDOUT_TERMINALS):
                        holdout = True
                        blocker = term if term.startswith("BLOCKED") else "BLOCKED_S13B_HUMAN_REVIEWED_HOLDOUT_REQUIRED"
                        next_act = "park · human holdout sha (Owner)"
                        break
                if not holdout and not _holdout_accepted(observed):
                    holdout = True
                    blocker = "BLOCKED_S13B_HUMAN_REVIEWED_HOLDOUT_REQUIRED"
                    next_act = "park · human holdout sha (Owner)"
        if holdout or (7 in present and not _holdout_accepted(observed)):
            prefix = "BLOCKED_07_HUMAN_HOLDOUT"
            if not blocker:
                blocker = "BLOCKED_S13B_HUMAN_REVIEWED_HOLDOUT_REQUIRED"
            if not next_act:
                next_act = "park · human holdout sha (Owner)"
        elif consec >= 8 and _holdout_accepted(observed):
            prefix = STEP_PREFIX.get(min(consec, 8), f"STEP_{consec:02d}")
            blocker = ""
            next_act = "next installation-plan step"
        elif consec >= 1:
            prefix = STEP_PREFIX.get(consec, f"STEP_{consec:02d}")
            nxt = consec + 1
            if nxt == 7:
                next_act = "Owner probe-set / human holdout"
            elif nxt == 8:
                next_act = "park · human holdout sha (Owner)"
            else:
                next_act = f"next: S13B-{nxt:02d}"
            blocker = f"missing step {nxt:02d}" if nxt <= 11 else ""
        else:
            prefix = "STAGED_01" if 1 in present else "ABSENT_ARCHIVE"
            next_act = "stage/verify" if prefix == "ABSENT_ARCHIVE" else "next: S13B-02"
            blocker = "gap before consecutive prefix"

    digest_src = json.dumps(
        {
            "prefix": prefix,
            "blocker": blocker,
            "steps": sorted(present),
            "shas": sorted(it.get("sha256") or "" for it in observed.get("items") or []),
        },
        sort_keys=True,
    )
    digest = hashlib.sha256(digest_src.encode("utf-8")).hexdigest()
    return {
        "prefix": prefix,
        "blocker": blocker,
        "next_act": next_act,
        "digest": digest,
        "present_steps": sorted(present),
        "go_sector_lag_s": observed.get("go_sector_lag_s"),
        "holdout": prefix.startswith("BLOCKED_07"),
    }


def digest_of(ladder: dict[str, Any]) -> str:
    return str(ladder.get("digest") or "")


def upsert_graph(home: Path, sector: str, observed: dict[str, Any]) -> Path:
    """Thin CAS index. Blobs stay files. Not a second WF kernel."""
    import sqlite3

    dest = home / "state/assets/graph.sqlite"
    dest.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(dest)
    try:
        conn.execute(
            """CREATE TABLE IF NOT EXISTS assets (
                sector TEXT NOT NULL,
                step INTEGER,
                path TEXT NOT NULL,
                sha256 TEXT,
                terminal TEXT,
                wakes_owner INTEGER DEFAULT 0,
                at TEXT,
                PRIMARY KEY (sector, path)
            )"""
        )
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        for it in observed.get("items") or []:
            term = str(it.get("terminal") or "")
            wakes = 1 if any(h in term for h in HOLDOUT_TERMINALS) else 0
            conn.execute(
                """INSERT OR REPLACE INTO assets
                   (sector, step, path, sha256, terminal, wakes_owner, at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (
                    sector,
                    int(it.get("step") or 0),
                    str(it.get("path") or ""),
                    str(it.get("sha256") or ""),
                    term,
                    wakes,
                    now,
                ),
            )
        conn.commit()
    finally:
        conn.close()
    return dest


def list_assets(home: Path, sector: str = "S13B") -> list[dict[str, Any]]:
    import sqlite3

    dest = home / "state/assets/graph.sqlite"
    if not dest.is_file():
        return []
    conn = sqlite3.connect(dest)
    try:
        rows = conn.execute(
            "SELECT sector, step, path, sha256, terminal, wakes_owner, at FROM assets WHERE sector=? ORDER BY step, path",
            (sector,),
        ).fetchall()
    finally:
        conn.close()
    return [
        {
            "sector": r[0],
            "step": r[1],
            "path": r[2],
            "sha256": r[3],
            "terminal": r[4],
            "wakes_owner": bool(r[5]),
            "at": r[6],
        }
        for r in rows
    ]


def persist_ladder(home: Path, ladder: dict[str, Any]) -> Path:
    dest = home / LADDER_FILE
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps({**ladder, "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, indent=2) + "\n", encoding="utf-8")
    return dest


def measure_s13b_ladder(home: Path, worktree: Path) -> dict[str, Any]:
    plan = load_install_plan(home, worktree, "S13B")
    observed = scan_receipts(home, worktree, "S13B")
    ladder = derive_ladder(plan, observed)
    persist_ladder(home, ladder)
    try:
        upsert_graph(home, "S13B", observed)
    except Exception:
        pass
    return {**ladder, "observed_n": len(observed.get("items") or [])}


def cmd_assets(argv: list[str]) -> int:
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
            sector = a.upper()
        i += 1
    if sector == "S13B":
        measure_s13b_ladder(home, worktree)
    rows = list_assets(home, sector)
    print(f"# assets {sector} n={len(rows)}")
    for r in rows:
        sha = (r.get("sha256") or "")[:12]
        print(f"{r.get('step'):02d}  {sha}  {r.get('terminal') or '-'}  {r.get('path')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(cmd_assets(sys.argv[1:]))
