# Offline operations and successor gates

## Precedent before worktree action

Use /Users/edgardelacruz/Desktop/Capp0/bin/capp0 manifest, then
scoped-preflight cerg-perimeter-offline, then precedent for the exact source proposal.
The approved exception is offline-only. Missing global agent catalog files were not recreated.
Capp0's dynamic WORKTREE_SOURCES.md remains on disk but is no longer a static manifest member.

## Command contract

- face: supported commands and explicit disabled effects.
- doctor: package manifest and exact Owner/blueprint refs; does not call or renew core runtime.
- plan --request requests/<name>.json: exact-byte, deterministic offline plan on stdout.
- run --plan plans/<name>.json: recheck manifest, plan, request, fixture, expiry; compute in memory.
- run --plan ... --act: HOLD, exit 3, before any write or transport.
- status / receipt --request-id <id>: NOT_RECORDED_OFFLINE; never synthesize completion.
- disable --integration <name>: already-disabled metadata, no writes. --act is held.

No interactive credentials, generic shell tool, redirect-to-core, automatic approval or fallback model.
The CLI does not write stdout into files itself. Bundled plans are fixtures; future plan persistence
requires its own create-once artifact flow.

## Gate to first canary

Current-boot CERG recovery is independent from this offline package. The previously pinned
activation was observed stale. Do not remint or restart from this SOP.

Before P5.1 select an exact dedicated vault/output path and collision policy; pin exact runtime result
and activation evidence, privacy scope, local-only mode, resource limits, Owner scope and one
independent auditor. Implement the guarded real projection writer as a new slice, then run one bounded
canary. No provider choice is needed merely to continue offline development.

Other P5 adapters each need the exact selected account/deployment/project/Actor/model/data/terms/budget
bindings from machine/decisions.json. Run the applicable live negative tests before enabling effects.
P6 proposals, P7 cross-adapter audit and P9 registration remain later separate predicates.

## Rollback and incidents

All live capabilities are already disabled. To retire this package, stop invoking its entry point;
leave frozen proofs intact. No core rollback, data deletion, validator control or Funnel change.
Preserve modified inputs, report hash conflicts, and reconcile unknown effects before retry.
Do not mint another request ID to bypass uncertainty. Any live successor must append a deny record
before disabling its scoped effect; credential revocation needs its own authorization.
