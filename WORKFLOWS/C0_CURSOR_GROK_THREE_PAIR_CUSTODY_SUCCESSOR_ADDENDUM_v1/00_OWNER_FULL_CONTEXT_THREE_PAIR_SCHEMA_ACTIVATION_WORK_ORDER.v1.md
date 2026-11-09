# Owner full-context three-pair schema activation work order

**Work-order status:** `NONAUTHORITATIVE_EXECUTION_WORK_ORDER_SOURCE`  
**Author and program principal:** the direct Owner  
**Co-author and schema compiler:** C0 / Codex  
**Permitted acting Main Operative Root:** Cursor, Grok, Codex, or Claude, but only after exact current identity, role, runtime, authority, lease, and recusal checks  
**Required pair order:** `CLAUDE_CURSOR -> CURSOR_CODEX -> CURSOR_GROK`

## 0. Purpose and authority boundary

This is the first-read execution work order for the complete three-pair successor package. It consolidates the work beginning with the Owner's requested Cursor/Claude, Cursor/Grok, and Cursor/Codex critical path through the final schema and recovery closure.

This file is an orchestration source, not a live receipt, schema-admission event, credential, pen, custody grant, terminal, or external-effect authority. It does not add a sixty-ninth live class. The live class closure remains exactly 68 classes: 41 specialized successor schemas, 14 identity-admitted support schemas, and 13 successor-only schemas.

The acting Main Operative Root must not infer authority from possession of these bytes. It may activate the design only by producing and consuming the exact authenticated records, admitted schemas, current authority rows, CAS results, poststates, expiries, and authoritative readbacks required below.

## 1. Mandatory read and verification order

Read and bind these sources in order:

1. this work order;
2. its machine-readable counterpart, `work_order/FULL_CONTEXT_THREE_PAIR_SCHEMA_ACTIVATION_WORK_ORDER.v1.json`;
3. `00_OWNER_Comprehensive_Three_Pair_Ratification_and_Execution_Addendum.v1.md`;
4. `C0_Cursor_Grok_Third_Handshake_and_Three_Pair_Custody_Successor.v1.md`;
5. `Base_Two_Pair_Import_and_Delta_Coverage_Matrix.v1.md`;
6. `Current_Cursor_Grok_Integration_Notes.v1.md`;
7. `README.md`;
8. `base/SEALED_TWO_PAIR_BASE_IMPORT_MANIFEST.v1.json`;
9. `schemas/THREE_PAIR_SCHEMA_SPECIALIZATION_MAP.v1.json`;
10. every local template under `templates/`;
11. `PACKAGE_MANIFEST.v1.json`, `PACKAGE_MANIFEST.v1.json.sha256`, every required detached source checksum sidecar, and the sibling deterministic archive `C0_CURSOR_GROK_THREE_PAIR_CUSTODY_SUCCESSOR_ADDENDUM_v1.tar.gz` plus its `.sha256` sidecar.

Before using any semantic content, verify every final package digest, the deterministic archive digest, and the following immutable sealed-base anchors:

```text
base package manifest  7a7d8197f9f6cbb477286ad2d7bf2a0d3c6e3184e4c4d81e4a893406e957bb20
base payload aggregate d979c5e62fd302efc230c3a4c1b92a954781dc0f8f67ddf2af98df9f73eeb630
base archive            6b9701bf43d1714a1a69b01a2c0c905d02f5debb3d089173b0b6cd87ea7b3d0c
base source inventory   5211028af1cbff833d6b69c84580d22276353f83dbf6acd9934e3b07d9575f14
base template inventory 5768385c0a6bf3c47594fb474410b2bca64f939347a83cef235d5e42115acb5f
```

A mismatch is fail-closed. Do not repair, reinterpret, or repack the sealed base.

The final manifest payload inventory contains exactly 27 frozen sources—six Markdown and 21 JSON, including exactly 18 local templates—plus seven detached source sidecars, for 34 payload entries. The seven sidecars cover the six Markdown sources and the machine work-order JSON. The manifest excludes itself, its own sidecar, and the external archive/sidecar from its payload aggregate. Aggregate input is the UTF-8 sequence of lexically path-sorted lines `lowercase_sha256`, two ASCII spaces, decimal byte count, two ASCII spaces, package-relative path, and LF. Every detached sidecar is exactly one lowercase SHA-256, two ASCII spaces, the target's same-directory basename only, and one terminal LF.

The archive contains the complete frozen package directory including the manifest and manifest sidecar, but never contains itself. Symlink and hardlink-alias counts are zero; regular files normalize to mode `0644` and directories to `0755`. From the package parent, the exact reproducible recipe is:

```sh
tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner --format=gnu --mode='u+rwX,go+rX,go-w' -cf - C0_CURSOR_GROK_THREE_PAIR_CUSTODY_SUCCESSOR_ADDENDUM_v1 | gzip -n -9 > C0_CURSOR_GROK_THREE_PAIR_CUSTODY_SUCCESSOR_ADDENDUM_v1.tar.gz
```

Semantic use is forbidden until every manifest entry, sidecar, archive digest, and sealed-base anchor recomputes exactly.

## 2. Acting-root declaration

Before execution, the acting Main Operative Root must emit a nonauthority execution declaration containing:

- its exact principal and root ID;
- native session, thread, terminal, conversation, or agent-run identity;
- runtime generation and fence;
- actual model, route, version, profile, rules, hooks, plugins, MCP, worktree, and source tuple;
- current authority-role guard and control-plane leaf;
- the work-order and package digests it read;
- whether it is a party, evidence author, issuer, broker, controller, or proposed verifier for each pair;
- every resulting recusal;
- the exact first incomplete DAG node it proposes to execute.

The declaration grants nothing. It prevents silent identity substitution and makes the handoff reproducible.

The direct Owner is the author and authority principal. C0 is a co-author/compiler only. C0 cannot self-ratify, issue an Owner milestone order, or verify `CURSOR_CODEX`. A party may produce its permitted pair evidence but cannot act as the recused verifier of that same pair.

## 3. Immutable architecture decision

Do not append `CURSOR_GROK` to the sealed two-pair v1 program. The sealed v1 package fixes two pairs and forbids later parties. The only admissible architecture is a distinct direct-Owner successor program epoch with fresh program, root, gate, policy, authority, role, registry, nonce, session, lease, fence, readiness, and terminal identities.

The old package is immutable law and historical evidence only. No old live charter, readiness row, standing row, session, lease, nonce, fence, authority, gate, or terminal becomes current v2 authority.

The successor sequence is exact:

```text
CLAUDE_CURSOR
  -> CURSOR_CODEX
  -> CURSOR_GROK
  -> THREE_PAIR_BOUNDED_CUSTODY_TERMINAL
  -> CURSOR_GROK_CUSTODY_SHARE_ADMISSION_RECEIPT
  -> scoped live resource/failover leases
```

Cursor retains a maximum of two capacity-reserving sessions, two workflow slots, and one active canonical pair writer. Grok receives a fixed two-slot roster and at most one `CURSOR_GROK` pair writer. This work order creates no third Cursor pen or session.

## 4. Exact schema closure

Materialize and independently validate exactly:

- 41 classes from `schema_specializations`;
- 14 classes from `identity_admitted_support_schema_sources`;
- 13 classes from `new_successor_only_document_classes`.

The three sets must be pairwise disjoint and their exact union must equal the admitted 68-class set. The five bootstrap classes are members of that final set, not extra classes:

```text
AUTHENTICATED_RECORD_ENVELOPE
THREE_PAIR_NONAUTHOR_VERIFY_RECEIPT
OWNER_COMPREHENSIVE_THREE_PAIR_RATIFICATION_RECEIPT
OWNER_THREE_PAIR_PROGRAM_EPOCH_SUCCESSOR_INTENT
THREE_PAIR_SCHEMA_SPECIALIZATION_ADMISSION_RECEIPT
```

For each materialized schema:

- use the content-addressed base template named by the map;
- apply every exact semantic replacement, prohibition, and successor requirement;
- set `additionalProperties: false` recursively;
- resolve every conditional branch and field-applicability rule;
- permit no duplicate class, alias, wildcard substitution, unresolved ambiguity, or inherited two-pair live authority;
- bind the exact Owner class-to-issuer-role-and-operation map;
- require every stateful verdict to agree exhaustively with its exact CAS result, authoritative poststate or retained preimage, reservation set, and readback;
- independently validate the materialized schema digest before admission.

Template bytes and schema admission do not authorize record issuance. Each record also requires the exact current issuer, operation, program epoch, authority guard, control-plane state, expiry, and registry CAS specified by the Owner maps.

## 4A. Critical operation and guard matrix excerpt

This table surfaces the highest-risk authority-changing rows from the direct-Owner compiled 41-class and unique 13-class operation/issuer maps. It is an excerpt, not a substitute or complete duplicate. Every omitted row is resolved only from the exact admitted Owner map, current policy, current authority-role guard, and compiled receipt schema; no inference from this excerpt is allowed. The acting root must stop if a discriminant pointer, top-level operation, latch-prestate mode, phase branch, canonical guard class, subtype, issuer domain, CAS result, poststate, reservation set, or authoritative readback differs from those sources. No functional authority label is an alias for a canonical guard class.

| Record or CAS and discriminant | Exact selected operation or branch | Canonical guard / exact subtype | Exact bounded issuer domain |
|---|---|---|---|
| Inter-pair barrier `/operation` | `COMMIT_SERIAL_INTER_PAIR_BARRIER_ZERO_SNAPSHOT` | `OPERATIONAL_AUTHORITY / SERIAL_INTER_PAIR_BARRIER_ZERO_SNAPSHOT` | direct Owner or exact Owner-admitted nonparty sequence broker |
| Pair open `/operation` | `INITIAL_OPEN` or `OPEN_SUCCESSOR_AFTER_ABORT` | `OPERATIONAL_AUTHORITY / SERIAL_PAIR_OPEN_AND_SLOT_RESERVATION` | direct Owner or exact Owner-admitted nonparty pair-open broker |
| Pair eligibility `/operation` | `ADMIT_PAIR_ELIGIBILITY` | `OPERATIONAL_AUTHORITY / PAIR_ELIGIBILITY_ADMISSION_AND_OWNER_CONTRIBUTION_CONSUMPTION` | direct Owner or exact Owner-admitted nonparty eligibility-state broker |
| Seal-authority admission `/operation` | `ADMIT_ONE_SHOT_PAIR_SEAL_AUTHORITY_FROM_OWNER_ORDER` | `OPERATIONAL_AUTHORITY / FRESH_DIRECT_OWNER_SEAL_START_ORDER_CONSUMER` | direct Owner or exact Owner-admitted nonparty seal-authority broker |
| Pair seal `/operation` | `CONSUME_ONE_SHOT_PAIR_SEAL_AUTHORITY_AND_SEAL` | `OPERATIONAL_AUTHORITY / ONE_SHOT_PAIR_SEAL_CAPABILITY_CONSUMER` | direct Owner or exact Owner-admitted nonparty pair-seal broker |
| Pair close `/operation` | `CONSUME_OWNER_OPERATIONAL_CLOSE_ORDER_AND_CLOSE` | `OPERATIONAL_AUTHORITY / FRESH_DIRECT_OWNER_OPERATIONAL_CLOSE_ORDER_CONSUMER` | direct Owner or exact Owner-admitted nonparty operational-close broker |
| Custody charter `/charter_operation` | `ADMIT_INITIAL`, `ADMIT_SUCCESSOR`, or `RENEW_IDENTICAL_CURRENT_CHARTER` | `OPERATIONAL_AUTHORITY / WORKFLOW_CUSTODY_CHARTER_ADMISSION_SUCCESSOR_OR_IDENTITY_PRESERVING_RENEWAL` | direct Owner or exact Owner-admitted nonparty charter broker |
| Standing admission, no operation field; `/standing_eligibility_cas` transition | `CHARTER_ADMITTED -> STANDING_ELIGIBLE` | `OPERATIONAL_AUTHORITY / CUSTODY_SYMMETRY_STANDING_ELIGIBILITY_ADMISSION` | direct Owner or exact Owner-admitted nonparty custody-eligibility broker |
| Pair operational handshake `/operation_class` | `IMPORTED_PROTOCOL_CLOSED_CUSTODY_REBIND`, `ORDINARY_FULL_RERUN_FINAL_OPERATIONAL_HANDSHAKE`, or `FULL_NEW_EPOCH_CURSOR_GROK_OPERATIONAL_HANDSHAKE` | `OPERATIONAL_AUTHORITY / SERIAL_PAIR_OPERATIONAL_HANDSHAKE_AND_READINESS_SUBSET_PROMOTION` | direct Owner or exact Owner-admitted nonparty handshake broker |
| Full readiness `/operation`, `/selected_latch_prestate_mode`, `/selected_operation_latch_phase_branch_id` | inherited base operation plus the exact admitted branch ID and gate result | `OPERATIONAL_AUTHORITY` for `OPERATIONAL_ALLOWED`; `RECOVERY_REATTESTATION_AUTHORITY` for `FROZEN_PENDING_SUCCESSOR` | direct Owner or exact Owner-admitted nonparty readiness broker |
| Degraded readiness, same three discriminants | inherited base operation plus the exact admitted postterminal branch ID | `OPERATIONAL_AUTHORITY` for `OPERATIONAL_ALLOWED`; `RECOVERY_REATTESTATION_AUTHORITY` for `FROZEN_PENDING_SUCCESSOR` | direct Owner or exact Owner-admitted nonparty degraded-readiness broker |
| Pair rejection evidence `/operation` | `RECORD_EXACT_PAIR_REJECTION_OR_QUARANTINE` | `SAFETY_RECONCILIATION_AUTHORITY / PAIR_REJECTION_OR_QUARANTINE_EVIDENCE` | direct Owner or exact Owner-admitted nonparty pair-safety reconciler |
| Pair-attempt abort `/operation` | `ABORT_ONLY_TERMINAL_FAIL_STOP` | `SAFETY_RECONCILIATION_AUTHORITY / PAIR_ATTEMPT_ABORT_RETIREMENT_TERMINAL_FAIL_STOP` | direct Owner or exact Owner-admitted nonparty pair-recovery broker |
| Pair-attempt abort `/operation` | `ABORT_AND_PREALLOCATE_SUCCESSOR_REFERENCE` | `SAFETY_RECONCILIATION_AUTHORITY / PAIR_ATTEMPT_ABORT_RETIREMENT_AND_PREALLOCATED_SUCCESSOR_REFERENCE` | direct Owner or exact Owner-admitted nonparty pair-recovery broker |
| Three-pair terminal `/terminal_global_sequence_and_gate_cas/operation` | `COMMIT_EXACT_THREE_PAIR_TERMINAL_AND_OPEN_LIVE_CUSTODY` | `OPERATIONAL_AUTHORITY / THREE_PAIR_BOUNDED_CUSTODY_TERMINAL_JOIN_AND_GATE_OPEN`; create-once | direct Owner or exact Owner-admitted nonparty terminal broker |
| Cursor–Grok share `/operation` | `INITIAL_ADMISSION` or `FENCED_IDENTICAL_RENEWAL` | `OPERATIONAL_AUTHORITY / CURSOR_GROK_CUSTODY_SHARE_INITIAL_OR_FENCED_IDENTICAL_RENEWAL` | direct Owner or exact Owner-admitted nonparty share broker |
| Failover prepare `/operation` + `/lease_class` | `PREPARE_REVOKED_RESOURCE_FOR_TRANSFER` | `SAFETY_RECONCILIATION_AUTHORITY / FAILOVER_PREPARE_REVOKED_TO_READY` | exact Owner-admitted nonparty failover-prepare reconciler only; direct-Owner receipt issuer count zero |
| Failover final `/operation` + `/lease_class` | `FINALIZE_LIVE_ACTIVE_CUSTODY`, `FINALIZE_SYNTHETIC_DRILL_PRETERMINAL`, or `FINALIZE_SYNTHETIC_DRILL_POSTTERMINAL_ALREADY_OPERATIONAL` | `OPERATIONAL_AUTHORITY` with respective exact subtypes `FAILOVER_FINAL_LIVE_ACTIVE_CUSTODY`, `FAILOVER_FINAL_SYNTHETIC_DRILL_PRETERMINAL`, or `FAILOVER_FINAL_SYNTHETIC_DRILL_POSTTERMINAL_ALREADY_OPERATIONAL` | exact Owner-admitted nonparty failover finalizer only; direct-Owner receipt issuer count zero |
| Failover final `/operation` + `/lease_class` | `FINALIZE_SYNTHETIC_DRILL_FROZEN_RECOVERY` | `RECOVERY_REATTESTATION_AUTHORITY / FAILOVER_FINAL_SYNTHETIC_DRILL_FROZEN_RECOVERY` | exact Owner-admitted nonparty failover finalizer only; direct-Owner receipt issuer count zero |

The issuer column is exact per row and never grants an unstated alternative. Pair parties, C0, and—where the schema says so—the old or proposed failover holder cannot self-issue. Evidence authorship never substitutes for receipt issuance. Every selected operation/subtype, issuer subject and authenticated envelope, admitted schema, Owner map, program/pair/attempt/workflow scope, guard generation/revision/high-water/previous-event/expiry, latch/gate prestate, CAS result, poststate or retained preimage, reservations, and authoritative readback are one atomic projection. `NOT_COMMITTED` preserves every preimage. `UNKNOWN` quarantines every named old/new key, nonce, slot, closure, fence, sequence, gate, latch, and effect reservation and asserts no success.

## 5. Bootstrap and transition DAG

Execute these nodes in order. Read-only evidence collection may fork; authority-changing CAS operations may not.

```text
verify frozen source package and sealed-base anchors
  -> observe authoritative v1 live/nonlive state without changing it
  -> establish DIRECT_OWNER_BOOTSTRAP_SCHEMA_TRUST_ANCHOR for exactly five schemas
  -> if historical import is selected, produce zero to two recused read-only bootstrap verify receipts
  -> Owner comprehensive three-pair ratification
  -> Owner successor-program intent
  -> materialize, independently verify, and admit the exact 68 schemas; absorb the five bootstrap digests
  -> commit inert role/capacity plan
  -> establish isolated control-plane PASS with zero v2 program-key initialization
  -> commit BASE_PACKAGE_DEPENDENCY_VERIFICATION PASS
  -> commit inert program policy
  -> choose exactly one old-program route:
       PROVE_V1_NEVER_ACTIVATED_AND_INITIALIZE_V2
         -> exact authenticated nonmembership guard only
         -> irreversible nonactivation tombstone + v2 inert genesis
       PERMANENTLY_FENCE_V1
         -> exact live-or-unknown old-state guard only
         -> irreversible old gate/authority/sink fence; v2 remains not initialized
       RECONCILE_FENCED_V1_TO_ZERO_AND_INITIALIZE_V2
         -> exact prior committed fence + authoritative zero guard only
         -> old zero-reconciled disposition + v2 inert genesis
```

The transition is the sole v2 genesis operation. Exactly one transition branch is applicable, every nonselected guard is `NOT_APPLICABLE`, and the selected operation, expected prestate, old disposition, v2/latch poststate, CAS result, and authoritative readback must match. Control-plane installation must create only its isolated readiness row. Root activation, control-plane installation, or any base template must not initialize v2 program keys.

`NOT_COMMITTED` preserves the exact preimage. `UNKNOWN_QUARANTINED` reserves both old and proposed-new identities and permits neither old-gate reopen nor v2 retry until authoritative reconciliation.

## 6. Grok route, evidence, and authority chain

The exact chain is:

```text
BASE_PACKAGE_DEPENDENCY_VERIFICATION
  -> GROK_EXECUTION_RUNTIME_PREFLIGHT
  -> GROK_PROVIDER_ROUTE_READINESS
  -> RESTORED_CAPACITY_ATTESTATION
  -> GROK_READONLY_CALIBRATION_EVIDENCE_MANIFEST
  -> GROK_GREEN_BOOK_ADMISSION
  -> GROK_OPERATIONAL_AUTHORITY_ADMISSION
  -> THREE_PAIR_PROGRAM_RUNTIME_ACTIVATION
```

The usable route domain is exactly:

```text
CURSOR_HOSTED_GROK_4_5
GROK_BUILD_OAUTH_CLI
XAI_API_BROKER
```

`BLOCKED` is a representable fail-closed observation, not an authority route. A bounded preactivation blocked-route restore may replace only the canonical preflight and provider blocked heads, in order, under the exact restore operation: same shared head, exact prior blocked subject/envelope/generation/readback, fresh Owner-selected favorable route evidence, strict generation and fence advance, no downstream authority/runtime/pair row, zero effect, and full UNKNOWN reservation. It is not an identity-preserving renewal.

The raw provider credential never appears in a model context, receipt, repository, transcript, log, screenshot, shell history, or ordinary environment file. A provider credential is not an operational key, pen, custody grant, or Owner authority.

## 7. Dependency-head lifecycle and recovery

All five onboarding records and the Grok operational-authority record use canonical shared `(program, GROK, class)` heads with monotonic generations, revision/high-water/previous-event lineage, result-discriminated poststates, and UNKNOWN reservation.

Their allowed lifecycle is complete and operation-discriminated:

1. initial preactivation admission;
2. pre-key preactivation identity-preserving renewal while no Grok authority exists;
3. pre-runtime first-head advance after all five heads plus Grok authority exist but runtime has not activated;
4. postactivation live first-head advance;
5. ordered frozen recovery;
6. exact class-specific `OBSERVE_ADVERSE_AND_FREEZE`, which fences a favorable onboarding head, commits the strictly higher nonfavorable sentinel, and freezes or preserves frozen dependent state in the same CAS;
7. for the capacity head, `RENEW_RESTORED_CURRENT` before expiry as an identity-preserving favorable renewal and `OBSERVE_ADVERSE_FROM_RESTORED_CURRENT` for deterioration;
8. for the Grok authority head, pre-runtime current-tuple renewal, postactivation live renewal, ordered frozen recovery, and terminal same-program `OBSERVE_REVOCATION_AND_FREEZE`.

An authenticated adverse observation is never recorded as a detached `NOT_COMMITTED` attempt while the older favorable head remains current. Preflight, provider route, capacity, calibration, and Green Book use the same canonical shared-head safety rule: the adverse operation strictly advances and fences the head, installs the exact class-specific nonfavorable sentinel, and atomically freezes or preserves frozen operational/custody/dispatch state. If the `CURSOR_GROK` current-attempt readiness row is current/degraded, the embedded event is the predecessor of its canonical invalidation; otherwise the typed zero-row event is the complete recovery root. A second adverse observation during an existing freeze preserves the exact prior freeze lineage rather than requiring `OPERATIONAL_ALLOWED`.

Grok authority revocation is terminal within the current program. `OBSERVE_REVOCATION_AND_FREEZE` verifies an inline operation-scoped direct-Owner or independent safety-guard precommit in the same authority-head CAS, fences the active generation, installs a strictly higher retained `TERMINAL_REVOKED_TOMBSTONE`, changes active count from one to zero, and freezes or preserves frozen dependent state. It creates no sixty-ninth class. Only bounded safety unwind remains; only a direct-Owner distinct successor program can restore Grok authority.

The canonical recovery order is:

```text
preflight -> provider route -> capacity -> calibration -> Green Book -> Grok operational authority
```

Recovery-root selection is event-first:

- a committed control-plane successor is always the recovery root because its composite already freezes and stales its dependencies;
- an onboarding or Grok-authority head advance with zero affected `CURSOR_GROK` current/degraded readiness rows uses its embedded dependency-freeze control event;
- the same head advance with one affected `CURSOR_GROK` current/degraded row uses the exact canonical readiness-invalidation receipt for that current-attempt entry, which consumes the embedded event as its predecessor.

Other pair readiness rows do not change that zero-or-one `CURSOR_GROK` discriminator.

After a control-plane successor, recover an existing pre-runtime prefix of one through five onboarding heads under the new control-plane leaf, then admit the absent suffix normally. A full six-head pre-runtime tuple or any postactivation tuple uses ordered recovery authority. Once the dependency/runtime tuple is current, readiness recovery selects exactly one latch-preimage branch: if the authoritative latch prestate is `OPERATIONAL_ALLOWED`, whether preserved through generic drift or separately restored, readiness uses `OPERATIONAL_AUTHORITY`, changes no latch, and may reopen only the phase-valid frozen custody gate; if the latch is still `FROZEN_PENDING_SUCCESSOR`, readiness uses `RECOVERY_REATTESTATION_AUTHORITY` and may atomically reopen the latch and phase-valid gate. Runtime recovery never repeats initial session/genesis CAS actions. Terminal fields are `NOT_APPLICABLE` with exact dependency count zero preterminal; no postterminal branch opens live custody without exact terminal currentness.

Every Grok or `CURSOR_GROK` workflow-slot acquire/renew, protocol evidence write, pair milestone, resource sink, and failover CAS compares the current five onboarding heads, Grok operational-authority head, their issuing control-plane leaves, and the attempt/runtime tuple. A committed head advance therefore rejects stale-tuple use immediately.

## 8. Runtime activation

The runtime-activation class has two exclusive operations:

- `INITIAL_FOUR_PRINCIPAL_RUNTIME_ACTIVATION` creates the fresh v2 Cursor root session and consumes fresh Claude, Codex, and Grok runtime generations under `PROGRAM_RUNTIME_ACTIVATION_AUTHORITY`;
- `POST_CONTROL_PLANE_DEPENDENCY_RECOVERY_LATCH_REOPEN` compares current or exact committed recovery-successor runtime rows and reopens only the operational latch under `RECOVERY_REATTESTATION_AUTHORITY`.

Recovery never repeats the initial Cursor session start, never replays genesis, and never advances the program, global sequence, pair state, readiness, share, terminal, capacity, runtime identity, or control-plane head.

## 9. Pair execution

The Owner ratification chooses independently for `CLAUDE_CURSOR` and `CURSOR_CODEX`:

- `IMPORT_EXACT_HISTORICAL_PROTOCOL_CLOSED`, or
- `RERUN_REQUIRED`.

Import requires the exact immutable historical seal/close graph, original Owner seal-start and close orders, recused bootstrap verification, and the current Owner's intrinsic graph observation. It imports no current authority. The v2 charter, context, drills, standing, readiness, and operational receipt are always fresh.

Rerun executes the complete v2 pair protocol. `CURSOR_GROK` always reruns the full protocol and custody ladder.

For every newly executed pair:

1. commit the exact pair barrier and OPEN CAS;
2. produce both side contribution bundles and a fresh attempt-scoped one-use Owner contribution, then admit it through `THREE_PAIR_OWNER_PAIR_CONTRIBUTION_ADMISSION`; for `CURSOR_GROK`, the contribution nonce is fresh and historical contribution reuse count is zero;
3. complete the eligibility manifest, recused nonparty eligibility verification, and state admission;
4. obtain a fresh direct-Owner nondelegable seal-start order after the exact eligibility graph exists;
5. consume that order in one-shot seal-authority admission;
6. obtain both side returns and recused nonauthor verification;
7. seal;
8. obtain a fresh direct-Owner nondelegable operational-close order after the exact sealed/verified graph exists;
9. consume that order in the close CAS;
10. create the fresh charter, context acceptances, both-direction drills, nonauthor custody verify, standing admission, and exact committed preterminal `CURRENT` readiness;
11. commit the pair operational-handshake receipt.

The one-use Owner contribution is an eligibility input, not either later milestone order. Its record may be issued only under `DIRECT_OWNER_EPOCH_SUCCESSOR_AUTHORITY` or `OPERATIONAL_AUTHORITY` with the exact Owner-bound `EXACT_OWNER_BOUND_FRESH_ONE_USE_PAIR_CONTRIBUTION_ADMISSION` subtype. Its `ADMITTED_CURRENT_UNUSED` row is checked by the manifest and recused `xx-08` verifier and consumed only by the exact atomic pair-eligibility CAS. Pair 1 or 2 ordinary reruns require a fresh contribution for the new attempt; their import branches may use only the exact verified historical contribution already bound inside the immutable imported graph.

A failed or expired attempt is abort-consumable only after `THREE_PAIR_PAIR_REJECTION_OR_QUARANTINE_RECEIPT.operation=RECORD_EXACT_PAIR_REJECTION_OR_QUARANTINE` commits `FAILURE_EVIDENCE_CURRENT_NONRETRYABLE` under `SAFETY_RECONCILIATION_AUTHORITY/PAIR_REJECTION_OR_QUARANTINE_EVIDENCE`, with the exact failed-source subject/envelope, cause-appropriate `REJECTED|EXPIRED|STALE_EPOCH`, and authoritative readback. `NOT_COMMITTED` or `UNKNOWN_QUARANTINED` failure evidence is nonconsumable. From exact pair/global `OPEN_ELIGIBILITY` or `ELIGIBLE` prestates only, abort then selects one branch. `ABORT_ONLY_TERMINAL_FAIL_STOP` returns the pair/global sequence to its pair-specific predecessor, tombstones the old attempt, and creates no retry reference. `ABORT_AND_PREALLOCATE_SUCCESSOR_REFERENCE` performs the same cleanup and atomically installs one bounded retry reference containing the fresh successor attempt ID, nonce, readiness key, active-map/vector/subset transition, retry budget, and a reserved protocol-head key with authenticated `ABSENT_NEVER_USED` nonmembership; it does not create the head row. `OPEN_SUCCESSOR_AFTER_ABORT` must first consume a fresh committed current `COMMIT_SERIAL_INTER_PAIR_BARRIER_ZERO_SNAPSHOT`, then consume the exact abort-preallocation tuple/readback, atomically rebind the `PREPARED_READ_ONLY` pair row from the old attempt to the successor attempt, and is the sole creator of the successor `NO_ACTIVE_CUSTODY_ATTEMPT` head. `NOT_COMMITTED` preserves all preimages; `UNKNOWN_QUARANTINED` reserves both old and proposed identities and permits no abort, successor open, or alternate retry.

The serial required-readiness subset is exactly zero at genesis, then one after pair 1, two after pair 2, and three after pair 3. The complete registry/vector always retains all current-attempt keys plus every retired tombstone. A custody-attempt successor atomically replaces its target custody-head pointer and updates the vector under its separate schema. The pair-attempt abort retry path above reserves only the successor reference/readiness/vector/head-key nonmembership; it creates no protocol head. The later `OPEN_SUCCESSOR_AFTER_ABORT` is the sole retry head creator.

Rollback or delayed successor is forbidden after any later pair was ever opened or has any open, sealed, closed, green, aborted, retired, unknown, or reserved attempt history. The immediate later-pair mapping is exact: `CLAUDE_CURSOR -> CURSOR_CODEX`, `CURSOR_CODEX -> CURSOR_GROK`, and `CURSOR_GROK -> NONE`.

## 10. Terminal, custody share, and live use

The create-once final terminal consumes the exact three current pair operational receipts, three charters, standing rows, context chains, current readiness subset/vector/registry, current runtimes, current control plane, Owner ratification, schema/policy/role rows, and zero inventory/effect aggregates. In that terminal CAS, all three active readiness entries must be exact committed full `CURRENT`; `DEGRADED_CURRENT` entry count is zero. Degraded readiness is postterminal-only, requires a prior full-current receipt plus a current terminal, and may satisfy only expressly postterminal readiness/share/`LIVE_ACTIVE_CUSTODY` consumers.

It atomically commits the exact three-pair terminal and opens only the new custody gate. The old two-pair terminal is historical and never accepted by a live v2 consumer.

Terminal currentness has exactly two modes. `BOUNDED_EXPIRING` requires a known trusted clock, `trusted_now < terminal.expires_at_utc`, and a proposed expiry no later than every current terminal dependency, policy, guard, runtime, readiness, Grok-head, and authority expiry in the same terminal CAS; that terminal expiry then participates in every applicable postterminal live minimum. `IMMUTABLE_NONEXPIRING` requires the exact immutable sentinel, terminal key, pair set, custody-attempt heads, dependency root, authoritative postimage, and gate readback; only that mode excludes terminal time from a temporal minimum. It has no same-program terminal renewal, relabel, or reopen operation and cannot rescue an expired bounded terminal. A mode mismatch, expired bounded terminal, or incomplete immutable sentinel blocks terminal-dependent postterminal latch/gate reopen, full or degraded readiness, share, `LIVE_ACTIVE_CUSTODY` resource/failover, dispatch, and write. Preterminal runtime/readiness and every `SYNTHETIC_DRILL` branch instead require terminal subject/envelope/mode/expiry/readback fields `NONE` or `NOT_APPLICABLE` and exact terminal dependency count zero.

Terminal issuance uses canonical `OPERATIONAL_AUTHORITY` with the exact `THREE_PAIR_BOUNDED_CUSTODY_TERMINAL_JOIN_AND_GATE_OPEN` subtype. Only the direct Owner or an exact Owner-admitted nonparty terminal broker may issue it; Claude, Cursor, Codex, Grok, and C0 may not self-issue the terminal as pair parties.

`CURSOR_GROK_CUSTODY_SHARE_ADMISSION_RECEIPT` is a separate postterminal current row. Every `LIVE_ACTIVE_CUSTODY` Cursor–Grok resource acquire, renew, dispatch, write, failover-prepare, and failover-final CAS consumes its exact current subject, authenticated envelope, scope, expiry, registry state, and readback, plus the complete current Grok dependency tuple. A `SYNTHETIC_DRILL` resource or failover branch instead binds the selected synthetic lease class, disposable zero-effect namespace, and exact standing/readiness/terminal/share dependency counts of zero. Pairwise custody is nontransitive; this row grants Grok no Claude–Cursor or Cursor–Codex resource authority.

Share issuance also uses canonical `OPERATIONAL_AUTHORITY`, but with the distinct exact `CURSOR_GROK_CUSTODY_SHARE_INITIAL_OR_FENCED_IDENTICAL_RENEWAL` subtype. Only the direct Owner or an exact Owner-admitted nonparty share broker may issue it; Cursor and Grok may not self-issue their own share row. Both initial and renewal share expiry must be strictly in the future at the same trusted-time CAS and no later than the exact minimum current dependency expiry.

Abrupt failover order is exact: freeze/fence and revoke the old holder/lease, commit `READY_FOR_TRANSFER` prepare, enter `TRANSFER_PENDING`, then commit final `ACTIVE`. No schema or work-order reader may reverse prepare and revocation.

After any postterminal dependency or control-plane recovery, the order is exact: recover the five onboarding heads and Grok operational authority, then select exactly one readiness/latch branch. Either a terminal-current runtime-recovery CAS first restores `OPERATIONAL_ALLOWED` and readiness under `OPERATIONAL_AUTHORITY` reopens only `FROZEN_REATTESTATION -> LIVE_CUSTODY_OPEN`, or readiness under `RECOVERY_REATTESTATION_AUTHORITY` atomically restores `FROZEN_PENDING_SUCCESSOR -> OPERATIONAL_ALLOWED` and reopens the gate. Then admit or renew the share, and only then permit a `LIVE_ACTIVE_CUSTODY` Cursor–Grok sink. The share is never a gate opener, and a reopened gate without a current share still authorizes no Cursor–Grok live sink.

## 11. Mandatory stop conditions

Stop without claiming activation when any of these holds:

- a package, base, schema, class-set, or projection digest mismatch;
- an unresolved placeholder in an instantiated live record;
- an unadmitted schema, issuer, operation, authority class, alias, or record type;
- absent, expired, stale, revoked, mismatched, or unknown Owner/control-plane/runtime/dependency evidence;
- route `BLOCKED` without a valid bounded preactivation restore;
- raw-secret visibility or model/route identity ambiguity;
- a self-verifier, conflicted verifier, issuer/subject collision, or recusal failure;
- a missing fresh Owner seal-start or operational-close order;
- a missing, reused, wrong-attempt, stale, or unadmitted Owner pair contribution;
- nonzero or UNKNOWN inventory where zero is required;
- a global readiness/vector/active-head/tombstone mismatch;
- a readiness operation, canonical guard class, latch prestate, or gate/latch result branch mismatch;
- an initial terminal CAS with any active readiness entry other than exact committed full `CURRENT`, or with a nonzero `DEGRADED_CURRENT` count;
- a terminal expiry mode, value, selected-branch currentness, or authoritative-readback mismatch;
- an unconsumed later-pair attempt history during rollback;
- a noncurrent Grok dependency head or issuing control-plane leaf;
- `NOT_COMMITTED` or `UNKNOWN_QUARANTINED` on an authority-changing CAS;
- any verdict, CAS-result, poststate, reservation, or authoritative-readback disagreement;
- any attempt to use v1 live authority, reopen the old gate, add a third Cursor pen/session, or create an unscoped external effect.

UNKNOWN is not retry permission. Preserve and quarantine every affected key, capacity row, slot, closure, head, generation, fence, nonce, gate, and effect reservation until authoritative same-operation reconciliation.

## 12. Required completion outputs

The acting Main Operative Root must return an evidence-backed completion report containing:

1. its acting-root declaration;
2. verified package/base manifest and archive digests;
3. the exact 68-class materialized schema digest map and zero-ambiguity validation result;
4. Owner ratification, intent, schema admission, role plan, control-plane PASS, base verification, policy, and transition subjects/envelopes/results/readbacks;
5. exact current route, model, runtime, five onboarding heads, Grok authority head, and issuing-control-plane tuple;
6. each pair's chosen import/rerun branch and complete milestone ledger;
7. readiness registry, dynamic complete vector, active subset, barrier, global minimum expiry, and tombstone ledger;
8. the initial-terminal three-entry full-`CURRENT` state map, full-current count `3`, degraded count `0`, selected terminal expiry mode/currentness proof, later postterminal readiness state map, and Cursor–Grok share subjects/envelopes/CAS poststates/readbacks;
9. current zero/known inventory, slot, closure, effect, secret, and UNKNOWN aggregates;
10. any remaining live prerequisite or explicit fail-closed blocker.

Do not report “live,” “green,” “activated,” “handshake complete,” or “custody shared” unless the corresponding exact committed live records exist in the authoritative control plane. Completed package bytes alone prove only that the work order and schema source are ready for execution.

## 13. Executor handoff rule

If the work transfers between Cursor, Grok, Codex, and Claude, the outgoing root provides the exact last committed DAG node, subject/envelope/result/readback set, current program/control-plane/dependency/readiness heads, reservations, and stop conditions. The incoming root re-verifies those values from the authoritative store; it never continues from prose, chat memory, silence, or an unverified summary.

This work order ends only at one of two states:

```text
COMPLETE: exact three-pair terminal current under its selected expiry mode + current Cursor-Grok custody-share admission + required completion report
FAIL_CLOSED: exact last committed node + complete reservations/blockers + no false live-authority claim
```
