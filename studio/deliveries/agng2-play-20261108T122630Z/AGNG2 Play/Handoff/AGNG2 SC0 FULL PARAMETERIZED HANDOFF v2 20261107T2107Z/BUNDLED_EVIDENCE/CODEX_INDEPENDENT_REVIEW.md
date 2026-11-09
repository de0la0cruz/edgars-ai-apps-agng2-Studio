# Independent technical review: revised freeze 002

Date: 2026-11-07.
Disposition: ACCEPTABLE AS AN OFFLINE, PARTIALLY IMPLEMENTED CANDIDATE WITH THE PRODUCTION GATE SEALED. NOT PRODUCTION READY, NOT CANONICALLY ADMITTED, NO AUTHENTICATED A0/G0 APPROVAL.

## Exact scope and integrity

Final SOURCE_MANIFEST.json SHA256: 94a79d597bf906542b3936e3799badf21d19f565672f97febad925b8637d0082.
Previous manifest: 5df8513507901bd8f59e4838826757a0d2f42c55aba4e56d9aa80c66e5629412.
Both manifests and all ten source files under each were independently verified. The original source is preserved under history/freeze-001. Initial findings and independent reproduction details are preserved in reviewer-test-freeze-001-review.md. This is one continued technical review of changed bytes, not a second authority audit.

Reviewed all candidate Python code, schema, tests, baseline pins and README. Revised source changes were limited to codex_backend.py, cli_driver.py, tests/test_backend.py and README.md. Copied EffectJournal, prior adapter and schema retain their original pinned hashes. No reviewer edit touched source, provider policy, canonical ledger, original corpus, or runtime configuration.

## Independent results

Initial suite: 18/18 passed after approved sandbox escalation for temporary journals. Initial read-only invocation could not create temporary directories and is not counted as a candidate test failure or pass.
Revised suite: PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -v; 22/22 passed in 0.885 seconds on the selected Mac, exit zero. Manifest verification after that run passed for both freezes.
Tests actually launch only fixed synthetic natural-exit Python children. Real CLI wiring is tested by simultaneously replacing the closed gate and Popen in memory; S26 semantic decoding is mocked. No Codex/provider execution, live event certification, network, credential read, corpus generation, signal or killpg operation was performed. Full repository aggregate checks and original S26 semantic validation were not run.

## Findings resolved in revised bytes

F1, invocation identity: model and a physical DirectoryPin are now included in the request digest. planned_argv rejects a supplied model/cwd differing from the frozen request. Regression tests verify differing model/cwd changes the digest, substitution fails, and directory replacement fails. Resolved for offline integrity binding, not authenticated configuration or host closure.

F2, expiry after journal operations: the driver now rechecks monotonic and wall expiry after reserve/arm/claim and immediately before Popen. Both expiry and forward wall-clock jump regressions reject before mocked launch. Resolved for detected prelaunch expiry. Atomic deadline-to-exec and bounded startup remain unproven.

F3, late capture/decode: the driver now rechecks both clocks after capture/semantic decode before returning. Mock late decoding is rejected while retaining the claim. README correctly limits the claim to detected expiry. Resolved for result acceptance; blocking operations still have no hard time bound.

Pre-freeze overflow concern was also corrected before freeze 001: a bounded raw prefix is retained and incomplete outcomes do not repeat an identical incomplete snapshot. Overflow remains UNKNOWN_EFFECT, never successful output.

## Safety properties supported within this scope

Production entry points and run_codex have unconditional HOLD before inspecting caller-controlled objects. Caller booleans, receipt JSON, identity hashes and bound unit integers cannot open that gate. The dormant driver now connects request/prompt integrity, planned argv, durable reserve/arm/atomic claim, nonblocking stdin and framed stdout/stderr collection, strict Codex event decoding and the original S26 decoder reference. It is meaningful invocation source, not an executable admitted adapter.

The journal consumes one lifetime claim before transport, preserves raw evidence before parsing, and offers no release, reconciliation or duplicate dispatch retry. Competing claims have one winner; incomplete/nonzero/tool/malformed outputs do not produce canonical completion. Final result labels remain offline/noncanonical and reservation_released is false. Local exit is not represented as remote unload.

## Unresolved requirements and restrictions

- Authentic S26 remote successor admission, current custody/task authority, global production journal identity and external reconciliation are absent. Hashes are integrity records, not signatures or trust grants. Local path choice can create another independent fixture journal; this is not production-wide accounting.
- Provider call caps, no hidden retries, enforceable included-only billing or approved spend, and credential custody are absent. Reserving maximum_units against itself is offline bookkeeping, not cost authorization.
- Path pins are checked before pathname launch, not held through an authenticated launch descriptor. File/directory replacement races, mutable cwd contents and host/interpreter/config closure are not solved.
- CLI version is declared rather than live authenticated, argv support/event grammar is not demonstrated on the signed alpha CLI, and read-only/ignore flags do not prove tool/MCP/hook/network confinement. Unsupported event rejection is after the event, not pre-effect prevention.
- Popen, hashing, locks/fsync, capture and decoding can block. Deadline checks are not hard supervision. Active children/process descendants are not forcibly stopped or proven reaped on all failure paths. Actual deadline/cancellation tests requiring signals remain UNVERIFIED; the earlier denied killpg operation was not retried or bypassed.
- The S26 decoder is referenced, not installed/pinned/validated here. Full source revision, citation, lens, semantic and original admission checks remain required. Synthetic fixture prose is not a genuine essay.
- Captured stdout/stderr is private raw evidence, not automatically shareable essay output. Fixtures contain no real sources/secrets. Future live custody must reconcile raw-before-validation with restrictions on source/token logging; no sanitization or disclosure-safety proof is claimed.
- One lifetime claim intentionally cannot deliver multi-run/full-corpus throughput. No 1,100,111-essay completion, source-subset pilot, canonical ledger append, publication, canary, activation or spending authorization follows.

Do not replace or relax the sealed gate on the strength of this review. Further implementation and independently authenticated controls are prerequisites for any live run.
