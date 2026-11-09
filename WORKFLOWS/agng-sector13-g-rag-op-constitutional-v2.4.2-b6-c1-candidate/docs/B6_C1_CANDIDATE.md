# B6 saved-result hardening candidate — not selected

Successor of v2.4.1, preserving the selected predecessor. This is a bounded
code contribution to C0's B6 work, not a completed B6 dispatch/resume successor.

Changes: native validation of saved and resumed result bytes; an exact five-lens
assignment set bound to supplied frozen state; immutable duplicate reduction;
revalidation before remainder; assignment construction reports PREPARED, never
DISPATCHED. Conflicting evidence raises before reduction, retaining the earlier
checkpoint value; durable quarantine journaling is not implemented here.

Remaining C0 obligations before selection/execution: authenticate frozen state
against the run-plan role-map and artifact bindings; obtain current eligible A1
route and separate producer admission; implement append-only transport/effect
reconciliation (unknown delivery must not resend); bind checkpoint/resume through
the C0 runtime; collect five real same-run results. This candidate does not supply
a transport adapter or establish route freshness. Historical producer deadlines
are compared as bindings, not interpreted as current execution authority.

Offline fixture test success is not actual producer execution, B6 completion,
GREEN, LIVE, custody consumption, or permission to replay B4. No selected wrapper,
source archive, registry, canon, or live checkpoint is changed.
