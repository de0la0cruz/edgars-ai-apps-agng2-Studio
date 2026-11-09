# B10 integration acceptance candidate

This v2.6.1 source package is a versioned activation successor to the selected
v2.6.0 B10 operator runtime. It does not modify or supersede the predecessor
before a separate runtime-selection act.

## Defect closed

The selected v2.5.0 operator accepted a truth-neutral status with an empty
answer and zero claims. B10 requires a substantive cited candidate and treats a
justified abstention as a separate explicit terminal. The successor therefore
requires:

- a nonempty, non-canned answer;
- at least one uniquely identified, substantive claim;
- at least one resolved UTF8_BYTE citation per claim;
- exact source path, size, digest and cited-span digest verification;
- measured limitations;
- `sourceLocalOnly: true`, `canonicalTruthClaimed: false`, and the preserved
  `PROPOSED_NOT_CANONICAL_NOT_APPROVED` status.

## Effect-free acceptance coverage

`tests/test_b10_integration_acceptance.py` binds the exact saved B6 results,
B7 source-control records, B8 candidate, designated audit and G0 registration.
It exercises a positive plan/status/resume/result path, an interrupted second
path, identical no-op replay, conflicting replay quarantine, cross-run forgery,
source-span rehashes, one genuine source-explicit argument relationship, root
escape and same-name overwrite rejection, and three new disjoint blind source
probes whose expected span digests are held outside the producer input.

The complete package suite retains the focused B1-B6 custody, isolation,
resource, model-drift, bounded Spark, source-projection, and write-boundary
tests inherited from the selected predecessor.

## Proof boundary

Passing this source package's tests proves an effect-free local integration
candidate. It does not select v2.6.1, run a fresh admitted model workload,
establish blind semantic generalization, activate a sector, claim GREEN/LIVE,
or release Path-1. Those remain separately admitted effects and evidence.
