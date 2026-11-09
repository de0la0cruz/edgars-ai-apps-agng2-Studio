# Recovery execution and reconciliation plan

This is the living execution plan for the permanent AGNG recovery antibody and the dependent
Owner Full-Live Release work. It records current facts, task dependencies, evidence, decisions,
and stopping points so a fresh coordinator can resume without relying on chat memory. It is not an
authorization grant. `AGENTS.md`, repository policy, the owner, and provider, operating-system, and
tool controls remain authoritative.

## Control record

| Field                                        | Current value                                                       |
| -------------------------------------------- | ------------------------------------------------------------------- |
| Plan status                                  | `ACTIVE_RECONSTRUCTION`                                             |
| Last fact refresh                            | `2026-07-21T21:13:50Z`                                              |
| Stable project ID                            | `9c42bab6-b819-4451-b18a-4a066f59333c`                              |
| Branch                                       | `codex/aen-sovereign-devnet`                                        |
| Committed HEAD                               | `d9f205a6c229f27b3db5b224cfae33d44071f258`                          |
| Committed tree                               | `51e732c5a98eb2c24b6dc06cdb404aa5d73ad9e8`                          |
| Worktree topology                            | One observed Git worktree at the canonical Desktop-local repository |
| Current continuity classification            | `PLANNED_PAUSE_UNCLEAN_CHECKPOINT`                                  |
| Current recovery mode                        | `RECOVER_READ_ONLY` until the execution gates in this plan pass     |
| Active permanent-recovery run ID             | `UNASSIGNED_PENDING_AUTHORITATIVE_RECONSTRUCTION`                   |
| Active coordinator generation                | `UNASSIGNED_PENDING_AUTHORITATIVE_RECONSTRUCTION`                   |
| Mutation authority from recovery             | None                                                                |
| Provider activity during this reconstruction | None                                                                |

The accepted storage event has a durable run ID and generation, but those historical identifiers
must not be reused as an invented active permanent-recovery coordinator. The public checkpoint
points to an owner-private capsule, while the repository-native OS-account default private-state
root is absent. An authoritative private record or backup may still exist, but it has not been
located or validated. Do not create an empty registry and describe it as recovered state.

## Trigger and recursion semantics

- A recovery trigger is active only when the owner uses it imperatively or a trusted read-only
  detector reports a stale run. Quotation, documentation, examples, and discussion are inert.
- `AGNG INTERPHASE HALT — RESUME` enters `RECOVER_READ_ONLY`; it does not itself authorize writes,
  providers, deployment, spending, secret access, cleanup, or release.
- `AGNG PLANNED PAUSE — CHECKPOINT AND HOLD` is a distinct checkpointing operation. It is not an
  unexpected-crash assertion.
- `AGNG PLANNED PAUSE — VALIDATE AND RESUME` validates the existing capsule and facts. A missing or
  incomplete capsule is `PLANNED_PAUSE_UNCLEAN_CHECKPOINT` and requires the smallest stronger
  read-only reconstruction.
- `AGNG ICLOUD DESKTOP DECOUPLING COMPLETE — VALIDATE AND RESUME` belongs only to the completed
  one-time storage protocol. It must not be replayed for ordinary starts.
- `AGNG RELEASE INTERRUPTED — RECONCILE` adopts the existing durable release ID and reconciles every
  uncertain effect before retry. No release ID currently exists for Owner Full-Live Release.
- `AGNG STATUS ONLY` reports evidence and blockers without mutation.
- Repetition converges on the same event and current fenced generation. It must not create duplicate
  tasks, agents, jobs, deployments, migrations, uploads, artifacts, provider calls, blockchain
  transactions, release records, or accepted milestones.

This plan write is an explicitly requested repository documentation change. It does not assign an
active recovery run or coordinator generation and does not broaden any runtime or provider authority.

## Accepted storage closure

The following historical facts are accepted from the canonical public receipt and checkpoint:

| Fact                                        | Accepted value                                                     |
| ------------------------------------------- | ------------------------------------------------------------------ |
| Storage event                               | `agng-storage-decoupling-20260721-g1`                              |
| Storage generation                          | `1`                                                                |
| Accepted at                                 | `2026-07-21T20:20:25.000Z`                                         |
| Status                                      | `ICLOUD_DESKTOP_DECOUPLING_ACCEPTED`                               |
| Boundary                                    | `LOCAL_APFS_OUTSIDE_SYNCHRONIZED_ROOT`                             |
| Old root                                    | `NONAUTHORITATIVE_ARCHIVE_ONLY_UNMODIFIED`                         |
| Compatibility alias                         | `NONAUTHORITATIVE_EXECUTION_FORBIDDEN`                             |
| Public receipt SHA-256                      | `bc613e71b5b8d95026ad4050671d93f03ada1a33cfae40f99d976f3748617555` |
| Public checkpoint SHA-256                   | `ed985d8d65a6d934e510217b4b4d4700465049cfb166b6c97837a5320f4c0e44` |
| External mutation during storage validation | `false`                                                            |

The receipt and current repository still name the same branch, HEAD, and committed tree. The
receipt is historical evidence, not evidence that the current 83-entry dirty source state has
passed release gates. Ordinary starts use only the cheap locality guard: stable project identity,
accepted local boundary and hydration, and absence of an authoritative process using the archived
root. Do not rerun the completed two-stage migration unless root identity, synchronization,
hydration, storage identity, or authoritative-path evidence materially changes. Never modify,
delete, rename, or consolidate the archived root during recovery.

The absent repository-native private state is a permanent-antibody continuity gap. It does not by
itself revoke the public storage receipt or authorize replay of the storage event.

## Exact pre-plan Git snapshot

Immediately before this file was created, a fresh read-only Git inspection returned exactly 83
porcelain-v2 entries: 41 modified tracked paths and 42 untracked paths. The exact porcelain output
had SHA-256 `8832b0ef21a5e6e1f620dcd5ecc569ebc4dd6807aff01d002b6c86def00aebb7`.
This new plan is intentionally not included in that pre-plan snapshot and adds one untracked path
until a reviewed recovery checkpoint is versioned.

Modified tracked paths:

```text
.gitignore
AGENTS.md
aen/README.md
aen/node/README.md
aen/node/inherited_operator.go
aen/node/node_test.go
aen/node/source-lock.v1.json
aen/release/Dockerfile.d1a
aen/release/README.md
aen/release/cmd/source-verify/main.go
aen/release/contracts/d1a-release-contract.v1.json
aen/release/schemas/evidence-manifest.v1.schema.json
aen/release/schemas/source-lock.v1.schema.json
aen/release/scripts/derive-source-lock.mjs
aen/release/scripts/execute-builds.mjs
aen/release/scripts/execute-scanners.mjs
aen/release/scripts/finalize-scanner-state.mjs
aen/release/scripts/materialize-evidence.mjs
aen/release/scripts/scanner-capsule.mjs
aen/release/scripts/verify-evidence.mjs
aen/release/scripts/verify-scanner-evidence.mjs
aen/release/scripts/verify-source-lock.mjs
aen/release/scripts/verify-static.mjs
aen/release/test/derive-source-lock.test.mjs
aen/release/test/execute-scanners.test.mjs
aen/release/test/release-builder-ownership.test.mjs
aen/release/test/release-contract.test.mjs
aen/release/test/release-owner-mac.integration.test.mjs
aen/release/test/scanner-capsule.test.mjs
aen/release/test/verify-scanner-evidence.test.mjs
docs/AEN_IMPLEMENTATION_LEDGER.md
docs/ARCHITECTURE.md
docs/EXECUTION_AUTHORITY.md
docs/SECURITY.md
package.json
packages/aen-config/src/a2-schemas.ts
packages/aen-config/tests/a2-profile.test.ts
packages/aen-operator/README.md
packages/aen-operator/src/errors.ts
packages/aen-operator/src/index.ts
pnpm-lock.yaml
```

Untracked paths:

```text
.agng/project.v1.json
aen/node/cmd/aen-process-probe/main.go
aen/node/cmd/aen-provision/main.go
aen/node/processprobe/process_darwin.go
aen/node/processprobe/process_other.go
aen/node/processprobe/processprobe.go
aen/node/processprobe/processprobe_darwin_test.go
aen/node/processprobe/processprobe_test.go
aen/node/provision/acl_darwin.go
aen/node/provision/acl_darwin_test.go
aen/node/provision/acl_linux.go
aen/node/provision/acl_other.go
aen/node/provision/install_darwin.go
aen/node/provision/install_linux.go
aen/node/provision/install_other.go
aen/node/provision/provision.go
aen/node/provision/provision_test.go
aen/node/provision_integration_test.go
aen/release/scripts/helper-binary-evidence.mjs
aen/release/scripts/release-binaries.mjs
docs/operations/UNPLANNED_RESUMPTION.md
docs/operations/continuity/agng-storage-decoupling-20260721-g1.public-receipt.v1.json
docs/operations/continuity/last-accepted.public-checkpoint.v1.json
packages/aen-operator/src/a2-point-of-use.ts
packages/aen-operator/src/activation-journal.ts
packages/aen-operator/src/inherited-supervisor.ts
packages/aen-operator/src/provision-receipt.ts
packages/aen-operator/tests/a2-point-of-use.test.ts
packages/aen-operator/tests/activation-journal.test.ts
packages/aen-operator/tests/fixtures/inherited-supervisor-child.mjs
packages/aen-operator/tests/inherited-supervisor.test.ts
packages/aen-operator/tests/package-exports.test.ts
packages/aen-operator/tests/provision-receipt.test.ts
packages/continuity/package.json
packages/continuity/src/canonical.ts
packages/continuity/src/index.ts
packages/continuity/src/private-state.ts
packages/continuity/src/process-verifier.ts
packages/continuity/src/repository.ts
packages/continuity/src/schemas.ts
packages/continuity/tests/canonical.test.ts
packages/continuity/tsconfig.json
```

Preserve every entry. Do not clean, reset, overwrite, or infer that an untracked file is disposable.
At each update, record the new count and explain the delta from this baseline rather than replacing
this historical snapshot.

## Accepted checkpoints and current release position

| Component              | Highest accepted checkpoint      | Current interpretation                                                                   |
| ---------------------- | -------------------------------- | ---------------------------------------------------------------------------------------- |
| Local Owner Station    | `PHASE7_LOCAL_OWNER_BASELINE`    | Historical accepted local baseline; current dirty candidate requires scoped revalidation |
| Cloud Member Surface   | `LIVE_PROXY_UNPRIVILEGED`        | Bounded credential-free proxy only; not the privileged four-unit application             |
| Baseline Blockchain    | `NO_ACCEPTED_BLOCKCHAIN_RUNTIME` | Source-focused AEN work exists; no accepted node/runtime/finality evidence               |
| End-to-End Integration | `NO_ACCEPTED_INTEGRATION_CANARY` | No accepted non-mock principal release journey                                           |

No evidence supports `READY_FOR_OWNER`, `FULLY_LIVE`, anonymous live access, or a decentralized
topology. The recovery trigger cannot advance a release state.

## Logical roles and ownership rules

Recovery resumes responsibility, not ephemeral agent identity. Use these logical roles:

- **Continuity Coordinator** — sole owner of any future coordinator lease, generation, checkpoint,
  and authoritative recovery scheduling.
- **Continuity Runtime Engineer** — implements repository/private-state/process/CLI operations in a
  task-owned scope; cannot self-accept the fence or security boundary.
- **Independent Recovery Reviewer** — read-only review of zero-write behavior, locking, takeover,
  process identity, redaction, and adversarial tests.
- **Evidence and Test Coordinator** — owns fingerprints, focused test selection, reuse decisions,
  and durable evidence classification.
- **AEN Integrator** — owns the exact D1A source candidate, source lock, provisioner/supervisor, and
  nonsynchronized-clone validation.
- **Release Architect** — owns criticality policy, Full-Live ADR, release schema/state machine, and
  immutable-plan contract.
- **Owner Console Engineer** — owns local-only UI/API and durable worker integration after the ADR
  and release model are accepted.
- **Security Reviewer** — independently reviews owner authentication, authorization, CSRF/origin/
  host/nonce boundaries, cloud-bundle exclusion, typed adapters, and containment.
- **Owner** — remains the only authority for gated production, release, exposure, spend, secret,
  destructive, and constitutional decisions.

At most one mutation-capable Continuity Coordinator may exist. During read-only reconstruction use
the coordinator plus no more than two independent read-only reviewers. Independent source writers
must have non-overlapping, explicitly owned scopes; a linked source worktree is not automatically an
authoritative runtime instance.

## Task DAG

```mermaid
flowchart TD
  R0["R0 Preserve dirty work and freeze authoritative mutation"]
  R1["R1 Reconcile private registry, capsule, and lease"]
  A0["A0 Verify exact helper-source lock and two-build process probe"]
  R2["R2 Complete minimum continuity runtime and CLI"]
  R3["R3 Focused recovery and split-brain tests"]
  R4["R4 Run true zero-write audit and locality guard"]
  R5["R5 Write fenced checkpoint and version minimum antibody"]
  A1["A1 Reconcile D1A source lock and signer-brand evidence"]
  A2["A2 Validate exact candidate in nonsynchronized clone"]
  F1["F1 Criticality policy, relocation/full-live runbooks, ADR"]
  F2["F2 Durable release schema, events, authorization, worker saga"]
  F3["F3 Local-only console, typed adapters, readiness engine"]
  F4["F4 Security, restart, component, and live synthetic gates"]
  F5["F5 Immutable plan and READY_FOR_OWNER report"]
  O1["O1 Owner preview, reauthentication, and exact authorization"]
  F6["F6 Deploy, reconcile, post-deploy probes, final receipt"]

  R0 --> R1
  R0 --> A0
  A0 --> R2
  R1 --> R3
  R2 --> R3
  R3 --> R4
  R4 --> R5
  R5 --> A1
  A1 --> A2
  R5 --> F1
  F1 --> F2
  F2 --> F3
  A2 --> F4
  F3 --> F4
  F4 --> F5
  F5 --> O1
  O1 --> F6
```

| ID  | Status                                         | Logical owner                                               | Exit evidence                                                                                                                                                                       |
| --- | ---------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R0  | `IN_PROGRESS_CONTINUOUS`                       | Continuity Coordinator                                      | Dirty state preserved; no unauthorized provider/runtime mutation                                                                                                                    |
| R1  | `IN_PROGRESS_RECONSTRUCTION_AUTHORIZED`        | Continuity Coordinator + Independent Recovery Reviewer      | Explicit reconstruction record created without fabricating or replacing missing history; no separate conversational authorization is required for this additive local protocol step |
| A0  | `SOURCE_LOCK_VERIFIED_HELPER_BUILD_PENDING`    | Continuity Runtime Engineer + Independent Recovery Reviewer | Exact AEN node source lock verifies; helper is built twice and attested for continuity use without claiming D1A runtime acceptance                                                  |
| R2  | `IN_PROGRESS_SOURCE_UNACCEPTED`                | Continuity Runtime Engineer                                 | Working `audit`, `checkpoint`, and `resume`; real exclusivity/fencing; exact process identity; strict mode separation                                                               |
| R3  | `PENDING_R1_R2`                                | Evidence and Test Coordinator                               | Repeat-trigger, stale-generation, redaction, moved-root, PID-reuse, split-brain, crash-safety, and zero-write tests pass                                                            |
| R4  | `PENDING_R3`                                   | Continuity Coordinator + Independent Recovery Reviewer      | Unique root/writer, reconciled lane state, complete task DAG, and targeted evidence report with no audit writes                                                                     |
| R5  | `PENDING_R4`                                   | Continuity Coordinator                                      | Fenced private checkpoint plus reviewed repository-native snapshot/commit of the minimum antibody                                                                                   |
| A1  | `FOCUSED_SOURCE_GATES_GREEN_CANDIDATE_PENDING` | AEN Integrator                                              | Source lock is exact and signer-handle hostile tests pass; public blocker clearance still requires the exact clean candidate and accepted evidence                                  |
| A2  | `PENDING_A1_R5`                                | AEN Integrator + Evidence and Test Coordinator              | Exact clean nonsynchronized clone, full candidate gates, build/scanner/runtime evidence required by the milestone                                                                   |
| F1  | `PENDING_R5`                                   | Release Architect                                           | Versioned criticality policy, relocation and Full-Live runbooks, and Owner Full-Live ADR                                                                                            |
| F2  | `PENDING_F1`                                   | Release Architect                                           | Migrated durable release model, append-only events/authorization, uniqueness, idempotency, restart/reconciliation tests                                                             |
| F3  | `PENDING_F2`                                   | Owner Console Engineer                                      | Feature-flagged local-only console, four cards, typed allowlisted adapters, no arbitrary command surface                                                                            |
| F4  | `PENDING_A2_F3`                                | Security Reviewer + Evidence and Test Coordinator           | Console security/restart gates, component readiness, rollback drill, non-mock synthetic integration evidence                                                                        |
| F5  | `PENDING_F4`                                   | Release Architect                                           | Clean exact candidate, immutable digest-bound plan, residual-risk digest, containment targets, `READY_FOR_OWNER`                                                                    |
| O1  | `OWNER_GATE`                                   | Owner                                                       | Separate plan preview, recent reauthentication, and one-use exact-plan authorization                                                                                                |
| F6  | `PENDING_O1`                                   | Durable release worker                                      | Reconciled deployment and authoritative post-deployment probes; receipt reflects actual final state                                                                                 |

R1 through R5 are mandatory before active critical-path recovery execution. F1 through F5 are
mandatory before `READY_FOR_OWNER`. The deploy control must not be activated on the owner's behalf.

## Evidence reconciliation

### Accepted for reuse within recorded scope

- The stable project marker and committed Git HEAD/tree.
- The canonical public storage receipt and its path-neutral, external-mutation-free closure.
- The linked public checkpoint for accepted local/cloud component names and contained lanes.
- The historical cloud state `LIVE_PROXY_UNPRIVILEGED`; it is not evidence of current privileged
  provider state and requires freshness/readback at its actual release boundary.
- The local 15-migration and cloud 8-migration storage-event observations only as historical
  identity evidence; do not apply, replay, roll back, or claim current live health from them.
- Existing focused AEN results only as scoped leads whose complete inputs must be rechecked. Source
  shorthand such as `IMPLEMENTED_SOURCE_FOCUSED_GREEN` is not commit, build, scanner, runtime, or
  release acceptance.

### Invalidated or not yet accepted

- The prior whole-repository local aggregate does not cover the current 83-entry pre-plan source
  state or the new continuity package.
- Any test evidence whose tracked, staged, unstaged, relevant untracked, generated, location-
  sensitive, lockfile, dependency, configuration, migration, fixture, toolchain, or live-state
  fingerprint differs.
- Location-sensitive build, native-module, watcher, bind-mount, supervisor, runtime, and live-state
  evidence unless explicitly revalidated after relocation.
- AEN full-candidate evidence: no accepted authoritative two-build, production-scanner, provisioned
  runtime, node, listener, finalized block, restart, or recovery receipt is recorded.
- Blockchain and end-to-end integration acceptance: the public checkpoint explicitly records none.
- The owner-private capsule and host registry: referenced publicly but not available through the
  implemented default private-state location.
- Owner Full-Live plan, authorization, release state, console, readiness, and receipt evidence: no
  such implementation or accepted record exists.

Incomplete, interrupted, censored, stale, or input-mismatched evidence remains labeled as such and
must never be promoted to `PASS`.

## Criticality, debt, and unknown ledger

| ID                                             | Class                               | Scope and evidence                                                                                                 | Required disposition                                                                                                     |
| ---------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `CONTINUITY_PRIVATE_STATE_UNRECONCILED`        | `P0_RECOVERY_AND_FULL_LIVE_BLOCKER` | Public checkpoint points to `OWNER_PRIVATE_REGISTRY`; repository-native default state root is absent               | Locate and validate authoritative private evidence or create an explicit reconstruction record; never fabricate recovery |
| `CONTINUITY_COORDINATOR_UNENFORCED`            | `P0_RECOVERY_AND_FULL_LIVE_BLOCKER` | Schemas/primitives exist, but no accepted runnable lease acquisition, takeover, heartbeat, or CLI lifecycle exists | Complete and adversarially test real mutual exclusion, monotonic fencing, exact process identity, and stale rejection    |
| `D1A_NODE_SOURCE_LOCK`                         | `P1_D1A_LANE`                       | Recorded public blocker; dirty AEN source and lock inputs exist                                                    | Reconcile exact source inventory, regenerate only through its closed workflow, and verify from exact committed source    |
| `D1A_SIGNER_HANDLE_BRAND`                      | `P1_D1A_LANE`                       | Recorded public blocker; ledger describes focused source closure but no accepted clean-candidate milestone         | Reconcile public blocker against reviewed source/tests; clear only with exact accepted evidence                          |
| `PROVIDER_CREDENTIAL_CUSTODY_REVIEW`           | `P1_PROVIDER_LANE`                  | Recorded public blocker and contained provider-credential lane                                                     | Keep contained; perform only separately authorized custody/readback/remediation and never expose values                  |
| `OWNER_FULL_LIVE_SYSTEM_ABSENT`                | `P1_RELEASE_READINESS`              | No ADR, release plan/state model, durable saga, local console, readiness engine, or security/restart evidence      | Complete F1 through F5 before `READY_FOR_OWNER`                                                                          |
| `OPTIONAL_SESSIONSTART_OR_SKILL`               | `P2`                                | No project hook/skill integration is present                                                                       | Add only if supported and reviewed; manual commands are the nonblocking fallback                                         |
| `EXTENDED_RECOVERY_CONVENIENCE`                | `P2`                                | Convenience UI, extended documentation, and noncritical test breadth remain                                        | Schedule after the minimum antibody or in a non-conflicting lane                                                         |
| `UI_AND_REPORTING_POLISH`                      | `P3`                                | Cosmetic console/reporting refinements not needed for a signed principal journey                                   | Keep outside the critical path                                                                                           |
| `PROOF_OF_RESONANCE_AND_SPECULATIVE_EXPANSION` | `DEFERRED`                          | Explicitly outside the current recovery/release critical path                                                      | Do not reactivate without a later owner-approved scope decision                                                          |

P0 here is scoped to recovery execution and integrated release readiness. It is not a claim that an
active disclosure, duplicate writer, or provider incident has been observed. Read-only inspection
and isolated, non-overlapping source preservation may continue.

Current unknowns remain fail-closed only at the boundary they can materially affect:

- whether an authoritative private registry/capsule backup exists at another approved owner-private
  location;
- whether any identity-matched authoritative process or copied repository writer is active now;
- current container, queue, database, storage, backup, supervisor, migration, and blockchain runtime
  state beyond the accepted historical receipt;
- current provider readback and credential-custody state; no provider was called during this audit;
- whether current source-focused AEN corrections survive exact clean-clone, full-suite, build,
  scanner, provisioner, node, and recovery validation;
- exact owner-console route and release architecture until the ADR is accepted;
- final owner-approved release scope, public-access posture, cost ceiling, and rollback targets.

Each unknown must receive a bounded decisive check, an owner gate where necessary, or durable
containment. Do not use an unrelated unknown to freeze safe independent work.

## Next safe actions

1. Preserve the dirty worktree and keep provider, migration, queue, blockchain, and release mutation
   frozen during reconstruction.
2. Preserve the completed bounded search result: no repository-native private registry was found.
   Create an additive `RECONSTRUCTED_AFTER_MISSING_REFERENCED_STATE` registry/capsule only through
   the fenced execute ceremony; never describe it as recovered history.
3. Keep the verified helper-source lock ahead of coordinator activation, build the process probe
   twice, and record its exact attestation without clearing the separate D1A runtime blocker.
4. Complete the continuity lifecycle: strict zero-write audit operation; private checkpoint/resume;
   coordinator acquisition/takeover/heartbeat/close; exact process verification; monotonic fencing;
   stale-generation rejection; and deterministic CLI parsing.
5. Add the focused recovery, relocation, process-identity, split-brain, redaction, persistence, and
   zero-write tests, then obtain independent review.
6. Run the repository-native zero-write audit and cheap locality guard. Rebuild the task DAG from
   current facts and quarantine every indeterminate affected lane.
7. Only after R1 through R4 pass, write a fenced checkpoint and create a reviewed recoverable
   repository snapshot/commit for the minimum antibody.
8. Resume only unaffected reversible local critical-path work. Reconcile D1A and provider blockers
   before their lanes receive authoritative mutation.
9. Validate the exact AEN candidate from a fresh owner-private nonsynchronized clone, then proceed
   through the documented Full-Live architecture, implementation, and readiness tasks.
10. Stop at `READY_FOR_OWNER` with an immutable plan. Owner login remains separate from deployment;
    post-deployment probes, not the click, determine any later `FULLY_LIVE` status.

## Owner and external-action gates

The owner's current protocol execution authorizes an additive, accurately labeled local
reconstruction registry and capsule. It does not authorize destructive replacement or importing an
unknown private backup. Separate exact owner authorization remains required for:

- provider mutation, live deployment, new provisioning, public exposure, or provider spend beyond
  an existing exact authority;
- access to, rotation, revocation, deletion, or movement of credentials, signer material, wallet
  material, private keys, or secret-bearing state outside an existing approved workflow;
- migrations, restores, reseeds, destructive cleanup, authoritative data replacement, or old-root
  deletion/consolidation;
- validator activation, blockchain broadcast/value transfer, public RPC/testnet/mainnet, or another
  production authority transition;
- acceptance of an unresolved critical risk, a constitutional/phase transition, open anonymous
  registration, or a change to the signed release scope;
- preview, recent reauthentication, and one-use authorization of the exact immutable Owner Full-Live
  plan.

Read-only local inspection, scoped source implementation, focused deterministic tests, and reviewed
non-provider documentation may proceed when they remain inside existing authority and task ownership.

## Update and checkpoint convention

At every stopping point, compaction, handoff, task completion, blocker discovery, test boundary,
external intent, external acknowledgement, migration boundary, or milestone transition:

1. refresh branch, HEAD/tree, worktree topology, and dirty-state count without destroying changes;
2. append a dated update below with the observed delta from the 83-entry pre-plan baseline;
3. update task status, dependencies, logical owner, blockers, accepted evidence, invalidations, and
   the next three safe actions;
4. record evidence by stable path/digest and scope, never by unsupported narrative;
5. keep secret values, secret hashes, S0, S1, corpus bodies, private keys, personal paths, and raw
   provider responses out of this plan;
6. checkpoint completed work before releasing dependents;
7. require the current fenced coordinator for authoritative private-state or runtime scheduling;
8. retain superseded decisions and historical facts rather than silently rewriting them;
9. create a recoverable commit or repository-native snapshot after the minimum antibody passes and
   after each later accepted logical milestone;
10. end each update with the exact next safe action and any exact owner action required.

### Update log

#### 2026-07-21T21:13:50Z — Initial reconstruction plan

- Confirmed one observed worktree, branch/HEAD/tree above, and the exact 83-entry pre-plan snapshot.
- Preserved the public storage closure without replay.
- Classified the missing private capsule/default registry as `PLANNED_PAUSE_UNCLEAN_CHECKPOINT`.
- Recorded no active permanent-recovery run ID or generation because authoritative private evidence
  has not been reconciled.
- Recorded the continuity runtime as source-in-progress but not executable or accepted: root scripts
  reference a missing CLI, lifecycle acquisition/takeover is incomplete, and focused adversarial
  tests are absent.
- Recorded current public D1A/provider blockers and the lack of accepted blockchain/integration
  evidence.
- Performed no provider call or external mutation.
- Next safe action: bounded read-only private-state reconstruction while the continuity runtime and
  focused tests are completed in non-overlapping source scopes.

#### 2026-07-21T22:14:37Z — Antibody acceleration handoff

- Steering `agng-antibody-acceleration-blockchain-return-v1`
  (`c402c8fc719bdfa7ad311a8566605fdca998ba0e7c8e0b015915d41019837f66`) supersedes only the
  execution priority of the recovery-learning steering
  (`96e3854218b6b209a81be5b185754c99d2e5c2a12a96fe7628db7881af3753be`). No learning journal,
  projection, hook, migration, provider action, private-state reconstruction, or runtime activation
  was started.
- Preserved the continuity source at a coherent, inert stopping boundary: pinned Node 24 typecheck,
  37 focused tests, and focused formatting passed. The zero-write audit remains exposed; mutating
  checkpoint/resume/run scripts are intentionally unexposed and non-invoked because lifecycle
  adversarial verification is incomplete.
- No external, database, queue, provider, blockchain, deployment, signer, validator, or private
  continuity mutation occurred during the recovery implementation or stopping pass.

| item_id                             | current_state                            | criticality | affected_lane                    | last_valid_evidence_ref      | files_or_components                    | safe_resume_precondition                                       | exact_next_action                                        | reason_shelved        |
| ----------------------------------- | ---------------------------------------- | ----------- | -------------------------------- | ---------------------------- | -------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------- | --------------------- |
| `CONTINUITY_COORDINATOR_ACCEPTANCE` | `PRESERVE_PARTIAL_DISABLED`              | `P0`        | `RECOVERY_BLOCKCHAIN_ACTIVATION` | `CONTINUITY_FOCUSED_37_PASS` | `packages/continuity`; root scripts    | Lifecycle hostile tests and accepted coordinator receipt       | Implement tests before exposing any mutating command     | `BLOCKCHAIN_PRIORITY` |
| `CONTINUITY_LINKED_WORKTREE_FENCE`  | `SHELVE_POST_LIVE`                       | `P1`        | `RECOVERY`                       | `CONTINUITY_TYPECHECK_PASS`  | repository/coordinator fence           | Task-owned worktree semantics and race test                    | Separate runtime-root fence from task-worktree evidence  | `BLOCKCHAIN_PRIORITY` |
| `CONTINUITY_TYPED_LANE_EVIDENCE`    | `SHELVE_POST_LIVE`                       | `P1`        | `RECOVERY`                       | `RECOVERY_REVIEW_CHECKPOINT` | lifecycle lane evidence                | Typed current DB/queue/release/provider/process/chain evidence | Replace historical aliases before coordinator acceptance | `BLOCKCHAIN_PRIORITY` |
| `CONTINUITY_TOOLCHAIN_LAUNCHER`     | `SHELVE_POST_LIVE`                       | `P1`        | `RECOVERY`                       | `NODE24_TYPECHECK_PASS`      | continuity CLI/runbook                 | Exact Node 24.18 and pnpm 11.13 launcher regression            | Pin exact minimum launcher before write commands         | `BLOCKCHAIN_PRIORITY` |
| `RECOVERY_LEARNING_TIER1`           | `SHELVE_POST_LIVE`                       | `P2`        | `RECOVERY_LEARNING`              | `STEERING_DIGEST_ONLY`       | proposed learning layer                | Blockchain milestone no longer depends on learning adoption    | Reassess at post-live backlog gate                       | `BLOCKCHAIN_PRIORITY` |
| `OWNER_FULL_LIVE_CONSOLE`           | `SHELVE_POST_LIVE`                       | `P2`        | `OWNER_UI`                       | `RECOVERY_REVIEW_CHECKPOINT` | proposed owner console                 | D1A and minimum live blockchain accepted                       | Resume bounded console implementation later              | `BLOCKCHAIN_PRIORITY` |
| `RECOVERY_OPTIONAL_HOOKS_TIER2`     | `SHELVE_POST_LIVE`                       | `P3`        | `RECOVERY`                       | `NONE_REQUIRED`              | hooks/projections/polish               | Explicit post-live reprioritization                            | Keep unimplemented                                       | `BLOCKCHAIN_PRIORITY` |
| `D1A_DARWIN_EXEC_ATTESTATION`       | `TRANSFER_ONLY_IF_BLOCKCHAIN_DEPENDENCY` | `P1`        | `BLOCKCHAIN_ACTIVATION`          | `DARWIN_DEV_FD_EACCES_PROBE` | process probe and inherited supervisor | Exact spawned-vnode attestation before authority release       | Complete focused source and real Mach-O tests            | `BLOCKCHAIN_PRIORITY` |
| `D1A_NONCURRENT_PROCESS_PROOF`      | `TRANSFER_ONLY_IF_BLOCKCHAIN_DEPENDENCY` | `P1`        | `BLOCKCHAIN_ACTIVATION`          | `PROCESS_IDENTITY_REVIEW`    | process probe and supervisor           | Exact process/listener ownership or fail-closed ambiguity      | Integrate only the minimum activation proof              | `BLOCKCHAIN_PRIORITY` |

- Antibody stopping disposition: `ANTIBODY_ACCELERATION_HANDOFF_COMPLETE`.
- Recoverable source checkpoint: branch `codex/aen-sovereign-devnet`, committed HEAD
  `d9f205a6c229f27b3db5b224cfae33d44071f258`, with preserved uncommitted source; no destructive Git
  operation occurred.
- Blockchain checkpoint resumed: `D1A_A2_SUPERVISOR_PROVISIONER_SOURCE_CANDIDATE`.
- Exact active blockchain task: close Darwin spawned-executable attestation without releasing
  activation authority, then run the focused candidate/source-lock gate before a fresh
  owner-private nonsynchronized clone validation.

#### 2026-07-26T01:21:33Z — Handshake, AEN, and post-clone preparation wave

- The two operative pairwise edges remain independent:
  `CLAUDE_CODEX::HANDSHAKE=T_NOT_SEALABLE` and
  `GROK_CODEX::HANDSHAKE=T_NOT_SEALABLE`. Both currently depend on the same live calibration
  predecessor at `PRESENCE_ROUNDTRIP_VERIFIED`, generation 5. No symbolic or organizational
  coordination substitutes for either durable receipt.
- Claude's four bounded C0 investigation lanes completed with zero workflow-agent failures.
  Unsupported argv, missing input files, and direct model/effort/schema option incompatibility were
  refuted. Diagnostic destruction is proven while the underlying provider termination class remains
  unproven. The only admitted source change is a bounded, secret-safe diagnostic-preservation
  correction; no provider retry or snapshot retirement is authorized by diagnosis alone.
- AEN source-lock verification found one real, disjoint checkpoint defect: commit `4b09a69` changed
  three existing process-probe files without changing membership, leaving the earlier aggregate
  digest stale. Commit `9c4fba2` refroze the 41-file inventory and focused deterministic derivation
  passed 3/3. The full clean-repository verifier remains reserved for the accepted clean-root
  workflow; no AEN process, signer, node, provider, deployment, or transaction authority was
  activated.
- Post-clone personal-agent work remains preparation-only. Until the named
  `AGNG_CLONE_SOURCE_CHECKPOINT_SEALED` predicate is source-registered and accepted, no conversational
  emoji alias is treated as authority. No repository-native personal-agent task envelope currently
  exists.
- The prepared first post-clone tranche is: identify the accepted package/worktree; bind the agent
  to existing tenant, revision, untrusted-corpus, citation, privacy, and approval invariants; define
  its task/receipt and rollback contracts; keep real adapters typechecked and mocks deterministic;
  and require a separate Owner gate for any provider credential, external communication, public
  exposure, deployment, payment, or irreversible state. This tranche may be materialized only after
  the clone predicate; it may not delay either pairwise handshake or AEN source verification.
- Next safe actions: finish and commit Claude C0's bounded diagnostic correction; reconcile its
  released commit into the exact retirement/retry preflight; validate the AEN source lock from the
  accepted clean-root workflow; keep the personal-agent tranche dormant until the clone predicate.

## Durable references

- [Recovery runbook](UNPLANNED_RESUMPTION.md)
- [Public accepted storage receipt](continuity/agng-storage-decoupling-20260721-g1.public-receipt.v1.json)
- [Public last accepted checkpoint](continuity/last-accepted.public-checkpoint.v1.json)
- [Execution authority and phase gates](../EXECUTION_AUTHORITY.md)
- [AEN implementation ledger](../AEN_IMPLEMENTATION_LEDGER.md)
- [Architecture](../ARCHITECTURE.md)
- [Security](../SECURITY.md)
