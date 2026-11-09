# Constitutional addendum

## 1. Status and precedence

This is an additive successor contract for `AEN-TRIAD/1.0.0`. Before
activation it is a candidate. After fresh Owner ratification of its exact
manifest digest and a sealed triad adoption receipt, it governs conflicts at
the custody/effect layer. Unaffected v1.0 rules continue unchanged.

Neither the document nor an agent may declare itself active. Activation is a
ledger fact in a successor epoch.

## 2. Governing law

```text
Executable truth = authorized reachability
                 + current exclusive custody
                 + factual prerequisites
                 + fenced transition
                 + exact artifact identity
                 + effect evidence
                 + archival continuity
```

Corollaries:

- No edge, no authority.
- No readback, no established external effect.
- Unknown effect, continued quarantine.
- No reachable typed terminal, no executable work order.
- A role, provider name, or message does not create custody.

## 3. Non-replacement invariants

1. `standing eligibility != active pen`
2. `role != mutation authority`
3. `read access != write authority`
4. `transport != execution`
5. `delivery != workflow receipt`
6. `ACK != work started`
7. `source complete != joined candidate verified`
8. `candidate != canonical release`
9. `reachable != usable`
10. `deploy invocation != production readback`
11. `transaction hash != Cosmos commitment`
12. `silence or timeout != known noncommit`
13. `endpoint addressability != roothood`
14. `provider credit/account state != release authority`
15. `one generated parable != architecture custody`
16. `map != current state unless compiled from admissible evidence`

## 4. Offices and endpoints

C0, A0, and G0 are co-equal accountable roots. Their capacities and current
tasks may differ without creating constitutional hierarchy. Agentastic is the
host/control surface. A child endpoint acts under one accountable root and a
sealed delegation whose operations and resources are a subset of its parent.

```text
Scope(child) subset-of Scope(parent root)
```

A child may narrow authority. It cannot mint root authority, enlarge a scope,
or validate its own parent relation.

## 5. Custody token anatomy

Every active pen binds:

- accountable root and concrete endpoint;
- arm, workflow, work order, wave, lane, and task;
- exact resource and operation;
- standing eligibility record;
- resource epoch and expected revision;
- unique fence and bounded lease;
- root capacity class and admitted slot;
- factual prerequisite set;
- terminal profile and release/quarantine rule.

The claim transaction must atomically verify the resource revision, absence of
an incompatible pen, current root capacity, current epoch, current delegation,
and eligibility. Success increments the resource revision and returns the
fence. A fence is never predicted before commit.

Lease expiry invalidates further mutation. It does not prove that an external
effect did not occur and does not clear an `UNKNOWN` reservation.

A pen closes successfully only with a typed terminal receipt bound to the same
task, resource epoch, fence, artifact/effect, and observed poststate. Recusal or
revocation may immediately invalidate the actor, but it cannot relabel partial
work as complete or release an unresolved external-effect reservation. This is
the guard against both premature closeout and accidental permanent custody.

## 6. Two CAS systems

Transactional compare-and-swap protects who may change mutable state. Content
addressing protects which exact bytes are under discussion. Neither replaces
the other.

```text
transition identity = root + endpoint + resource epoch + expected revision
artifact identity   = sha256(exact bytes)
```

An artifact name, branch, URL, or database row ID is not a content identity.
Every candidate admitted across a join carries a cryptographic digest,
provenance, producer, declared inputs, and verification evidence.

## 7. Work rhizome and causal seams

Independent work orders proceed concurrently. Waves inside one order are
serial causal seams. Tasks inside the active wave are parallel by default and
serialize only for declared dependencies, incompatible custody, exhausted
capacity, or a required join.

Every work order must preserve at least one reachable typed terminal. A route
may be amended when a prerequisite is unavailable only through a safe-homotopy
record proving that accountable office, forbidden boundaries, effect class,
evidence predicates, and terminal meaning remain unchanged.

## 8. Three-stage Owner authority

Owner authority is causal rather than blanket:

1. **Intent ratification** admits a bounded objective and policy.
2. **Candidate seal** admits exact bytes/provenance after they exist.
3. **Effect permit** authorizes one exact effect on one exact target.

Earlier authorization cannot ratify unknown future bytes. Product runtime may
automatically issue one-shot data-operation capabilities only inside a
previously Owner-ratified policy enforced by authentication, RLS, grants,
idempotency, and quotas. It may not issue production control-plane or Cosmos
authority.

## 9. Typed effect truth

An attempted external effect has exactly one epistemic state:

- `NOT_ATTEMPTED`
- `ATTEMPTING`
- `KNOWN_NONCOMMIT`
- `COMMITTED`
- `UNKNOWN`
- `RECONCILING`

`UNKNOWN` is a positive state. It blocks retry, releases no resource, and
requires independent reconciliation. A new attempt after `KNOWN_NONCOMMIT`
uses a successor claim and a fresh one-shot permit.

## 10. Conjunctive terminals

A terminal is computed from named requirements. It is GREEN only when every
required predicate has current, scope-matching, artifact-matching,
epoch-matching evidence; all required independent verifiers are valid; and no
unknown effect or unresolved core row remains.

Task PEACH proves exact-byte receipt. It does not prove the semantic outcome.
Triad W5–W8 GREEN proves bridge continuity. It does not prove Arm A usability,
Netlify production, Supabase policy correctness, or Cosmos commitment.

## 11. Archive and successor law

Receipts, artifact digests, epochs, failed attempts, superseded authority, and
quarantines are retained. Future admission consumes those facts as guards.
Correction creates a successor state; it does not rewrite history.

The live map is compiled from the latest admissible receipt per subject under
epoch ordering and supersession rules. Older claims remain provenance but do
not regain current authority.
