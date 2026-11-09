"""Receipt-only Face adapter: registration, one clock-gated poll, no dispatcher."""
import json
import sqlite3
from pathlib import Path

from lean import chase
from lean.receipts import read_bound
from tower.storage import atomic_json, digest, identifier, read_json, state_lock


def register_set(path, expected, *, act=False):
    manifest, _ = read_bound(path, expected)
    if manifest.get("schema") != "gbotar0.lean.watchset/1.0":
        raise ValueError("WATCHSET_SCHEMA_REQUIRED")
    rows = manifest.get("watches")
    if not isinstance(rows, list) or not 1 <= len(rows) <= 64:
        raise ValueError("WATCHSET_SIZE_INVALID")
    specs = []
    for row in rows:
        if not isinstance(row, dict) or set(row) - {"id", "runId", "ir", "lane", "pin", "receipt", "nextExact", "deliveryPath", "expectedTerminalClass"}:
            raise ValueError("WATCHSET_FIELDS_INVALID")
        pin, ref = row.get("pin", {}), row.get("receipt", {})
        if not isinstance(pin, dict) or not isinstance(ref, dict):
            raise ValueError("WATCHSET_REFERENCES_INVALID")
        specs.append(dict(chase_id=row.get("id"), run_id=row.get("runId"), ir=row.get("ir"), lane=row.get("lane"),
                          pin_path=pin.get("path", ""), expect_sha=pin.get("sha256", ""),
                          receipt_path=ref.get("path"), receipt_sha=ref.get("sha256"), receipt_sha_path=ref.get("shaPath"),
                          next_exact=row.get("nextExact", "STOP"), delivery_path=row.get("deliveryPath"),
                          expected_terminal_class=row.get("expectedTerminalClass")))
        if not ref.get("path") or not row.get("runId"):
            raise ValueError("WATCHSET_RUN_AND_RECEIPT_REQUIRED")
    ids = [identifier(s["chase_id"]) for s in specs]
    if len(set(ids)) != len(ids):
        raise ValueError("DUPLICATE_WATCH_ID")

    def prepare():
        proposed = [chase.start_chase(**s, _preview=True) for s in specs]
        if not all(p.get("ok") for p in proposed):
            return {"ok": False, "status": "WATCHSET_REJECTED", "watches": proposed}
        if len(set(chase.watch_ids(include_done=True)) | set(ids)) > 256:
            raise ValueError("WATCH_INDEX_LIMIT")
        if not act:
            return {"ok": True, "status": "PREVIEW", "chaseIds": ids, "watches": proposed, "look": True}
        results = [chase.start_chase(**s, _lock_held=True) for s in specs]
        return {"ok": all(r.get("ok") for r in results),
                "status": "REGISTERED_WATCH_ONLY" if all(r.get("ok") for r in results) else "WATCHSET_PARTIAL_BLOCKED",
                "chaseIds": ids, "watches": results, "modelCalls": 0, "dispatches": 0}
    if not act:
        return prepare()
    with state_lock(chase.STATE):
        # Re-read the exact manifest under the writer lock, before any watch write.
        read_bound(path, expected)
        return prepare()


def enroll_delivery(delivery, receipt_path):
    from router.delivery_evidence import typed_confirmed
    if not typed_confirmed(delivery):
        return {"ok": False, "status": "UNCONFIRMED_DELIVERY_NO_ER_WATCH", "dispatches": 0}
    mid, lane = delivery.get("message_id"), delivery.get("to_lane")
    identifier(mid)
    if not str(mid).startswith("IR.") or not lane:
        raise ValueError("NAMED_IR_AND_LANE_REQUIRED")
    identifier(lane)
    run = delivery.get("runId") or delivery.get("run_id") or mid
    identifier(run)
    er = Path(receipt_path).with_name(f"{mid}.execution.json").resolve()
    contract = {"schema": "gbotar0.lean.delivery-watch-contract/1.0", "message_id": mid,
                "lane": lane, "runId": run, "receiptPath": str(er),
                "binding": "RUN_AND_IR" if run != mid else "IR_ONLY", "expectedTerminalClass": "TERMINAL_PASS",
                "conveysNoNewAuthority": True, "deliveryIsNotExecution": True}
    path = chase.STATE / "contracts" / f"{mid}.json"
    with state_lock(chase.STATE):
        if path.is_file():
            if read_json(path) != contract:
                raise ValueError("DELIVERY_WATCH_CONTRACT_CONFLICT")
        else:
            atomic_json(path, contract)
        return chase.start_chase(chase_id=mid, run_id=run, ir=mid, lane=lane,
                                 pin_path=str(path), expect_sha=digest(path), receipt_path=str(er),
                                 delivery_path=str(Path(receipt_path).resolve()), expected_terminal_class="TERMINAL_PASS", _lock_held=True)


def front_run(*, key=None, look=False, clock_stop=False):
    # Observe into a durable, independently acknowledged outbox before advancing
    # the lean cursor. Optional subscription never adds a clock or sends a lane.
    subscription = None
    if not look and not clock_stop:
        from supervisor.coordinator import front_run_subscription
        try:
            subscription = front_run_subscription(chase.HOME, chase)
            if subscription.get("status") in {"PAUSED", "CANCELLED", "BLOCKED", "BACKOFF"}:
                return {"ok": False, "status": "SUPERVISOR_OBSERVATION_HELD", "supervisor": subscription,
                        "speak": False, "events": [], "dispatches": 0, "modelCalls": 0}
        except (OSError, ValueError, sqlite3.Error) as exc:
            return {"ok": False, "status": "SUPERVISOR_OBSERVATION_BLOCKED", "reason": str(exc),
                    "speak": False, "events": [], "dispatches": 0, "modelCalls": 0}
    result = chase.poll_active(persist=not look, clock_stop=clock_stop, chase_ids=[key] if key else None)
    if subscription and subscription.get("status") != "NOT_SUBSCRIBED":
        result["supervisor"] = subscription
    return result


def face_lines(result):
    if "eventDigest" in result:
        events = [result] if result.get("speak") else []
    else:
        events = result.get("events", [])
    lines = []
    for event in events:
        ref = event.get("receipt") or {}
        text = f"{event.get('chaseId')}: {event.get('status')} · {ref.get('path') or event.get('sentence', '')}"
        if ref.get("sha256"):
            text += " · " + ref["sha256"]
        lines.append(" ".join(text.splitlines()))
    return lines


def close_report(*, run_ids=None, db=None):
    from tower.efficiency import report
    if run_ids is None:
        run_ids = sorted({read_json(chase.CHASE_DIR / f"{cid}.json").get("runId", cid)
                          for cid in chase.watch_ids(include_done=True)})
    if len(run_ids) > 256:
        raise ValueError("RUN_LIST_LIMIT")
    reports = []
    for run in run_ids:
        identifier(run)
        try:
            reports.append({"runId": run, "report": report(db or chase.HOME / "state/efficiency/events.sqlite3", run)})
        except (OSError, ValueError, sqlite3.Error) as exc:
            reports.append({"runId": run, "report": {"ok": False, "reason": str(exc), "totalTokens": None}})
    return {"schema": "gbotar0.lean.wave-close/1.0", "look": True, "runs": reports,
            "usageImported": False, "auditsCreated": False, "savingsClaimed": False}
