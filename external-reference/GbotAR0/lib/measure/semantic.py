"""Evidence delta identity is independent of the sampling/rendering clock."""
from __future__ import annotations

import hashlib
import json
from copy import deepcopy

_OBSERVATION_FIELDS = frozenset({
    "measured_at", "source_measure_digest", "reuse", "age_s", "digest",
    "observation_digest", "digest_schema",
})


def semantic_value(value):
    # Schema-aware removal: a digest/time INSIDE source evidence is semantic.
    obj = deepcopy(value)
    if not isinstance(obj, dict):
        return obj
    for key in _OBSERVATION_FIELDS:
        obj.pop(key, None)
    for row in obj.get("rows") or []:
        row.pop("measured_at", None)
        row.pop("source_measure_digest", None)
        for predicate in row.get("predicates") or []:
            predicate.pop("measured_at", None)
    return obj


def _hash(value) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"),
                                     allow_nan=False, default=str).encode()).hexdigest()


def finalize_measure(payload: dict) -> dict:
    # Do not strip expiry/issuance times or timestamps inside source evidence:
    # those can change admissibility. Only known observation metadata is omitted.
    payload["digest"] = _hash(semantic_value(payload))
    payload["digest_schema"] = "gbotar0.measure.semantic/1.0"
    for row in payload.get("rows") or []:
        row["source_measure_digest"] = payload["digest"]
    payload["observation_digest"] = _hash({k: v for k, v in payload.items() if k != "observation_digest"})
    return payload
