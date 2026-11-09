"""Pure M04 context compilation that preserves required intellectual pressure."""

from __future__ import annotations

import hashlib
import json
from typing import Tuple

from .contracts import require_hex64
from .h2_contracts import require_id
from .philosophical_records import ContextPlan


PLAN_DOMAIN = b"agng.context-plan.v1\0"


def compile_context_plan(
    *,
    witness_id: str,
    primary_span_id: str,
    qualification_span_ids: Tuple[str, ...],
    countercontext_span_ids: Tuple[str, ...],
    sibling_span_ids: Tuple[str, ...],
    omitted_levels: Tuple[str, ...],
    max_spans: int,
    token_limit: int,
) -> ContextPlan:
    require_id(witness_id, "witness_id")
    require_hex64(primary_span_id, "primary_span_id")
    if isinstance(max_spans, bool) or not isinstance(max_spans, int) or max_spans <= 0:
        raise ValueError("max_spans must be positive")
    mandatory = []
    for span_id in (primary_span_id,) + qualification_span_ids + countercontext_span_ids:
        require_hex64(span_id, "span_id")
        if span_id not in mandatory:
            mandatory.append(span_id)
    if len(mandatory) > max_spans:
        raise ValueError("bounded context cannot omit qualification or countercontext")
    selected = list(mandatory)
    for span_id in sibling_span_ids:
        require_hex64(span_id, "span_id")
        if span_id not in selected and len(selected) < max_spans:
            selected.append(span_id)
    payload = {
        "countercontext_span_ids": list(countercontext_span_ids),
        "omitted_levels": list(omitted_levels),
        "primary_span_id": primary_span_id,
        "qualification_span_ids": list(qualification_span_ids),
        "selected_span_ids": selected,
        "token_limit": token_limit,
        "witness_id": witness_id,
    }
    plan_id = hashlib.sha256(
        PLAN_DOMAIN + json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    ).hexdigest()
    return ContextPlan(
        plan_id=plan_id,
        witness_id=witness_id,
        primary_span_id=primary_span_id,
        selected_span_ids=tuple(selected),
        qualification_span_ids=qualification_span_ids,
        countercontext_span_ids=countercontext_span_ids,
        omitted_levels=omitted_levels,
        token_limit=token_limit,
    )
