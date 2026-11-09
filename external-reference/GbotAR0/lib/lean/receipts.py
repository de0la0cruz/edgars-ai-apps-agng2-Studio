"""Exact-path producer evidence adapters. Never probes a host or writes a receipt."""
import hashlib
import json
from pathlib import Path

from tower.storage import full_sha


def read_bound(path, expected=None):
    with Path(path).open("rb") as stream:
        raw = stream.read(2 * 1024 * 1024 + 1)
    if len(raw) > 2 * 1024 * 1024:
        raise ValueError("RECEIPT_SIZE_LIMIT")
    digest = hashlib.sha256(raw).hexdigest()
    if expected is not None and (not full_sha(expected) or digest != expected):
        raise ValueError("RECEIPT_SHA_MISMATCH")
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("RECEIPT_OBJECT_REQUIRED")
    return data, digest


def observe(card, resolve):
    ref = card["receipt"]
    path = resolve(ref["path"])
    result = {"status": "RUNNING", "deliveryStage": "UNMEASURED", "receipt": None}
    delivery = card.get("deliveryPath")
    if delivery and resolve(delivery).is_file():
        data, _ = read_bound(resolve(delivery))
        if data.get("message_id") != card.get("ir") or data.get("to_lane") != card.get("lane"):
            raise ValueError("DELIVERY_SUBJECT_MISMATCH")
        from router.delivery_evidence import typed_confirmed
        typed = typed_confirmed(data)
        result["deliveryStage"] = "TYPED_NOT_EXECUTED" if typed else "SPOOL_OR_PROMPT_MISS"
    if not path.is_file():
        result["receiptStage"] = "ABSENT"
        return result
    expected = ref.get("sha256")
    if ref.get("shaPath"):
        sidecar = resolve(ref["shaPath"])
        if not sidecar.is_file():
            result["receiptStage"] = "SHA_PENDING"
            return result
        if sidecar.stat().st_size > 4096:
            raise ValueError("SIDECAR_SIZE_LIMIT")
        text = sidecar.read_text().strip().split()
        if not text or not full_sha(text[0]):
            raise ValueError("FULL_RECEIPT_SHA_REQUIRED")
        if expected and expected != text[0]:
            raise ValueError("SIDECAR_PIN_CONFLICT")
        expected = text[0]
    data, got = read_bound(path, expected)
    router = data.get("schema") == "gbotar0.execution_receipt/1.0"
    courier = data.get("schema") == "gbotar0.capp0.courier-receipt/1.0"
    run_keys = [data[k] for k in ("runId", "run_id", "chaseId") if k in data]
    if any(v != card["runId"] for v in run_keys):
        raise ValueError("RECEIPT_RUN_MISMATCH")
    if not run_keys and not router:
        raise ValueError("RECEIPT_RUN_REQUIRED")
    if card.get("ir") and data.get("message_id") != card["ir"]:
        raise ValueError("RECEIPT_IR_MISMATCH")
    if card.get("lane") and data.get("lane") != card["lane"]:
        raise ValueError("RECEIPT_LANE_MISMATCH")
    if router and (not card.get("ir") or not card.get("lane")):
        raise ValueError("ROUTER_ER_REQUIRES_IR_AND_LANE")
    status = data.get("lifecycle") or data.get("status")
    result["receiptStage"] = status
    if courier and status == "COMPOSER_STAGED":
        result.update(status="BLOCKED", sentence="COMPOSER_STAGED_NOT_DELIVERED", authorityChanged=False,
                      receipt={"path": str(path), "sha256": got}, semanticEvidenceSha256=got)
        return result
    if status in {"RECEIVED", "EXECUTING", "WAITING", "RUNNING", "PENDING", "COMPOSER_STAGED"}:
        return result
    if status in {"BLOCKED", "TERMINAL_FAIL", "FAIL", "FALSE_PASTE_LANDED"}:
        result.update(status="BLOCKED", sentence=str(data.get("reason") or data.get("note") or status)[:500])
    elif status in {"DONE", "PASS", "TERMINAL_PASS", "success", "VERIFIED_BUBBLE"}:
        if card.get("expectedTerminalClass") and status != card["expectedTerminalClass"]:
            raise ValueError("TERMINAL_CLASS_MISMATCH")
        if status == "VERIFIED_BUBBLE" and (not courier or data.get("verifiedBubble") is not True):
            raise ValueError("COURIER_BUBBLE_PROOF_REQUIRED")
        if router or courier:
            raw_path, expected_proof = data.get("evidence_path"), data.get("evidence_sha")
            if not raw_path or not full_sha(expected_proof):
                raise ValueError("ROUTER_TERMINAL_FULL_EVIDENCE_REQUIRED")
            proof_path = resolve(raw_path)
            # Same bounded read establishes the actual linked bytes and hash.
            with proof_path.open("rb") as stream:
                raw = stream.read(8 * 1024 * 1024 + 1)
            if len(raw) > 8 * 1024 * 1024 or hashlib.sha256(raw).hexdigest() != expected_proof:
                raise ValueError("ROUTER_EVIDENCE_SHA_MISMATCH")
            result["linkedEvidence"] = {"path": str(proof_path), "sha256": expected_proof}
        if courier:
            verification = data.get("verification") or {}
            check, _ = read_bound(resolve(verification.get("path") or ""), verification.get("sha256") or "")
            from tower.storage import digest
            if (check.get("verifiedBubble") is not True or not full_sha(check.get("shotSha256"))
                    or digest(resolve(check.get("shot") or "")) != check["shotSha256"]):
                raise ValueError("COURIER_VERIFICATION_DRIFT")
        result.update(status="DONE", sentence="WATCH_RECEIPT_VERIFIED_NOT_PRODUCT_GREEN")
        if courier:
            result["sentence"] = "COURIER_BUBBLE_VERIFIED_NOT_CAPP0_EXECUTION"
    else:
        raise ValueError("UNRECOGNIZED_RECEIPT_STATUS")
    result["receipt"] = {"path": str(path), "sha256": got}
    result["authorityChanged"] = False
    result["evidenceClass"] = data.get("evidenceClass") or data.get("evidence_class")
    # Router 'at' is receipt emission metadata, not a new execution. Keep exact
    # readback SHA in receipt, but do not wake again for that timestamp alone.
    identity = {k: data.get(k) for k in ("schema", "message_id", "lane", "lifecycle", "evidence_path", "evidence_sha", "reason", "note")}
    result["semanticEvidenceSha256"] = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest() if router else got
    return result
