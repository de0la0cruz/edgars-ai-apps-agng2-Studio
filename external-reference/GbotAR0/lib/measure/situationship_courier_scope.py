"""Owner-approved exact courier scopes; never runtime or Gate4 admission.

Pinned local consent is a transcript record, not a cryptographic Owner stamp.
No caller-supplied policy file, wildcard, lane-wide exemption or retry flag.
"""
from datetime import datetime, timezone
from pathlib import Path

from ir_capsule import core

CONSENT = "state/owner/SITUATIONSHIP_COURIER_CONSENT.20261011.v1.json"
CONSENT_SHA = "02727ff8440453c2c444af941e1c1d11477373e1c73798e15d29e25b16200184"
MIDS = {
    "IR.G0.20261011T142814Z.SITUATIONSHIP_ADMISSION": "G0",
    "IR.A0.20261011T142814Z.SITUATIONSHIP_AUDIT_DESIGNATION": "A0",
}
FOLLOWUP_CONSENT = "state/owner/SITUATIONSHIP_SOURCE_RECEIPT_COURIER_CONSENT.20261011.v1.json"
FOLLOWUP_CONSENT_SHA = "5388649504b8161bddad51e873b58f25d72431e5e2c6b932cf66dfa56a238b43"
FOLLOWUP_MIDS = {
    "IR.A0.20261011T171706Z.SITUATIONSHIP_SOURCE_RECEIPT": "A0",
    "IR.G0.20261011T171706Z.SITUATIONSHIP_SOURCE_RECEIPT": "G0",
}


def applies(lane, message_id):
    return (message_id in MIDS and MIDS[message_id] == lane
            or message_id in FOLLOWUP_MIDS and FOLLOWUP_MIDS[message_id] == lane)


def need(value, reason):
    if not value:
        raise ValueError(reason)


def validate(binding, lane, message_id, *, home, now=None):
    """Read-only proof. Existing atomic tty claim supplies single-attempt control."""
    need(applies(lane, message_id), "EXACT_COURIER_TARGET_REQUIRED")
    home = Path(home).resolve()
    consent_path, expected_sha = ((FOLLOWUP_CONSENT, FOLLOWUP_CONSENT_SHA)
                                 if message_id in FOLLOWUP_MIDS else (CONSENT, CONSENT_SHA))
    path = core.safe_path(home, consent_path)
    raw = core.read_file(path, 16384)
    need(core.sha(raw) == expected_sha, "COURIER_CONSENT_DRIFT")
    consent = core.decode(raw)
    now = now or datetime.now(timezone.utc)
    need(core.utc(consent["issuedAtUtc"]) <= now < core.utc(consent["expiresAtUtc"]),
         "COURIER_SCOPE_OUTSIDE_WINDOW")
    origin = core.bindings(home)
    need(all(consent[k] == origin[k] for k in origin), "COURIER_HOST_OR_BIND_DRIFT")
    item = next(x for x in consent["messages"] if x["messageId"] == message_id)
    need(item["lane"] == lane, "COURIER_LANE_MISMATCH")
    expected_path = core.safe_path(home, f"state/ir/capsules/{item['capsuleSha256']}.json")
    need(isinstance(binding, dict) and binding.get("path") == str(expected_path)
         and binding.get("sha256") == item["capsuleSha256"]
         and binding.get("outgoingSha256") == item["cardSha256"]
         and binding.get("context") is None and binding.get("fanWindow") is None,
         "COURIER_BINDING_MISMATCH")
    from ir_capsule.transport import prepare
    fresh = prepare(str(expected_path), item["capsuleSha256"], lane, home=home)
    need(fresh["binding"] == binding and fresh["messageId"] == message_id
         and core.sha(fresh["text"].encode()) == item["cardSha256"],
         "COURIER_CARD_OR_REFERENCE_DRIFT")
    for rel in (f"state/ir/sends/{message_id}.tty-claim.json",
                f"state/router/receipts/{message_id}.execution.json"):
        need(not core.safe_path(home, rel).exists(), "COURIER_PRIOR_EFFECT_NO_REPLAY")
    # A spool is the first half of the same delivery, not another typed attempt.
    claim = core.safe_path(home, f"state/ir/sends/{message_id}.claim.json")
    delivery = core.safe_path(home, f"state/router/receipts/{message_id}.delivery.json")
    if claim.exists():
        saved = core.decode(core.read_file(claim))
        need(saved.get("messageId") == message_id and saved.get("capsule") == binding,
             "COURIER_SEND_CLAIM_MISMATCH")
    if delivery.exists():
        saved = core.decode(core.read_file(delivery))
        need(claim.exists() and saved.get("message_id") == message_id
             and saved.get("irCapsule") == binding and saved.get("lifecycle") == "SPOOL_ONLY"
             and not saved.get("cli_confirmed") and not saved.get("tty_typed"),
             "COURIER_DELIVERY_REQUIRES_RECONCILIATION")
    return {"consentPath": str(path), "consentSha256": expected_sha,
            "messageId": message_id, "capsuleSha256": item["capsuleSha256"],
            "cardSha256": item["cardSha256"], "gate4Satisfied": False,
            "receiptDebtWaived": False, "executionProven": False}
