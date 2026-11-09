# AEN integration

## Compatibility

The active v1 scheduler still recognizes only C0, A0, and G0. The supplied `machine/aen-install-work-package.json` therefore assigns no task or custody to A1 and uses only supported work-order, wave, task, risk, quorum, dependency, and scope fields.

The executive extension is additive:

- `migration/003_owner_mobile_execution.sql` adds delegation, permit, and receipt tables.
- existing `owner_requests`, `owner_authorizations`, `tasks`, `custody_tokens`, `external_gates`, and `ledger_events` remain authoritative inputs;
- the broker appends to the same continuity hash chain;
- MCP continues to create requests only.

## Creating a bound AEN request

C0 first calls `aen_request_external_action`. Its `evidence_json` must include `owner_mobile_binding_sha256`, computed over canonical JSON containing:

```json
{
  "subjectSha256": "<64-hex>",
  "targetScopeSha256": "<64-hex>",
  "gateBundleSha256": "<64-hex>",
  "executionPlanSha256": "<64-hex>",
  "taskId": "<exact task>",
  "idempotencyKey": "idem_<32-hex>",
  "resourceRevision": "<exact revision>",
  "custodyResource": "surface:<surface>:<bounded target>"
}
```

The returned `req_*` must still be PENDING when the broker establishes the permit. A global E4 row is not substituted for this exact request authorization.

The bound `taskId` is the actual G0 external-effect task returned by the scheduler, not the C0 task that opens the phone request. That G0 task must already be `RUNNING`; its exact `EXECUTE` or `CONTROL` token supplies surface custody. C0’s concurrent request-opening task has only the request-spool, Pushover, and AEN-request scopes and cannot claim the G0 surface token.

## Gate bundle

The request captures E1-E7 in canonical order. E1/E2/E3/E5/E6/E7 must be GREEN with evidence digests; E4 must be `PENDING_OWNER_MOBILE`. The ledger head may become an ancestor as the AEN request and mobile decision are recorded, but the captured `(seq, hash)` must remain in the current valid lineage.

## Standing delegation ceremony

After root trust is sealed and the local helper is installed:

```sh
ROOT=/usr/local/libexec/agng-owner-mobile-executive-bridge-v2.0.1
NODE="$ROOT/runtime/node"
CLI="$ROOT/src/cli.mjs"

"$NODE" "$CLI" aen-delegation-candidate \
  --output "$WORKTREE/.agng/state/c0/owner-mobile-bridge/owner/mobile-delegation-candidate.v2.json" \
  --expires '<ISO-UTC>'

env -u AEN_ROOT_ID "$NODE" "$CLI" aen-ratify-mobile-delegation \
  --record '<candidate-path>' \
  --confirm '<exact candidate sha256>'
```

The second command requires an interactive untagged TTY. This is the one desktop authorization ceremony. After terminal `OWNER_MOBILE_DELEGATION_ACTIVE`, per-effect approval occurs on the phone without another desktop decision.

## Revocation

The Owner can close the standing delegation immediately from an interactive untagged TTY:

```sh
env -u AEN_ROOT_ID "$NODE" "$CLI" aen-revoke-mobile-delegation \
  --delegation '<omd_*>' \
  --reason 'Owner-revoked bounded mobile execution window' \
  --confirm '<same-omd_*>'
```

The command signs a revocation record with the existing AEN Owner key, changes the delegation to `REVOKED` by compare-and-swap, and appends an AEN ledger event. A signed phone decision that has not yet been claimed cannot execute after revocation.

## Permit state machine

```text
AUTHORIZED -> CLAIMED -> DISPATCHED -> COMMITTED
                                  \-> KNOWN_NONCOMMIT
                                  \-> UNKNOWN_QUARANTINED
```

The unique AEN request ID, signed decision digest, and idempotency key prevent a second permit. Existing terminal permits are returned idempotently and never dispatched again.

## Status and evidence

The v1 `aen_status` may not yet render the new tables. Until its additive status patch is adopted, authoritative executive state is the verified AEN ledger/table readback produced by root-sealed broker commands plus the appended event chain. Do not falsely promote the old surface-global E4 display. A future MCP presentation change may expose exact permits but must not execute them.
