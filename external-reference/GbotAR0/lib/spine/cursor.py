"""Spine cursor ledger. Newest spine-class receipt is the live pin.

Gate4Pred is one topology class, not a global freeze.
Does not mint GREEN / LIVE / PASS.
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HOME = Path(__file__).resolve().parents[2]
CURSOR_DIR = HOME / "state" / "spine"
GATE4_CURSOR_PATH = CURSOR_DIR / "GATE4.CURSOR.json"
SPINE_CURSOR_PATH = CURSOR_DIR / "SPINE.CURSOR.json"
CURSOR_PATH = GATE4_CURSOR_PATH
LAST_ACTIVITY = HOME / "state" / "router" / "LAST_ACTIVITY.json"
PLAY_JSON = HOME / "state" / "jumps" / "PLAY.json"
PLAY_MD = HOME / "state" / "jumps" / "PLAY.md"
SUCCESSORS_PATH = HOME / "machine" / "spine-successors.json"

_S13_RUNTIME = ("RUNTIME_RESUME", "DAEMON_RESUME", "RUNTIME_AND_DAEMON")
_S13_ACTIVATION_SPECIFIC = ("CLEARED_FENCE", "FENCE_ACK", "FENCEACK")
_GATE4_NEEDLES = (
    "GATE4",
    "REMEASURE",
    "REMASURE",
    "N8",
    "GATE23",
    "W6",
    "CANARY",
)
_SECTOR_MAP = ("S13A", "S13B", "S12A", "S12.5", "S12")
_S13_ACTIVATION_GENERIC = ("SECTOR13", "S13", "ACTIVATION")
_TERMINAL_TOKENS = (
    "BIND_REMEASURE",
    "REMEASURE",
    "REMASURE",
    "CLEARED_FENCE",
    "FENCE_ACK",
    "FENCEACK",
    "RUNTIME_RESUME",
    "DAEMON_RESUME",
    "RUNTIME_AND_DAEMON",
)
_DEFAULT_SUCCESSORS: dict[str, Any] = {
    "by_terminal": {
        "BIND_REMEASURE": "OWNER_DECISION:CLEARED_FENCE",
        "REMEASURE": "OWNER_DECISION:CLEARED_FENCE",
        "REMASURE": "OWNER_DECISION:CLEARED_FENCE",
        "CLEARED_FENCE": "RUNTIME_RESUME",
        "FENCE_ACK": "RUNTIME_RESUME",
        "FENCEACK": "RUNTIME_RESUME",
        "RUNTIME_RESUME": "OWNER_DECISION:validator-start",
        "DAEMON_RESUME": "OWNER_DECISION:validator-start",
        "RUNTIME_AND_DAEMON": "OWNER_DECISION:validator-start",
    },
    "by_topology": {
        "Gate4Pred": "OWNER_DECISION:CLEARED_FENCE",
        "S13Activation": "RUNTIME_RESUME",
        "S13Runtime": "OWNER_DECISION:validator-start",
        "SectorMap": "OWNER_DECISION:unnamed",
    },
}

_UNNAMED = "OWNER_DECISION:unnamed"
_HISTORY_CAP = 12


def _iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _sha256(path: Path) -> str | None:
    if not path.is_file():
        return None
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _read(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def classify_spine(title: str | None, path: str | None = None) -> str | None:
    """Most-specific spine class, or None if the packet is not a spine end."""
    blob = f"{title or ''} {path or ''}".upper()
    if any(n in blob for n in _S13_RUNTIME):
        return "S13Runtime"
    if any(n in blob for n in _S13_ACTIVATION_SPECIFIC):
        return "S13Activation"
    if any(n in blob for n in _GATE4_NEEDLES):
        return "Gate4Pred"
    if any(n in blob for n in _SECTOR_MAP):
        return "SectorMap"
    if any(n in blob for n in _S13_ACTIVATION_GENERIC):
        return "S13Activation"
    return None


def _looks_gate4(title: str | None, path: str | None) -> bool:
    return classify_spine(title, path) == "Gate4Pred"


def _end_id_from(title: str | None, path: str | None) -> str | None:
    raw = (title or "").strip() or Path(path or "").name
    if not raw:
        return None
    stem = raw.split(".v1.")[0].removesuffix(".json").removesuffix(".md")
    return stem or None


def _cursor_files(root: Path) -> tuple[Path, Path]:
    spine = root / "state/spine/SPINE.CURSOR.json"
    gate4 = root / "state/spine/GATE4.CURSOR.json"
    return spine, gate4


def load_cursor(path: Path | None = None, *, home: Path | None = None) -> dict[str, Any] | None:
    if path is not None:
        data = _read(path)
        return data if data and data.get("end_id") else None
    root = home or HOME
    spine, gate4 = _cursor_files(root)
    for dest in (spine, gate4):
        data = _read(dest)
        if data and data.get("end_id"):
            return data
    return None


def _worktree() -> Path | None:
    try:
        import sys

        lev = str(Path(__file__).resolve().parents[1] / "leverage")
        if lev not in sys.path:
            sys.path.insert(0, lev)
        from successor import worktree_of  # type: ignore

        return worktree_of()
    except Exception:
        return None


def _under(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except (OSError, ValueError):
        return False


def _relay_dirs(root: Path) -> list[Path]:
    dirs = [root / ".context/relay"]
    if root.resolve() == HOME.resolve():
        wt = _worktree()
        if wt:
            extra = wt / ".context/relay"
            if extra not in dirs:
                dirs.append(extra)
    return dirs


def _mtime(path: Path | None, at: str | None = None) -> float:
    if path and path.is_file():
        try:
            return path.stat().st_mtime
        except OSError:
            pass
    if at:
        try:
            text = at.replace("Z", "+00:00")
            return datetime.fromisoformat(text).timestamp()
        except ValueError:
            return 0.0
    return 0.0


def _newest_spine_file(dirpath: Path) -> Path | None:
    if not dirpath.is_dir():
        return None
    cands: list[Path] = []
    for p in dirpath.glob("*.json"):
        if p.name.endswith(".sha256"):
            continue
        if not classify_spine(p.name, str(p)):
            continue
        cands.append(p)
    if not cands:
        return None
    return sorted(cands, key=lambda p: p.stat().st_mtime, reverse=True)[0]


def _hit_from_file(path: Path, source: str) -> dict[str, Any]:
    return {
        "source": source,
        "path": str(path),
        "title": path.name,
        "at": datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        ),
    }


def _pick_spine_hit(root: Path, act: dict[str, Any]) -> dict[str, Any]:
    """Newest spine-class hit across LAST_ACTIVITY and relay. Not Gate4-only."""
    scored: list[tuple[float, dict[str, Any]]] = []
    newest = act.get("newest") if isinstance(act.get("newest"), dict) else {}
    if classify_spine(str(newest.get("title") or ""), str(newest.get("path") or "")):
        dest = Path(str(newest.get("path") or "")).expanduser() if newest.get("path") else None
        scored.append((_mtime(dest, str(newest.get("at") or "") or None), newest))
    row = act.get("router_last_send") if isinstance(act.get("router_last_send"), dict) else {}
    if classify_spine(str(row.get("title") or ""), str(row.get("path") or "")):
        dest = Path(str(row.get("path") or "")).expanduser() if row.get("path") else None
        scored.append((_mtime(dest, str(row.get("at") or "") or None), row))
    for folder in _relay_dirs(root):
        hit = _newest_spine_file(folder)
        if hit:
            scored.append((_mtime(hit), _hit_from_file(hit, "relay_scan")))
    if not scored:
        return {}
    scored.sort(key=lambda item: item[0], reverse=True)
    return scored[0][1]


def _successor_table(home: Path) -> dict[str, Any]:
    for dest in (home / "machine/spine-successors.json", SUCCESSORS_PATH):
        data = _read(dest)
        if data.get("by_terminal") or data.get("by_topology"):
            return data
    return _DEFAULT_SUCCESSORS


def _owner_next(receipt: dict[str, Any]) -> str | None:
    inst = receipt.get("ownerInstrument") or receipt.get("owner_instrument")
    if isinstance(inst, dict):
        for key in ("nextExact", "next_exact"):
            val = inst.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
    for key in ("ownerNextExact", "owner_nextExact", "owner_next_exact"):
        val = receipt.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return None


def _receipt_next(receipt: dict[str, Any]) -> str | None:
    for key in ("nextExact", "next_exact"):
        val = receipt.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return _owner_next(receipt)


def _terminal_of(receipt: dict[str, Any], end_id: str | None, title: str | None) -> str | None:
    term = receipt.get("terminal")
    if isinstance(term, str) and term.strip():
        return term.strip()
    blob = f"{end_id or ''} {title or ''}".upper()
    for token in _TERMINAL_TOKENS:
        if token in blob:
            return token
    return None


def resolve_next_exact(
    receipt: dict[str, Any] | None,
    *,
    end_id: str | None = None,
    title: str | None = None,
    topology: str | None = None,
    home: Path | None = None,
) -> str:
    rec = receipt if isinstance(receipt, dict) else {}
    named = _receipt_next(rec)
    if named:
        return named
    table = _successor_table(home or HOME)
    by_term = table.get("by_terminal") if isinstance(table.get("by_terminal"), dict) else {}
    terminal = _terminal_of(rec, end_id, title)
    if terminal and by_term.get(terminal):
        return str(by_term[terminal])
    blob = f"{end_id or ''} {title or ''}".upper()
    for token in _TERMINAL_TOKENS:
        if token in blob and by_term.get(token):
            return str(by_term[token])
    by_top = table.get("by_topology") if isinstance(table.get("by_topology"), dict) else {}
    if topology and by_top.get(topology):
        return str(by_top[topology])
    return _UNNAMED


def _standing_for(end_id: str | None, home: Path) -> bool:
    word = _read(home / "state/spine/STANDING.WORD.json")
    spine = str(word.get("spine") or "")
    if not spine or not end_id:
        return False
    return spine == end_id or spine in end_id or end_id in spine


def _play_markdown(play: dict[str, Any]) -> str:
    try:
        from leverage.instruct import render_play

        return "# PLAY — mixed register\n\n" + render_play(play) + "Law: `axioms/MIXED_REGISTER.md`\n"
    except Exception:
        end = play.get("id") or "—"
        nxt = play.get("next_act") or _UNNAMED
        return f"# PLAY — mixed register\n\n`{end}` · nextExact `{nxt}`\n"


def _write_play(rec: dict[str, Any], root: Path) -> None:
    play = cursor_play_card(rec)
    dest = root / "state" / "jumps"
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "PLAY.json").write_text(json.dumps(play, indent=2) + "\n", encoding="utf-8")
    (dest / "PLAY.md").write_text(_play_markdown(play), encoding="utf-8")


def _persist(rec: dict[str, Any], root: Path) -> None:
    spine, gate4 = _cursor_files(root)
    spine.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(rec, indent=2) + "\n"
    spine.write_text(payload, encoding="utf-8")
    gate4.write_text(payload, encoding="utf-8")
    _write_play(rec, root)


def _with_history(existing: dict[str, Any] | None, rec: dict[str, Any]) -> dict[str, Any]:
    if not existing or not existing.get("end_id"):
        rec["history"] = []
        return rec
    if existing.get("end_id") == rec.get("end_id") and existing.get("topology") == rec.get("topology"):
        rec["history"] = list(existing.get("history") or [])
        return rec
    prior = {k: existing.get(k) for k in ("end_id", "sha256", "topology", "nextExact", "path", "measured_at")}
    hist = [prior, *(existing.get("history") or [])]
    rec["history"] = hist[:_HISTORY_CAP]
    return rec


def _record_from_hit(
    hit: dict[str, Any],
    *,
    root: Path,
    existing: dict[str, Any] | None,
) -> dict[str, Any] | None:
    title = str(hit.get("title") or "")
    src = str(hit.get("path") or "")
    topology = classify_spine(title, src)
    if not topology:
        return existing
    end_id = _end_id_from(title, src)
    if not end_id:
        return existing
    dest = Path(src).expanduser() if src else None
    sha = _sha256(dest) if dest else None
    receipt = _read(dest) if dest else {}
    nxt = resolve_next_exact(
        receipt,
        end_id=end_id,
        title=title,
        topology=topology,
        home=root,
    )
    if existing and existing.get("end_id") == end_id:
        prev = existing.get("nextExact")
        if prev and nxt == _UNNAMED:
            nxt = str(prev)
        rec = dict(existing)
        rec["measured_at"] = _iso()
        rec["topology"] = topology
        rec["nextExact"] = nxt
        rec["standing_word"] = _standing_for(end_id, root)
        rec["source"] = hit.get("source") or rec.get("source") or "LAST_ACTIVITY"
        rec["activity_at"] = hit.get("at") or rec.get("activity_at")
        if sha:
            rec["sha256"] = sha
        if src:
            rec["path"] = src
        rec["title"] = title or rec.get("title")
        rec["terminal"] = _terminal_of(receipt, end_id, title)
        rec["sector"] = receipt.get("sector") or rec.get("sector")
        rec["mapNodes"] = receipt.get("mapNodes") or rec.get("mapNodes")
        return rec
    rec = {
        "schema": "gbotar0.spine.cursor/1.0",
        "ok": True,
        "green": False,
        "live": False,
        "gate4Pass": False,
        "topology": topology,
        "end_id": end_id,
        "createOnce": True,
        "measured_at": _iso(),
        "source": hit.get("source") or "LAST_ACTIVITY",
        "activity_at": hit.get("at"),
        "path": src or None,
        "sha256": sha,
        "title": title or None,
        "terminal": _terminal_of(receipt, end_id, title),
        "nextExact": nxt,
        "sector": receipt.get("sector"),
        "mapNodes": receipt.get("mapNodes"),
        "clears": receipt.get("clears"),
        "blocks": receipt.get("blocks"),
        "standing_word": _standing_for(end_id, root),
        "muted_commission": (existing or {}).get("muted_commission"),
        "never": [
            "invent GREEN",
            "restamp LIVE",
            "Sep-3 table as DO NOW",
            "treat WfCp ready[] as this cursor",
            "null nextExact",
        ],
    }
    return _with_history(existing, rec)


def measure_cursor(*, home: Path | None = None, write: bool = True) -> dict[str, Any] | None:
    """Measure the live spine-class end. Newest verified class advances the pin.

    Delivery / non-spine packets do not erase the cursor. Older classes
    stay in history, not as the live pin.
    """
    root = home or HOME
    act = _read(root / "state/router/LAST_ACTIVITY.json")
    hit = _pick_spine_hit(root, act)
    existing = load_cursor(home=root)
    title = str(hit.get("title") or "")
    src = str(hit.get("path") or "")
    if not classify_spine(title, src):
        return existing
    rec = _record_from_hit(hit, root=root, existing=existing)
    if rec and write:
        _persist(rec, root)
    return rec


def pin_next_exact(next_exact: str, *, home: Path | None = None) -> dict[str, Any] | None:
    """Record a named next end. Does not fire it."""
    root = home or HOME
    rec = measure_cursor(home=root, write=True) or load_cursor(home=root)
    if not rec:
        return None
    rec["nextExact"] = (next_exact or "").strip() or _UNNAMED
    rec["measured_at"] = _iso()
    _persist(rec, root)
    return rec


def advance_from_receipt(path: Path | str, *, home: Path | None = None) -> dict[str, Any] | None:
    """Advance the live pin from a just-pinned spine-class receipt."""
    target = Path(path).expanduser()
    topology = classify_spine(target.name, str(target))
    if not topology or not target.is_file():
        return None
    root = home or HOME
    existing = load_cursor(home=root)
    hit = _hit_from_file(target, "pin")
    rec = _record_from_hit(hit, root=root, existing=existing)
    if rec:
        if rec.get("nextExact") in {None, ""}:
            rec["nextExact"] = _UNNAMED
        _persist(rec, root)
    return rec


def advance_after_pin(path: Path | str, *, home: Path | None = None) -> dict[str, Any] | None:
    """Pin MATCH hook. Spine-class files under the app/worktree advance the pin."""
    target = Path(path).expanduser()
    if not classify_spine(target.name, str(target)):
        return None
    root = home or HOME
    if home is None and not (_under(target, HOME) or ((_worktree() and _under(target, _worktree() or HOME)))):
        return None
    return advance_from_receipt(target, home=root)


def advance_after_land(identity: str | None, exe: dict[str, Any] | None = None, *, home: Path | None = None) -> dict[str, Any] | None:
    """Land ER_PROVEN hook. Only spine-class identities remesure the pin."""
    blob = f"{identity or ''} {json.dumps(exe or {}, default=str)}"
    if not classify_spine(identity, blob):
        return None
    exe = exe if isinstance(exe, dict) else {}
    for key in ("path", "file", "receipt_path"):
        raw = exe.get(key)
        if isinstance(raw, str) and Path(raw).expanduser().is_file():
            return advance_from_receipt(raw, home=home)
    return measure_cursor(home=home, write=True)


def named_next(*, home: Path | None = None) -> str:
    rec = load_cursor(home=home) or {}
    nxt = rec.get("nextExact")
    if isinstance(nxt, str) and nxt.strip():
        return nxt.strip()
    return _UNNAMED


def cursor_play_card(
    cursor: dict[str, Any],
    *,
    successor: dict[str, Any] | None = None,
    wave: dict[str, Any] | None = None,
) -> dict[str, Any]:
    end = cursor.get("end_id") or "SPINE.CURSOR"
    topology = str(cursor.get("topology") or "Gate4Pred")
    wave_id = (wave or {}).get("id") or "—"
    comm = (successor or {}).get("document") or "OWNER_GATE4_COMMISSION"
    sha = (cursor.get("sha256") or "—")[:16]
    nxt = cursor.get("nextExact") or _UNNAMED
    do = [
        f"{topology} cursor `{end}` — PLAY reads this receipt, not the Sep-3 wave table.",
        f"Pin LAST_ACTIVITY `{sha}` · `gbotar0 land <IR>` · `gbotar0 pin` the remasure/RESULT.",
        "Jump ≠ act. Name topology: Delivery chase ≠ spine advance.",
        f"nextExact `{nxt}`. If a standing Owner word is on disk: name ir-tty / stamp. Do not fire PASS/GREEN/LIVE/daemon.",
    ]
    dont = [
        "Do not let a stale OPEN Owner-wave drown this cursor.",
        "Do not treat W4 submit commission as DO NOW after remasure exists.",
        "Do not invent GREEN / restamp LIVE / remint / Path-1.",
        "Do not treat ready[] as spine. Do not auto-tty-inject from watch.",
        "Mini GREEN ≠ product GREEN. RECEIVED ≠ DONE.",
        "Do not write null nextExact.",
    ]
    ledger = SPINE_CURSOR_PATH if topology != "Gate4Pred" else CURSOR_PATH
    refer = [
        {
            "name": "SPINE.CURSOR" if topology != "Gate4Pred" else "GATE4.CURSOR",
            "value": end,
            "path": str(ledger),
            "sha256": cursor.get("sha256"),
        },
        {
            "name": "LAST_ACTIVITY",
            "value": cursor.get("title") or end,
            "path": cursor.get("path"),
            "sha256": cursor.get("sha256"),
        },
        {
            "name": "MUTED_COMMISSION",
            "value": "REFER",
            "path": (successor or {}).get("commission_path"),
            "sha256": (successor or {}).get("commission_sha256"),
        },
        {
            "name": "STALE_WAVE",
            "value": "MUTED",
            "path": str(HOME / "state/wave/CURRENT.json"),
            "sha256": None,
        },
    ]
    return {
        "schema": "gbotar0.play/1.0",
        "id": end,
        "owner": "Owner-spine-cursor",
        "do": do,
        "dont": dont,
        "refer": refer,
        "next_act": nxt,
        "jumpIsNotAct": True,
        "source": "gate4_cursor" if topology == "Gate4Pred" else "spine_cursor",
        "topology": topology,
        "green": False,
        "live": False,
        "cursor": cursor,
        "successor": successor,
        "muted_wave": wave_id,
        "muted_commission": comm,
    }


def refresh_play_from_cursor(
    *,
    successor: dict[str, Any] | None = None,
    wave: dict[str, Any] | None = None,
    home: Path | None = None,
) -> dict[str, Any] | None:
    root = home or HOME
    cursor = measure_cursor(home=root, write=True)
    if not cursor:
        return None
    if successor and successor.get("document"):
        cursor = dict(cursor)
        cursor["muted_commission"] = successor.get("document")
        _persist(cursor, root)
    return cursor_play_card(cursor, successor=successor, wave=wave)


__all__ = [
    "CURSOR_PATH",
    "SPINE_CURSOR_PATH",
    "advance_after_land",
    "advance_after_pin",
    "advance_from_receipt",
    "classify_spine",
    "cursor_play_card",
    "load_cursor",
    "measure_cursor",
    "named_next",
    "pin_next_exact",
    "refresh_play_from_cursor",
    "resolve_next_exact",
]
