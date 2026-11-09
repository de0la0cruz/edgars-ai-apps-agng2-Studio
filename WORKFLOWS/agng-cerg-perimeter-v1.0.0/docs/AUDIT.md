# Audit contract and remaining acceptance

No independent auditor was designated or simulated for this implementation.
P2/P3/P4 execution receipts are developer tests, not independent semantic approval.

The 42-case machine/acceptance.json is the original full-program plan; it remains NOT_RUN as a plan.
Do not overwrite it to imply complete live coverage. tests/*.test.mjs covers the implemented offline
subset: parser/schema, policy/identity/expiry, reference integrity, five fixture transformations,
model/status separation, in-memory replay/conflicts/ambiguity, command face, sanitized output,
manifest completeness and zero-write/no-transport fixture behavior.

Explicitly NOT PROVED: provider authentication/redirects/DNS rebinding, real response decompression,
real rate limits/timeouts/spend, cloud deployment/sandbox, durable multiprocess replay/crash recovery,
real vault collision/path races, provider model identity, corpus quality metrics, live core usability,
canary audit, remote cancellation/disable, G0 registration, GREEN or LIVE.

For P5 appoint one independent auditor for one exact candidate, configuration, target, effect scope,
test contract and proof bundle. Audit receipt must pin exact manifest/input/output digests and classify
synthetic/local/provider evidence separately. A changed candidate gets a scoped re-audit; unchanged
candidate must not trigger duplicate semantic audits across roots.

P7 is a distinct composition/isolation audit after selected canaries, not a second copy of each P5 audit.
