"""Explicit Face beats, outside deterministic polling; never authority or dispatch."""
import hashlib
import json
import sys
from pathlib import Path

from lean import chase
from lean.receipts import read_bound
from tower.storage import atomic_json, digest, identifier, read_json, state_lock


def after_holds(expected, *, act=False, measure_fn=None):
    source = chase.HOME / "state/HOLDS.json"
    read_bound(source, expected)
    cursor = chase.STATE / "AFTER_HOLDS.json"
    if not act:
        return {"ok": True, "status": "PREVIEW", "holdsSha256": expected, "look": True, "measureCalls": 0}
    with state_lock(chase.STATE):
        read_bound(source, expected)
        if cursor.is_file() and read_json(cursor).get("holdsSha256") == expected:
            return {"ok": True, "status": "UNCHANGED", "measureCalls": 0, "authorityChanged": False}
        if measure_fn is None:
            # Legacy engine imports sibling modules by their direct names.
            sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "measure"))
            from measure.engine import measure, HOME as measure_home
            if measure_home.resolve() != chase.HOME.resolve():
                raise ValueError("MEASURE_TOWER_HOME_MISMATCH")
            measure_fn = measure
        observation = measure_fn(force=True, read_only=True)
        read_bound(source, expected)  # A racing Owner edit invalidates this frame.
        if observation.get("reuse") is True or not observation.get("measured_at") or not observation.get("digest"):
            raise ValueError("FRESH_MEASURE_REQUIRED")
        key = hashlib.sha256(json.dumps(observation, sort_keys=True).encode()).hexdigest()
        path = chase.STATE / "hold-measures" / f"{expected}.{key}.json"
        atomic_json(path, {"schema": "gbotar0.lean.post-hold-measure/1.0", "holdsPath": str(source),
                           "holdsSha256": expected, "observation": observation, "authorityChanged": False})
        receipt = {"ok": True, "status": "MEASURED_NOT_ADMITTED", "holdsSha256": expected,
                   "receipt": {"path": str(path), "sha256": digest(path)}, "measureCalls": 1, "authorityChanged": False}
        atomic_json(cursor, receipt)
        return receipt


def second_look(wave_id, ids, *, act=False):
    """Propose a single human/Face topology hunt for an explicitly closed wave."""
    identifier(wave_id)
    if not ids or len(ids) > 64 or len(set(ids)) != len(ids):
        raise ValueError("EXPLICIT_WAVE_IDS_REQUIRED")
    matches = []
    for cid in ids:
        result = chase.poll_once(identifier(cid), persist=False)
        if not result.get("ok") or result.get("status") != "DONE":
            raise ValueError("WAVE_NOT_RECEIPT_MATCHED")
        matches.append({"id": cid, "eventDigest": result["eventDigest"]})
    beat = {"schema": "gbotar0.lean.face-second-look/1.0", "waveId": wave_id,
            "matches": matches, "kind": "FACE_ONLY_TOPOLOGY_HUNT", "executed": False,
            "modelCalls": 0, "instruction": "One non-redo topology hunt, then stop. No repeated audit or next-slice execution."}
    if not act:
        return {"ok": True, "status": "PREVIEW", "beat": beat}
    with state_lock(chase.STATE):
        path = chase.STATE / "face-beats" / f"{wave_id}.json"
        if path.exists():
            if read_json(path) != beat:
                raise ValueError("WAVE_BEAT_CONFLICT_NEW_WAVE_REQUIRED")
            return {"ok": True, "status": "ALREADY_PROPOSED", "speak": False}
        atomic_json(path, beat)
        return {"ok": True, "status": "PROPOSED_NOT_EXECUTED", "speak": True,
                "receipt": {"path": str(path), "sha256": digest(path)}, "beat": beat}
