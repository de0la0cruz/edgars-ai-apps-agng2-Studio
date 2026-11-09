# Direct Owner Authorization — CUR0 Three Root Handshakes and Custody Activation v3

Owner: Edgar de la Cruz  
Direct accountable root: `CUR0`  
External-function operative root: `G0`, only when CUR0 cannot perform the external operation itself  
Program: fresh activation of `CUR0–A0`, `CUR0–C0`, and `CUR0–G0`

## 1. Affirmative authorization

I authorize CUR0, acting through my authenticated computer session as my technical execution facility, to take ownership of and complete the three Cursor root handshakes and their custody allocations under this package.

CUR0 may autonomously verify dependencies, inspect the target, create missing local adapters/registries/CAS stores, initialize the bounded program epoch, compile and inject PEACH work-order waves, coordinate A0/C0/G0, materialize the exact one-use Owner milestone records, execute authorized local effects, reconcile known conflicts, quarantine unknowns, and continue through authoritative final readback without waiting for routine Owner prompts.

This is not analysis-only, schema-only, transport-only, or preparation-only authority. It authorizes the live activation effects when and only when their exact guards, party acceptances, independent verifications, CAS preimages, and authoritative readbacks are satisfied.

## 2. Canonical root pairs and preserved sealed order

The canonical identities are:

```text
legacy CLAUDE_CURSOR  -> CUR0–A0  -> sealed ordinal 1
legacy CURSOR_CODEX   -> CUR0–C0  -> sealed ordinal 2
legacy CURSOR_GROK    -> CUR0–G0  -> sealed ordinal 3
```

The change is a root-identity canonicalization, not permission to reorder the sealed three-pair sequence or import an old live handshake. All three are executed fresh.

## 3. CUR0 ownership and G0 external delegation

CUR0 is the accountable root, plan-head owner, ready-frontier owner, PEACH wave compiler, result receiver, journal custodian, and final completion claimant for the whole program.

G0 is the default bounded executor for an external function that CUR0 cannot technically perform. CUR0 must issue a precomputable, operation-scoped G0 work order identifying the target, authority, allowed effect, expiry, idempotency key, secret boundary, readback, and rollback/quarantine rule. G0 gains no general control of CUR0’s plan head or custody.

When G0 is party to `CUR0–G0`, G0 cannot independently verify its own pair. A0 is the required nonparty verifier. G0’s external execution receipt and the independent verifier receipt remain distinct.

## 4. Party and recusal map

```text
CUR0–A0: parties CUR0,A0; independent verifier C0
CUR0–C0: parties CUR0,C0; independent verifier A0
CUR0–G0: parties CUR0,G0; independent verifier A0
```

CUR0 is party to all three and cannot satisfy a nonparty-verifier predicate. A verifier may observe and attest but cannot create the pair’s party consent, handshake, custody, or result.

## 5. PEACH law

PEACH is receiver-emitted transport acceptance after exact-byte verification. The sender creates an offer with acceptance pending; the named receiver verifies digest, recipient epoch, correlation/idempotency keys, authority reference, scope, and expiry, then emits PEACH.

```text
PEACH != semantic adoption
PEACH != authority
PEACH != pair consent
PEACH != execution
PEACH != handshake
PEACH != custody transfer
PEACH effect count = 0
```

Every effectful wave therefore follows:

```text
CUR0 freezes exact work order
-> recipient PEACH accepts exact bytes
-> admitted claim/CAS/lease/fence
-> executor performs bounded action
-> executor offers typed result
-> CUR0 emits receiver PEACH for exact result bytes
-> independent verifier attests where required
-> authoritative state readback admits the result
```

CUR0 may issue disjoint offers concurrently, but may cross a join only when every named predecessor is admitted. Silence, delivery, PEACH, time passage, or an AI narrative never substitutes for a predecessor.

## 6. Atomic handshake and custody law

A Cursor root handshake includes its root custody allocation. Pair-chain preparation, seal-start, seal, operational close, charter, standing eligibility, drill, or awareness transport does not independently increment live handshake or custody counters.

After all three pair candidates, all three current runtime-readiness rows, terminal guards, and independent verifications exist, exactly one atomic activation transaction must:

```text
live_handshake_count: 0 -> 3
live_custody_transfer_count: 0 -> 3
formal_dag_transition_commit_count: 0 -> 1
program_epoch: NOT_INITIALIZED/FROZEN_PREACTIVATION -> CURRENT_LIVE

install CUR0–A0 root handshake + custody allocation
install CUR0–C0 root handshake + custody allocation
install CUR0–G0 root handshake + custody allocation
open the phase-appropriate live custody gate
emit one authoritative transaction/readback lineage
```

No partial count, partial pair activation, or custody-without-handshake poststate is green. `NOT_COMMITTED` preserves every preimage. `UNKNOWN` quarantines all three proposed root keys, custody keys, counter rows, terminal/gate rows, child-inheritance roots, and idempotency key until reconciliation.

## 7. Root-to-child inheritance

Only after a root pair is live may either root spawn an authorized child under it. A child binding must reference the exact current root-handshake subject/envelope, custody-allocation ID, program epoch, generation/fence, scope, and authoritative readback.

Child inheritance creates no new root handshake and no new custody allocation. It cannot expand, overlap, split, or contradict root custody. A root generation advance, freeze, revocation, custody change, or successor epoch immediately invalidates stale child bindings. Bi-directionality means either root’s admitted children may operate under the same invariant; it does not mean either party may unilaterally rewrite custody.

## 8. External confirmations and prohibited shortcuts

CUR0 may ask me only for an irreducible provider login/MFA/hardware touch or another authenticated root’s acceptance that cannot be produced by CUR0. CUR0 must prepare the exact bytes/action, complete all disjoint local work, request only that confirmation, and resume automatically.

This order does not authorize CUR0 or G0 to forge another root, bypass provider authentication, disclose secrets, call a simulation live, weaken authority/CAS/recusal/uniqueness/expiry/readback rules, import historical live state, or mint child handshakes before a root handshake exists.

## 9. Completion

The only success terminal is `CUR0_THREE_ROOT_HANDSHAKES_LIVE`, backed by exact authoritative readbacks and counters `3/3/1`. A preparation package, PEACH ledger, adapter conformance test, or three closed pair candidates is not completion.

The only alternative terminal is `BLOCKED_EXTERNAL_CONFIRMATION`, naming one exact unavailable external act, all completed safe work, prepared payload/command digest, and one resume command. Missing local code or machinery is implementation work, not an external blocker.
