"""Body-match LOOK gate. No BODY_MATCH_REQUIRED + pins → IDLE."""
from __future__ import annotations

from typing import Any

PINS = ("bodyClass", "workflowPackageId", "workflowManifestSha256", "successorClaim")


def elicit_body_match(claim: dict[str, Any] | None) -> dict[str, Any]:
    data = claim if isinstance(claim, dict) else {}
    tags = [str(t) for t in (data.get("tags") or [])]
    pins = data.get("pins") if isinstance(data.get("pins"), dict) else {}
    required = "BODY_MATCH_REQUIRED" in tags
    have = [k for k in PINS if pins.get(k)]
    ok = required and len(have) == len(PINS)
    return {
        "schema": "gbotar0.aide-elicit/1.0",
        "green": False,
        "elicit": ok,
        "else": "IDLE",
        "tag": required,
        "pins": have,
        "missing": [k for k in PINS if k not in have],
        "filenameSuccessorElicits": False,
    }
