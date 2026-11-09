"""Deterministic exact-receipt watch. No model calls, pane control or activation."""
from __future__ import annotations

import hashlib
from contextlib import nullcontext
import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from lean.paths import CHASE_DIR, HOME, LAST_PING, NOW, PING_DIR, STATE
from tower.storage import atomic_json, bound_receipt, digest, full_sha, identifier, read_json, state_lock


def _iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _sha(path: Path) -> str | None:
    return digest(path)


def _wt() -> Path | None:
    try:
        data = read_json(HOME / "config/worktree.bind.json")
        raw = data.get("worktree") or data.get("path") or data.get("wt")
        return Path(raw) if raw else None
    except (OSError, ValueError):
        return None


def _resolve(raw: str) -> Path:
    p = Path(raw).expanduser()
    if p.is_absolute():
        return p
    wt = _wt()
    if wt and (wt / p).is_file():
        return wt / p
    return HOME / p


def _journal(beat: dict[str, Any]) -> None:
    # Observation receipts belong to the tower, not an unsolicited worktree write.
    with (STATE / "JOURNAL.jsonl").open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(beat, sort_keys=True) + "\n")


def _error(reason: str, chase_id: str | None = None) -> dict:
    return {"schema": "gbotar0.lean.poll/2.0", "ok": False, "status": "BLOCKED",
            "reason": reason, "chaseId": chase_id, "speak": False, "next_verb": "STOP"}


def start_chase(*, chase_id: str, pin_path: str, expect_sha: str,
                globs: list[str] | None = None, panes: list[str] | None = None,
                ir: str | None = None, next_exact: str | None = None,
                run_id: str | None = None, receipt_path: str | None = None,
                receipt_sha: str | None = None, receipt_sha_path: str | None = None,
                lane: str | None = None, delivery_path: str | None = None,
                expected_terminal_class: str | None = None,
                _preview=False, _lock_held=False) -> dict[str, Any]:
    try:
        identifier(chase_id)
        for value in (run_id, ir, lane):
            if value is not None:
                identifier(value)
    except ValueError as exc:
        return _error(str(exc), chase_id)
    pin = _resolve(pin_path)
    if not full_sha(expect_sha) or digest(pin) != expect_sha:
        return _error("PIN_MISSING_OR_SHA_MISMATCH", chase_id)
    contract = {"pin": {"path": str(pin), "sha256": expect_sha}, "ir": ir,
                "runId": run_id or chase_id, "globs": globs or [], "panes": panes or [],
                "nextExact": next_exact or "STOP"}
    if receipt_path:
        if expected_terminal_class not in {None, "TERMINAL_PASS", "PASS", "DONE", "VERIFIED_BUBBLE"}:
            return _error("EXPECTED_TERMINAL_CLASS_INVALID", chase_id)
        if not Path(receipt_path).is_absolute() or (receipt_sha_path and not Path(receipt_sha_path).is_absolute()):
            return _error("ABSOLUTE_FUTURE_RECEIPT_PATH_REQUIRED", chase_id)
        if not run_id or (receipt_sha is not None and not full_sha(receipt_sha)):
            return _error("RUN_AND_VALID_RECEIPT_PIN_REQUIRED", chase_id)
        contract.update(receipt={"path": str(_resolve(receipt_path)), "sha256": receipt_sha,
                                 "shaPath": str(_resolve(receipt_sha_path)) if receipt_sha_path else None},
                        lane=lane, deliveryPath=str(_resolve(delivery_path)) if delivery_path else None,
                        expectedTerminalClass=expected_terminal_class)
    if _preview:
        path = CHASE_DIR / f"{chase_id}.json"
        if path.exists() and not all(read_json(path).get(k) == v for k, v in contract.items()):
            return _error("CHASE_ID_CONFLICT_NO_OVERWRITE", chase_id)
        return {"ok": True, "chaseId": chase_id, "look": True, **contract}
    with (nullcontext() if _lock_held else state_lock(STATE)):
        if chase_id not in watch_ids(include_done=True) and len(watch_ids(include_done=True)) >= 256:
            return _error("WATCH_INDEX_LIMIT", chase_id)
        path = CHASE_DIR / f"{chase_id}.json"
        if path.exists():
            old = read_json(path)
            if all(old.get(k) == v for k, v in contract.items()):
                _index_watch(chase_id)
                return {**old, "ok": True, "reused": True}
            return _error("CHASE_ID_CONFLICT_NO_OVERWRITE", chase_id)
        active = STATE / "ACTIVE.json"
        card = {"schema": "gbotar0.lean.chase/2.0", "ok": True, "chaseId": chase_id,
                "atUtc": _iso(), "status": "RUNNING", "pinMatch": True, **contract,
                "lifecycle": "WATCH_ONLY_NOT_PRODUCT_DONE", "mode": "deterministic"}
        atomic_json(path, card)
        _index_watch(chase_id)
        atomic_json(active, {"chaseId": chase_id, "path": str(path)})
        _journal({"kind": "CHASE_STARTED", "chaseId": chase_id, "atUtc": _iso()})
        return card


def watch_ids(*, include_done=False):
    index = STATE / "WATCHES.json"
    if index.is_file():
        ids = read_json(index).get("chaseIds")
        if not isinstance(ids, list) or len(ids) > 256 or len(set(ids)) != len(ids):
            raise ValueError("WATCH_INDEX_INVALID")
    else:
        active = STATE / "ACTIVE.json"
        old = read_json(active).get("chaseId") if active.is_file() else None
        ids = [old] if old else []
    out = []
    for cid in ids:
        identifier(cid)
        card = read_json(CHASE_DIR / f"{cid}.json")
        if card.get("chaseId") != cid:
            raise ValueError("WATCH_CARD_SUBJECT_MISMATCH")
        if include_done or card.get("status") != "DONE":
            out.append(cid)
    return out


def _index_watch(cid):
    # Caller holds state_lock. Preserve legacy NOW/P9 fields, add a projection.
    ids = watch_ids(include_done=True)
    if cid not in ids:
        ids.append(cid)
    if len(ids) > 256:
        raise ValueError("WATCH_INDEX_LIMIT")
    atomic_json(STATE / "WATCHES.json", {"schema": "gbotar0.lean.index/1.0", "chaseIds": ids})
    now = read_json(NOW) if NOW.is_file() else {}
    now.update(activeChaseIds=watch_ids(), registeredChaseIds=ids)
    atomic_json(NOW, now)


def _observe(chase_id: str) -> tuple[dict, dict | None, str | None]:
    path = CHASE_DIR / f"{identifier(chase_id)}.json"
    card = read_json(path)
    result = {"schema": "gbotar0.lean.poll/2.0", "ok": True, "look": True,
              "chaseId": chase_id, "status": card.get("status"), "speak": False,
              "next_verb": "STOP", "sentence": "no_change"}
    pin = card.get("pin") or {}
    pin_ok = full_sha(pin.get("sha256")) and digest(_resolve(pin.get("path") or "")) == pin.get("sha256")
    result["pinMatch"] = bool(pin_ok)
    ping = None
    try:
        if not pin_ok:
            raise ValueError("PIN_MISSING_OR_SHA_MISMATCH")
        if card.get("receipt"):
            from lean.receipts import observe
            result.update(observe(card, _resolve))
            if result["status"] == "RUNNING":
                return result, card, None
            return _event(result, card)
        ping_path = PING_DIR / f"PING.{chase_id}.json"
        if not ping_path.is_file():
            return result, card, None
        ping = read_json(ping_path)
        if ping.get("chaseId") != chase_id:
            raise ValueError("PING_SUBJECT_MISMATCH")
        # Old signals may not close a newer run that reused a name outside this API.
        emitted = datetime.fromisoformat(str(ping.get("atUtc") or "").replace("Z", "+00:00"))
        begun = datetime.fromisoformat(str(card.get("atUtc") or "").replace("Z", "+00:00"))
        if emitted.tzinfo is None or begun.tzinfo is None:
            raise ValueError("PING_TIMEZONE_REQUIRED")
        if emitted < begun:
            raise ValueError("PING_PREDATES_CHASE")
        if emitted.timestamp() > time.time() + 60:
            raise ValueError("PING_IN_FUTURE")
        if ping.get("kind") == "DONE":
            evidence = _resolve(ping.get("path") or "")
            bound_receipt(evidence, ping.get("sha256") or "",
                          run_id=card.get("runId") or chase_id, message_id=card.get("ir"))
            result.update(status="DONE", sentence="WATCH_RECEIPT_VERIFIED_NOT_PRODUCT_GREEN",
                          receipt={"path": str(evidence), "sha256": ping["sha256"]})
        elif ping.get("kind") == "BLOCKER" and isinstance(ping.get("note"), str) and ping["note"].strip():
            result.update(status="BLOCKED", sentence=ping["note"][:500])
        else:
            raise ValueError("INVALID_PING")
    except (OSError, ValueError, TypeError) as exc:
        result.update(ok=False, status="BLOCKED", sentence=f"EVIDENCE_REJECTED: {type(exc).__name__}: {exc}")
    # Do not include the observation clock, ping emission clock, or full payload.
    return _event(result, card)


def _event(result, card):
    semantic = {k: result.get(k) for k in ("status", "pinMatch", "sentence", "semanticEvidenceSha256", "linkedEvidence")}
    if not result.get("semanticEvidenceSha256"):
        semantic["receipt"] = result.get("receipt")
    event = hashlib.sha256(json.dumps(semantic, sort_keys=True).encode()).hexdigest()
    result["eventDigest"] = event
    result["speak"] = event != card.get("lastNotifiedEventDigest")
    return result, card, event


def poll_once(chase_id: str | None = None, *, persist: bool = True) -> dict[str, Any]:
    def observe_and_record() -> dict:
        cid = chase_id
        try:
            if not cid:
                active = STATE / "ACTIVE.json"
                cid = read_json(active).get("chaseId") if active.is_file() else None
            if not cid:
                return _error("NO_ACTIVE_CHASE")
            result, card, event = _observe(cid)
            if persist and card and event and result["speak"]:
                card.update(status=result["status"], lastNotifiedEventDigest=event)
                # The card cursor is the idempotency authority; not the observation log.
                atomic_json(CHASE_DIR / f"{cid}.json", card)
                now = read_json(NOW) if NOW.is_file() else {}
                now.update(lastPoll=result, activeChaseIds=watch_ids())
                atomic_json(NOW, now)
                _journal({"kind": "WATCH_EVENT", "chaseId": cid, "eventDigest": event,
                          "atUtc": _iso(), "status": result["status"]})
            return result
        except (OSError, ValueError, TypeError) as exc:
            return _error(f"{type(exc).__name__}: {exc}", cid)
    if not persist:
        return observe_and_record()
    with state_lock(STATE):
        return observe_and_record()


def poll_active(*, persist=True, clock_stop=False, chase_ids=None):
    if clock_stop:
        return {"ok": True, "status": "CLOCK_STOP", "speak": False, "events": [], "modelCalls": 0}
    try:
        ids = watch_ids() if chase_ids is None else list(chase_ids)
        if len(ids) > 256 or len(set(ids)) != len(ids):
            raise ValueError("WATCH_INDEX_INVALID")
        results = [poll_once(identifier(cid), persist=persist) for cid in ids]
        events = [r for r in results if r.get("speak")]
        return {"schema": "gbotar0.lean.front-run/1.0", "ok": all(r.get("ok") for r in results),
                "status": "OBSERVED", "speak": bool(events), "events": events,
                "watches": results, "activeChaseIds": ids, "modelCalls": 0, "dispatches": 0,
                "next_verb": "STOP", "look": not persist}
    except (OSError, ValueError, TypeError) as exc:
        return _error(str(exc))


def run_quiet(chase_id: str | None = None, *, interval_s: int = 30,
              max_s: int = 600, act: bool = False) -> dict[str, Any]:
    if not act:
        return {"ok": True, "look": True, "status": "NOT_STARTED",
                "next_verb": "lean run --act", "modelCalls": 0}
    deadline = time.monotonic() + max(0, max_s)
    delay = max(5, interval_s)
    last = None
    while time.monotonic() < deadline:
        last = poll_once(chase_id) if chase_id else poll_active()
        if not last.get("ok") or last.get("speak") or last.get("status") in {"DONE", "BLOCKED"}:
            return last
        time.sleep(min(delay, max(0, deadline - time.monotonic())))
        delay = min(delay * 2, 300)
    return {"ok": True, "status": "TIMEBOX_COMPLETE", "speak": False, "next_verb": "STOP", "last": last, "modelCalls": 0}


def write_face_ping_stub(chase_id: str, kind: str = "DONE", **extra: Any) -> Path:
    identifier(chase_id)
    if set(extra) - {"path", "sha256", "note", "terminal"}:
        raise ValueError("UNKNOWN_PING_FIELDS")
    if kind not in {"DONE", "BLOCKER"}:
        raise ValueError("PING_KIND_INVALID")
    path = PING_DIR / f"PING.{chase_id}.json"
    with state_lock(STATE):
        card = read_json(CHASE_DIR / f"{chase_id}.json")
        if kind == "DONE":
            bound_receipt(_resolve(extra.get("path") or ""), extra.get("sha256") or "",
                          run_id=card.get("runId") or chase_id, message_id=card.get("ir"))
        elif not str(extra.get("note") or "").strip():
            raise ValueError("BLOCKER_NOTE_REQUIRED")
        body = {"schema": "gbotar0.lean.ping/2.0", "chaseId": chase_id, "kind": kind,
                **{k: v for k, v in extra.items() if v is not None}}
        if path.is_file():
            old = read_json(path)
            if {k: v for k, v in old.items() if k != "atUtc"} == body:
                return path
        atomic_json(path, {**body, "atUtc": _iso()})
    return path
