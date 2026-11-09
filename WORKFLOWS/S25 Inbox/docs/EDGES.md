# Constitutional edges

Status: `COSMOS_IL_PROJECTION_ORCHESTRATION_LAYER_NOT_GREEN`

COSMOS-IL is a **causal projection over the existing inboxes**, not a new sovereign message bus. Shared messages are globally observable. Processing rights stay lane-local. Only admitted critical-map state can unlock work.

Structures stolen from iCloud `cosmos-inbox-protocol` and `agng-inbox-symphony-v1.0.0`, namespaced `agng.cosmos-il.*`. Those originals are not rewritten. Path-1 is not started. No ed25519 AEN signing is added here.

## 1. UNKNOWN-effect quarantine

Known link types: `successor` · `unlocks` · `dependent` · `predicate` · `gate` · `barrier` · `attest` · `correlated`.  
`correlated` is known and produces **no unlock**.

Known ops: `unlock` · `satisfy_predicate` · `request_attestation` · `lift_barrier` · `emit_capsule` · `wait`.

An unknown type or op quarantines the message: `state: quarantined`, `compile_ready: false`, empty `effects_on_process`, `ERR_UNKNOWN_EFFECT`. No UNLOCK. No dispatchable capsule. Owner may return `quarantined → processing` after correction.

`compileEffects` still returns the known-effect array. `compileEffectsOrQuarantine` is the process path.

## 2. One-shot capsule permits

Schema `agng.cosmos-il.capsule-permit.v1`. Mint at emit. Consume on `processCapsule` when a ledger is passed. Replay of a consumed permit is `ERR_PERMIT_CONSUMED`. A permit cannot be reused across performatives (`UNLOCK` vs `HANDOFF`). `input_sha256` must match the capsule identity digest or the result is `ERR_PERMIT_INPUT`.

This is a consumption token, not AEN authority. No ed25519 in this overlay.

## 3. Strict input parsing

`JSON.parse` only. Reject `__proto__` / `constructor` / `prototype`, unknown keys, missing required keys, and trim-unstable strings. Error token: `ERR_STRICT_PARSE`. CLI `dispatch-check` and `project` use this parser. Canonical byte-equality is **not** required on CLI argv; S11 already does that on its own envelopes.

## 4. Host-local vs Mini↔Air delivery

| Plane | Tools | COSMOS-IL may |
|---|---|---|
| Host-local (this Mini) | `dev-notify` / allowlisted `dev send` / `agng-sector9` | land attention on this host |
| Mini↔Air | existing `agng-sector11` only | hand the envelope to S11; never open SSH |

Inventing `cosmos-il-ssh` or a COSMOS bus is `ERR_FOURTH_BUS`. Using notify to reach Air, or using S11 as the intra-Mini plane, is `ERR_DELIVERY_PLANE`. An S11 receipt does not establish AEN authority or semantic success. Host-local notify does not cross to Air.

## Unlock rule

Only an admitted graph change plus a compile-ready, lane-addressed capsule unlocks work. Quarantine, restricted presence, visibility, and S11 delivery receipts cannot unlock.
