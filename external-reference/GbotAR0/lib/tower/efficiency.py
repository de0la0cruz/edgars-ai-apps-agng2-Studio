"""Evidence-backed, append-only accounting. Never launches or approves work."""
from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import datetime
from pathlib import Path
from contextlib import contextmanager

from tower.storage import bound_receipt, full_sha, identifier

ROLES = {"relay", "watcher", "executor", "auditor", "direct"}
TOKEN_KEYS = ("inputTokens", "outputTokens", "cachedInputTokens")
USAGE_KEYS = (*TOKEN_KEYS, "startedAt", "endedAt", "retries", "coversEntireRun")


def _canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _time(value):
    if not isinstance(value, str):
        raise ValueError("TIME_REQUIRED")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("TIMEZONE_REQUIRED")
    return parsed


def _proof(ref):
    if not isinstance(ref, dict) or not full_sha(ref.get("sha256")):
        raise ValueError("EXACT_PROOF_REQUIRED")
    p = Path(ref.get("path", ""))
    if not p.is_absolute():
        raise ValueError("ABSOLUTE_PROOF_PATH_REQUIRED")
    with p.open("rb") as stream:
        raw = stream.read(2 * 1024 * 1024 + 1)
    if len(raw) > 2 * 1024 * 1024 or hashlib.sha256(raw).hexdigest() != ref["sha256"]:
        raise ValueError("PROOF_DIGEST_MISMATCH")
    obj = json.loads(raw)
    if not isinstance(obj, dict):
        raise ValueError("PROOF_OBJECT_REQUIRED")
    return obj


def _manifest(event):
    if not full_sha(event.get("workloadSha256")):
        raise ValueError("WORKLOAD_DIGEST_REQUIRED")
    parts = event.get("participants")
    if not isinstance(parts, list) or not parts:
        raise ValueError("PARTICIPANTS_REQUIRED")
    seen = set()
    for p in parts:
        actor = identifier(p.get("actor"))
        if actor in seen or p.get("role") not in ROLES or p.get("entrypoint") not in {"tower", "direct"}:
            raise ValueError("INVALID_PARTICIPANT")
        seen.add(actor)
    goals = event.get("criticalPathItems")
    if not isinstance(goals, list) or not goals or len(set(goals)) != len(goals):
        raise ValueError("CRITICAL_PATH_ITEMS_REQUIRED")
    for goal in goals:
        identifier(goal)


def _validate(event, manifest):
    identifier(event.get("eventId")); identifier(event.get("runId"))
    kind = event.get("kind")
    if kind == "run":
        _manifest(event)
        return
    if manifest is None:
        raise ValueError("RUN_MANIFEST_REQUIRED")
    actor = identifier(event.get("actor"))
    if actor not in {p["actor"] for p in manifest["participants"]}:
        raise ValueError("UNDECLARED_PARTICIPANT")
    if kind == "usage":
        for key in TOKEN_KEYS:
            value = event.get(key)
            if value is not None and (type(value) is not int or value < 0):
                raise ValueError("INVALID_TOKEN_COUNT")
        if event.get("cachedInputTokens") is not None and event.get("inputTokens") is not None:
            if event["cachedInputTokens"] > event["inputTokens"]:
                raise ValueError("CACHED_INPUT_EXCEEDS_INPUT")
        if type(event.get("retries")) is not int or event["retries"] < 0:
            raise ValueError("INVALID_RETRY_COUNT")
        if type(event.get("coversEntireRun")) is not bool:
            raise ValueError("COVERAGE_DECLARATION_REQUIRED")
        if _time(event["endedAt"]) < _time(event["startedAt"]):
            raise ValueError("NEGATIVE_DURATION")
        proof = _proof(event.get("usageProof"))
        if any(proof.get(k) != event.get(k) for k in (*USAGE_KEYS, "runId", "actor")):
            raise ValueError("USAGE_PROOF_FIELDS_MISMATCH")
    elif kind == "completion":
        goal = event.get("criticalPathItemId")
        if goal not in manifest["criticalPathItems"]:
            raise ValueError("UNDECLARED_CRITICAL_PATH_ITEM")
        ref = event.get("receipt")
        _proof(ref)
        proof = bound_receipt(Path(ref["path"]), ref["sha256"], run_id=event["runId"])
        if proof.get("criticalPathItemId") != goal or proof.get("actor") != actor:
            raise ValueError("COMPLETION_SUBJECT_MISMATCH")
        if not full_sha(proof.get("candidateSha256")):
            raise ValueError("CANDIDATE_DIGEST_REQUIRED")
        audit_ref = event.get("audit")
        if audit_ref:
            audit = _proof(audit_ref)
            bound_receipt(Path(audit_ref["path"]), audit_ref["sha256"], run_id=event["runId"])
            auditor = audit.get("auditor")
            if not auditor or auditor == actor or auditor not in {p["actor"] for p in manifest["participants"] if p["role"] == "auditor"}:
                raise ValueError("INDEPENDENT_DECLARED_AUDITOR_REQUIRED")
            if audit.get("receiptSha256") != ref["sha256"] or audit.get("candidateSha256") != proof["candidateSha256"]:
                raise ValueError("AUDIT_CANDIDATE_MISMATCH")
    else:
        raise ValueError("UNKNOWN_EVENT_KIND")


@contextmanager
def _connect(db, write=False):
    if write:
        db.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(db), timeout=10)
        conn.execute("CREATE TABLE IF NOT EXISTS events (event_id TEXT PRIMARY KEY, run_id TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(run_id, kind, subject))")
        conn.commit()
    else:
        conn = sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=10)
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def record(db: Path, event: dict):
    # Validate shape/proof before creating a database where possible.
    identifier(event.get("eventId")); identifier(event.get("runId"))
    payload = _canonical(event)
    previous = events(db, event["runId"])
    manifest = next((e for e in previous if e["kind"] == "run"), None)
    _validate(event, manifest)
    with _connect(db, write=True) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT payload FROM events WHERE event_id=?", (event["eventId"],)).fetchone()
        if row:
            if row[0] != payload:
                raise ValueError("EVENT_ID_CONFLICT")
            return {"ok": True, "reused": True, "eventId": event["eventId"]}
        subject = "run" if event["kind"] == "run" else event.get("criticalPathItemId", event.get("actor"))
        try:
            conn.execute("INSERT INTO events VALUES (?,?,?,?,?)", (event["eventId"], event["runId"], event["kind"], subject, payload))
        except sqlite3.IntegrityError as exc:
            raise ValueError("SUBJECT_ALREADY_RECORDED_USE_NEW_RUN") from exc
    return {"ok": True, "reused": False, "eventId": event["eventId"], "eventSha256": hashlib.sha256(payload.encode()).hexdigest()}


def events(db: Path, run_id: str):
    identifier(run_id)
    if not db.exists():
        return []
    with _connect(db) as conn:
        return [json.loads(r[0]) for r in conn.execute("SELECT payload FROM events WHERE run_id=? ORDER BY rowid", (run_id,))]


def report(db: Path, run_id: str):
    rows = events(db, run_id)
    manifest = next((r for r in rows if r["kind"] == "run"), None)
    if manifest is None:
        return {"ok": False, "reason": "RUN_NOT_RECORDED", "runId": run_id}
    valid, invalid = [], []
    for row in rows:
        try:
            _validate(row, manifest)
            valid.append(row)
        except (ValueError, OSError, TypeError, KeyError) as exc:
            invalid.append({"eventId": row["eventId"], "reason": str(exc)})
    usage = {e["actor"]: e for e in valid if e["kind"] == "usage"}
    missing = [p["actor"] for p in manifest["participants"] if p["actor"] not in usage]
    unknown = [e["actor"] for e in usage.values() if any(e.get(k) is None for k in TOKEN_KEYS) or not e["coversEntireRun"]]
    complete = not missing and not unknown and not invalid
    sums = {k: sum(e.get(k) or 0 for e in usage.values()) for k in TOKEN_KEYS}
    done = [e for e in valid if e["kind"] == "completion"]
    audited = [e for e in done if e.get("audit")]
    elapsed = (max(_time(e["endedAt"]) for e in usage.values()) - min(_time(e["startedAt"]) for e in usage.values())).total_seconds() if usage else None
    known_total = sums["inputTokens"] + sums["outputTokens"]
    return {"ok": True, "schema": "gbotar0.efficiency.report/1.0", "runId": run_id,
            "workloadSha256": manifest["workloadSha256"], "criticalPathItems": manifest["criticalPathItems"],
            "usageCoverageComplete": complete, "missingParticipants": missing, "incompleteParticipants": unknown,
            "invalidEvidence": invalid, "knownTokens": sums, "knownTotalTokens": known_total,
            "totalTokens": known_total if complete else None,
            "retriesKnown": sum(e["retries"] for e in usage.values()),
            "observedElapsedSeconds": elapsed, "elapsedSeconds": elapsed if complete else None,
            "verifiedReceiptCompletions": len(done), "independentlyAuditedCompletions": len(audited),
            "tokensPerAuditedCompletion": known_total / len(audited) if complete and audited else None,
            "participants": [{**p, "usageRecorded": p["actor"] in usage,
                              "tokens": {k: usage.get(p["actor"], {}).get(k) for k in TOKEN_KEYS}}
                             for p in manifest["participants"]],
            "measurementNote": "Imported evidence; not automatic provider billing capture. Cached input is a subset, not added twice. Scoped completion never means GREEN/LIVE."}


def compare(db: Path, baseline: str, candidate: str):
    a, b = report(db, baseline), report(db, candidate)
    reasons = []
    if baseline == candidate:
        reasons.append("DISTINCT_RUNS_REQUIRED")
    if not a.get("ok") or not b.get("ok"):
        reasons.append("RUN_NOT_RECORDED")
    if a.get("workloadSha256") != b.get("workloadSha256") or a.get("criticalPathItems") != b.get("criticalPathItems"):
        reasons.append("WORKLOAD_NOT_MATCHED")
    if not a.get("usageCoverageComplete") or not b.get("usageCoverageComplete"):
        reasons.append("USAGE_COVERAGE_INCOMPLETE")
    for r in (a, b):
        if r.get("independentlyAuditedCompletions") != len(r.get("criticalPathItems") or [None]):
            reasons.append("ALL_DECLARED_COMPLETIONS_MUST_BE_AUDITED")
            break
    return {"ok": not reasons, "baseline": baseline, "candidate": candidate, "reasons": reasons,
            "tokenReductionFraction": (1 - b["totalTokens"] / a["totalTokens"]) if not reasons and a["totalTokens"] else None,
            "elapsedReductionFraction": (1 - b["elapsedSeconds"] / a["elapsedSeconds"]) if not reasons and a["elapsedSeconds"] else None,
            "claim": "Matched-run observation only; no general savings guarantee."}
