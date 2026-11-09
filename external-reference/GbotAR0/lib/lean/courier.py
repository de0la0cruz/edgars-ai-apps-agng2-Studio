"""Persist a Capp0 transport result and enroll it as a peer receipt watch."""
from pathlib import Path

from lean import chase
from lean.receipts import read_bound
from tower.storage import atomic_json, digest, full_sha, identifier, read_json, state_lock


def record_courier(data):
    source = Path(data["file"])
    if not full_sha(data.get("fileSha256")) or digest(source) != data["fileSha256"]:
        raise ValueError("COURIER_SOURCE_DRIFT")
    proof = Path(data["receipt"])
    if not full_sha(data.get("receiptSha256")) or digest(proof) != data["receiptSha256"]:
        raise ValueError("COURIER_TRANSPORT_RECEIPT_DRIFT")
    cid = identifier("Capp0." + data["receiptSha256"])
    status = data.get("lifecycle")
    if status not in {"VERIFIED_BUBBLE", "FALSE_PASTE_LANDED", "COMPOSER_STAGED"}:
        raise ValueError("COURIER_CLASS_INVALID")
    verify_ref = None
    if status == "VERIFIED_BUBBLE":
        verify, sha = read_bound(data.get("verifyReceipt") or "")
        if (verify.get("schema") != "gbotar0.capp0.verify/1.0" or verify.get("verifiedBubble") is not True
                or verify.get("needle") != data.get("needle") or verify.get("shot") != data.get("shot")
                or not full_sha(verify.get("shotSha256")) or digest(Path(verify["shot"])) != verify["shotSha256"]):
            raise ValueError("EXACT_COURIER_VERIFICATION_REQUIRED")
        verify_ref = {"path": data["verifyReceipt"], "sha256": sha}
    receipt = {"schema": "gbotar0.capp0.courier-receipt/1.0", "runId": cid, "lane": "Capp0",
               "lifecycle": status, "verifiedBubble": status == "VERIFIED_BUBBLE",
               "source": {"path": str(source), "sha256": data["fileSha256"]},
               "evidence_path": str(proof), "evidence_sha": data["receiptSha256"], "verification": verify_ref,
               "executionProved": False, "authorityChanged": False, "conversation": data.get("conversation")}
    path = chase.STATE / "courier" / f"{cid}.json"
    with state_lock(chase.STATE):
        if path.exists() and read_json(path) != receipt:
            raise ValueError("COURIER_RECEIPT_CONFLICT")
        if not path.exists():
            atomic_json(path, receipt)
        watch = chase.start_chase(chase_id=cid, run_id=cid, lane="Capp0", pin_path=str(source),
                                  expect_sha=data["fileSha256"], receipt_path=str(path), receipt_sha=digest(path),
                                  expected_terminal_class="VERIFIED_BUBBLE", _lock_held=True)
    return {"receipt": {"path": str(path), "sha256": digest(path)}, "watch": watch, "doNotResend": True}
