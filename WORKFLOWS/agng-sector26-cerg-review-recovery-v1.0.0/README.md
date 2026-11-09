# Exact-parent review recovery 1.0.0

This additive component supports only held parent run
`web-0b78ffd806cf8c7cdc16b8a5b292951a` from qualified runtime 1.3.2.
The original parent remains held. Its rejected audit transport is never admitted
as a successful semantic review.

The exact recorded, schema-valid negative output is used only as explicitly
labelled operator revision feedback. It permits one summary revision. The claim
list, alternative, counterpressure, and every limitation must remain exactly
unchanged. Both the summary text and canonical candidate payload hash must
change before a fresh audit can be dispatched. The original unused revision
budget is verified, and a create-once parent claim and dispatch markers prevent
provider replay after interruption or uncertain completion.

The generator and reviewer implementations, profiles, native completion guards,
model/tool/message/token/network limits and five-claim/five-limitation review
criteria are the unchanged qualified runtime 1.3.2 implementations. A fresh
negative audit or transport error holds this recovery; it cannot trigger another
revision or another audit.

## CLI and qualification

The fixed launcher is `bin/cerg-recover-v1`. It accepts:

- `eligibility --parent-run-id <exact parent>`: cheap metadata eligibility only.
- `run --recovery-id <safe ID> --contract-sha256 <exact contract SHA>`: one
  execution under the same global runtime lock used by normal jobs.
- `status --recovery-id <ID>`: cheap metadata status.
- `verify --recovery-id <ID>` and `result --recovery-id <ID>`: strict final
  reconstruction including source revalidation, same-candidate validation and
  native generation/audit admission. They return artifact references, not bodies.

Execution and affirmative eligibility require the create-once independent
qualification record at
`runtime/studio-review-recovery-v1.0.0/independent-static-review.json`. Its schema
is `cerg-review-recovery-static-review-v1`; `result` must be `PASS`. Its `contract`
must equal the exact contract file reference, its `code` must equal `identity()`,
and its `entrypoint` must equal the launcher reference. The exact installed
backend, dependencies, profiles and parent artifacts are rechecked. There is no
command-line bypass or separate activation override.

## Inheritance and fresh execution

Four original executed stages are displayed as inherited work: `freeze`,
`lenses`, `generate`, `critique`. Their original receipt references are retained;
no child execution receipt is fabricated for them. The original no-op `revise`
and original `validate` receipts are separately verified only as provenance and
unused-budget evidence.

The child executes exactly six fresh stages: `prepare`, `revise`, `validate`,
`audit`, `register`, `complete`. The copied selected evidence and lens result
remain byte-identical and are explicitly labelled inherited. Original raw
generation and review receipts are never copied into new executed stages. New
artifacts live under `GENERATIONS/RLDLOMLAN/review-recovery-v1.0.0/<ID>`.

Every CLI envelope identifies `execution_kind=review_recovery`,
`recovery_version=1.0.0`, `parent_runtime_version=1.3.2`, the exact parent ID and
contract SHA. Inherited and fresh receipt lists use `{stage, receipt}` records.
Only verified completion returns `terminal=CERG_RECOVERY_COMPLETE`,
`verified=true`, `source_revisions_reverified=true`, and
`worker_cleanup_verified=true`. Eligibility/status do not re-scan originals;
heavy source checks occur in execution and result verification.

## Validation

`tests/test_recovery.py` uses synthetic native traces and provider test doubles.
It checks the full CLI path, exact parent metadata, strict native review and
generation admission, payload/summary changes, preservation, qualification,
create-once claims/dispatch, interrupted-stage and negative-audit holds, and
duplicate/alternate-ID replay refusal. It performs no provider calls or corpus
scans. Existing held outputs and every installed backend file remain unchanged.
