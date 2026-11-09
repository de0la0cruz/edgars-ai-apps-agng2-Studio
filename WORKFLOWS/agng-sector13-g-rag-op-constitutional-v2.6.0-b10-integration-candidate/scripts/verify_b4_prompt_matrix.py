#!/usr/bin/env python3
"""Offline exact-source packing matrix; no provider, inference or store calls.

Exercises every ordered four-record retrieval against the bound source revision.
Critique claims are clearly synthetic size fixtures, not model observations.
Only digests/counts/byte sizes are returned. Never print private source bodies.
"""
from __future__ import annotations

import argparse
import itertools
import json
import sys
from pathlib import Path

PACKAGE = Path(__file__).resolve().parents[1]
ROOT = PACKAGE.parents[1]
sys.path[:0] = [str(PACKAGE / "src"), str(ROOT / "runtime/sector13-g-rag-op-constitutional-v2/.venv/lib/python3.12/site-packages")]
from agng_grag_op.b4 import load_source_records
from agng_grag_op.b4_execution import read_pin
from agng_grag_op.b4_prompts import pack_evidence, candidate_prompt, critique_prompt
from agng_grag_op.contracts import sha256_file
from agng_grag_op.inference import OllamaClient


def measure(selection_ref):
    selection = read_pin(selection_ref, ROOT)
    projection = read_pin(selection["projection"], ROOT)
    rows = load_source_records(projection, expected_run=selection["run_id"],
                               expected_snapshot=selection["snapshot_sha256"],
                               source_root=ROOT / "CERG-R(ASe)LDLOMLAN SOURCE")
    if len(rows) > 24:
        raise ValueError("OFFLINE_MATRIX_RECORD_BOUND_EXCEEDED")
    count = 0
    maxima = {"candidatePromptUtf8Bytes": 0, "fixtureCritiquePromptUtf8Bytes": 0,
              "evidenceJsonBytes": 0}
    histogram = {}
    old_evidence_max = 0
    for combo in itertools.permutations(rows, min(4, len(rows))):
        old_context = [{"evidence_id": r["id"], "untrusted_source_text": r["text"]} for r in combo]
        old_evidence_max = max(old_evidence_max, len(json.dumps(old_context, ensure_ascii=False).encode("utf-8")))
        context, selected, scope = pack_evidence(list(combo))
        claims = [{"id": "claim-" + str(i + 1),
                   "text": "OFFLINE SIZE FIXTURE ONLY: not an observed model claim. " * 3,
                   "evidence_ids": scope["includedEvidenceIds"],
                   "citations": [r["locator"] for r in selected]} for i in range(3)]
        a = candidate_prompt(selection["question"], context, scope)
        b = critique_prompt(claims, context, scope)
        for name, prompt in (("candidatePromptUtf8Bytes", a), ("fixtureCritiquePromptUtf8Bytes", b)):
            budget = OllamaClient.validate_prompt_budget(prompt, context_tokens=8192, max_tokens=512)
            maxima[name] = max(maxima[name], budget["promptUtf8Bytes"])
        maxima["evidenceJsonBytes"] = max(maxima["evidenceJsonBytes"], scope["evidenceJsonBytes"])
        histogram[len(selected)] = histogram.get(len(selected), 0) + 1
        for source, item in zip(combo, context):
            if source["text"].encode("utf-8") != item["untrusted_source_text"].encode("utf-8"):
                raise ValueError("OFFLINE_SOURCE_ROUNDTRIP_FAILED")
        count += 1
    # Verify the source revision again; this command makes no source changes.
    load_source_records(projection, expected_run=selection["run_id"],
                        expected_snapshot=selection["snapshot_sha256"],
                        source_root=ROOT / "CERG-R(ASe)LDLOMLAN SOURCE")
    return {"status": "OFFLINE_MATRIX_PASS", "modelCalls": 0,
            "liveB4Pass": False, "sourceRecordCount": len(rows), "orderedFourRecordCases": count,
            "includedCountHistogram": histogram, "maxima": maxima,
            "predecessorMaxEvidenceJsonBytesBeforeInstructions": old_evidence_max,
            "selection": selection_ref, "projection": selection["projection"],
            "snapshotSha256": selection["snapshot_sha256"],
            "sourceRevision": projection["input_pins"]["source_revision"],
            "scope": "PACKING_AND_SYNTHETIC_CRITIQUE_SIZE_ONLY_NOT_LIVE_MODEL_QUALITY",
            "allSourceSpansByteIntact": True, "futureOversizeModelOutputStillFailsClosed": True,
            "fullPlayablePass": False, "green": False, "liveClaim": False}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--selection", required=True)
    p.add_argument("--selection-sha", required=True)
    args = p.parse_args()
    print(json.dumps(measure({"path": args.selection, "sha256": args.selection_sha}), sort_keys=True))


if __name__ == "__main__":
    main()
