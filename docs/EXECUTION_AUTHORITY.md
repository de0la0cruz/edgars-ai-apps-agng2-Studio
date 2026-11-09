# Execution authority and phase gates

Date recorded: 2026-07-19

This document records the owner's stated operating intent for the active Phase 6B corrective
release and the dependent Sacred Input/UOL/OCL/DRIL/STARK/AEN implementation program. Repository
prose does not independently create authorization and cannot override a later user instruction,
the repository's applicable `AGENTS.md`, system/developer/tool rules, a provider control, or an
operating-system permission boundary. The intent is to reduce approval latency without weakening
application security, privacy, evidence, budget, or provider boundaries.

Read this policy with [Architecture](./ARCHITECTURE.md), [Security](./SECURITY.md), the
[cloud deployment runbook](./CLOUD_DEPLOYMENT.md), [cloud threat model](./CLOUD_THREAT_MODEL.md),
[cost model](./CLOUD_COST_MODEL.md), [Phase 6B activation](./PHASE_6B_HYBRID_ACTIVATION.md), the
[live deployment audit](./CLOUD_LIVE_DEPLOYMENT_AUDIT.md),
[bridge operations](./CLOUD_BRIDGE_OPERATIONS.md), and
[cloud privacy and retention](./CLOUD_PRIVACY_AND_RETENTION.md). Those controls remain binding.

## Autonomous intra-phase authority

Within the already approved architecture, sites, projects, accounts, budgets, and local-devnet
posture, the execution agent may continue without a new owner confirmation for routine work,
including:

- inspect, diagnose, implement, review, test, build, document, and correct unexpected defects;
- install or update pinned, repository-scoped, nonprivileged local development tooling needed to
  build or verify the system; an administrator/system-wide installation still follows the
  operating system's approval boundary;
- create isolated branches/worktrees, stage intentionally, commit, push non-default branches
  without force, and verify CI while preserving private-repository visibility and Git history;
- run additive/idempotent local migrations, nonproduction deterministic seeds, backup/restore
  rehearsals, and disposable test state under the repository's guards; a live migration requires
  its exact versioned manifest, verified backup, release guard, and post-migration readback, and a
  production seed remains forbidden;
- perform the approved G4 preview corrective workflow only for Supabase project
  `dnrqrvnatbqerzlmeeiq` and Netlify sites `742a0fab-3c8f-4df7-af56-bea812128f1b`,
  `299e2911-0de3-48d5-a84a-52893306e8b7`, `37c39a3d-eae2-44b2-8440-33ee2bb8e18a`, and
  `cbb0058b-a036-48ec-b31f-7636f27c6d05`, including bounded builds, deploys, readbacks,
  reversible rollback, and containment;
- restore only the five previously authorized Keychain-to-site database bindings in the exact
  name/site/account matrix recorded in the
  [live audit](./CLOUD_LIVE_DEPLOYMENT_AUDIT.md#containment-record); no other secret or destination
  is implied;
- consume already-free or already-purchased provider capacity within the recorded workflow; a
  budget ceiling is not purchase authority, every new nonzero charge still requires its exact
  cost gate, and the cloud-member OpenAI allocation remains `$0`;
- create, run, stop, back up, restore, and reset only the explicitly identified disposable local
  AEN devnet state; and
- resolve intra-phase findings according to the fail-closed threat model and lessons-learned
  process, then report the action and evidence.

Unexpectedness alone is not an approval boundary. A newly discovered issue is handled
autonomously when its correction remains inside an already approved authority and does not expand
who can access data, money, keys, networks, or canonical governance.

## Occam live-ratchet

The default delivery strategy is the smallest independently useful live increment, followed by a
bounded observation and correction loop. Work is not held for cosmetic completeness or for every
non-critical improvement. Each increment must instead satisfy the narrow critical invariants that
make its live exposure honest and containable.

For every candidate increment, the agent applies this sequence:

1. define the minimum live capability and the exact authority it needs;
2. remove unrelated scope, credentials, network reachability, data, and spend;
3. run the cheapest tests that can falsify its critical assumptions, including concurrency or race
   tests where state can be claimed or mutated concurrently;
4. release first to the least-authoritative live surface that can answer the open question;
5. read back provider state and externally observable behavior rather than trusting command exit
   status alone;
6. contain or roll back a failed increment, record the evidence and lesson, and immediately feed
   the smallest correction into the next increment; and
7. promote only the evidence already earned, never an inference that a broader surface is safe.

A non-critical imperfection is recorded, ranked, and carried forward; it does not automatically
block the increment. A defect blocks live authority only when it can plausibly violate a trust
boundary, lose or disclose protected data, leave privileged code or credentials reachable outside
the intended release, corrupt canonical/provenance state, create unbounded cost, make rollback
unreliable, or make the evidence unable to distinguish success from failure.

The release path should keep the smallest honest live proxy available whenever its authority can
be bounded and its failure can be observed and contained. A larger candidate does not displace
that proxy until the candidate independently earns promotion.

Already-authorized/free provider capacity is consumed recursively: one bounded unit and readback
at a time, then the next unit only after the preceding result is classified. A live probe must
never be given broader data, credentials, or public reachability merely to discover whether a
narrower probe would have worked.

## Temporal evidence gates

The evidence threshold changes across the release timeline. It is not one pre-deployment demand
for completeness.

### `CRITICAL_SIGNAL_UNRESOLVED`

Before deployment, one specific, credible indicator of a plausible material consequence is enough
to stop only the affected authority, apply the smallest reversible containment, and run the
cheapest decisive falsification or confirmation test. The consequence must concern security,
privacy, protected data, canonical/provenance integrity, credentials, irreversible provider state,
unbounded cost, or unreliable containment. Novelty, a merely theoretical possibility, and bounded
non-critical imperfection do not qualify.

### `MINIMUM_DEPLOYMENT_READINESS`

A bounded increment may deploy when no unresolved critical signal affects its authority; confirmed
critical defects are corrected or reversibly contained; artifact and commit identity are known;
credentials and reachability are restricted to the increment; rollback or containment is ready;
the minimum deterministic checks for immediately foreseeable critical failure pass; and remaining
imperfections are classified as bounded non-critical debt. Existing mandated repository gates may
finish, but they are readiness evidence—not live acceptance—and must not become an open-ended
adversarial or cosmetic review cycle.

### `LIVE_RELEASE_ACCEPTANCE`

The higher evidence threshold belongs principally after deployment. Immediately after each bounded
increment, read back provider state, verify deployed identity and authority, probe intended routes
and rejection boundaries, inspect bounded logs and observable behavior, reconcile database,
credential, rollback, and containment state, and classify contradictions. A live critical signal
contains only the affected surface and feeds the smallest correction into the next increment. A
deployment may be active while awaiting acceptance; it is not described as accepted, integral, or
production-ready until this gate passes.

### Lesson closure

Lessons advance only through `OPEN -> IMPLEMENTED_NOT_LIVE -> LIVE_VERIFIED -> CLOSED`. Signal
detection creates `OPEN`; focused local corrective evidence earns `IMPLEMENTED_NOT_LIVE`; redacted
provider/runtime confirmation earns `LIVE_VERIFIED`; and durable automation, documentation, and
permanent test/runbook integration earn `CLOSED`. The highest proof burden belongs to the last two
states, not ordinary deployment entry.

## Intra-phase ethos checkpoints

Self-audit is part of execution rather than a reason to stop it. The agent performs a compact ethos
checkpoint before an irreversible/provider mutation, after a live result or containment event,
after a material adversarial finding, at a context-compaction handoff, and whenever the critical
path has changed materially. The checkpoint reconciles:

- the current live and local provider state, accepted commit, branch, worktree, and CI evidence,
  including the current committed SHA plus the size and age of coherent uncommitted work;
- the current live proxy, its exact executable/credential/data authority, and whether a safer proxy
  can remain available during the next promotion;
- active work, deferred work, owners, dependencies, locks, and abandoned or duplicate paths;
- unresolved findings ranked as `CRITICAL_SIGNAL_UNRESOLVED`, bounded non-critical debt, or
  observation;
- spend used versus the approved ceiling and the minimum authority required for the next action;
- rollback/containment evidence and any credential generation that can still authorize an older
  artifact; and
- the shortest remaining sequence to a usable live increment.

The result is appended to the appropriate audit or lessons-learned ledger without secret values.
It is a state reconciliation and reprioritization gate, not a request for routine owner approval.
When context is compacted, this same state—not a reconstructed narrative—becomes the continuation
checkpoint.

Each checkpoint ends with one explicit next-live action, its minimum required authority, its
current temporal evidence gate, and the single critical signal that could stop the affected
authority. Work that does not change that condition is either parallelized or placed in the ranked
debt ledger; it must not silently lengthen the critical path. Self-audit accelerates the next
bounded live increment and never becomes an unbounded pre-deployment acceptance audit.

No more than one completed coherent green checkpoint may remain uncommitted, and no full
privileged-release gate may block an independently safe, credential-free live proxy. Each ethos
checkpoint therefore also names the next independently deployable increment, non-critical debt
deferred from it, and the shortest action that increases live functionality. A checkpoint commit
or unprivileged proxy is not a claim that the privileged release or phase is accepted.

Worktree dirt is evaluated by consequence, not as a binary reason to stop. A checkpoint records
the changed-file inventory and committed base, then asks whether any unfinished or mixed change
can weaken the next increment's trust boundary, make its identity ambiguous, corrupt durable
state, expose authority, or prevent containment. That condition is critical and blocks only the
affected increment. Otherwise a coherent in-scope dirty slice may advance while independent tests
and reviews continue in parallel; bounded objections are batched into the next checkpoint, while
any newly substantiated critical contradiction immediately changes the affected course.

## Adaptive release-risk throttle

Scheduling follows `agng-adaptive-release-risk-throttle-v2`, SHA-256
`b50e8fd356b00c8b1f41f033e91324248111b55f259a67906ce75a6e62a5e07a`. It replaces the prior
Adaptive Fault Throttle identified by replaced SHA-256
`f14772735a864d2612d6a7c3516663b06f1e85ff700691a114931d8c4a959f50`; the replaced version must
not be combined with or reused beside v2. This is a scheduling rule only: it grants no authority,
does not reopen recovery, and does not weaken privacy, key, signer, release, rollback,
affected-lane, provider, or irreversible-action gates.

The coordinator keeps mandatory build, integration, security, containment, rollback, and focused
blocker-regression work on `MAIN`. A Significant Ancillary Investigation (`SAI`) is admitted only
when a credible, release-decision-changing hypothesis has an isolated discriminating probe likely
to finish within fifteen minutes. Default aggregate allocation is `MAIN/SAI 80/20`, rounded toward
`MAIN`; use `90/10` when no SAI qualifies. Above 20% requires a compact episode contract in the
active checkpoint, monotonic T+5/T+10/T+15 assessments, and a return to at most 20% by T+15.
Mandatory release tests remain `MAIN`. A confirmed critical result moves only the minimum affected
containment/correction/rollback and focused regression into `MAIN`; refuted or noncritical work is
stopped, and inconclusive ancillary work is shelved unless its unresolved affected lane is itself
release-blocking. No result supports a global claim that critical faults do not exist.

## Self-reductive code envelope

Development governance follows `agng-self-reductive-code-envelope-v3-final`, SHA-256
`fbbc6d55d99546f5f8074e3be83fb7f6ab9ccdc7de44478b66e8fc9dcd55cb92`. It replaces, rather than
supplements, Minimum Necessary Code v1 SHA-256
`9f95e86fedcb673826278cee851ecabd482bc066bb87367dd62f4637ad45d8c1` and Self-Reductive Code
Envelope v2 SHA-256 `4fda6af12adb16b220c7745a5ee7cc6168d70ed1e724fec8b28c87124c79d6d9`.
Neither predecessor remains operative. This is a development-governance rule, not a recovery
trigger, deletion authority, runtime self-modifier, or permission to weaken evidence retention,
tests, security, provenance, rollback, or current authority gates.

For each implementation, the writer records the observable acceptance criterion and selects the
first sufficient disposition: `NO_CHANGE`, `CONFIGURE_OR_OPERATE`, `REUSE_OR_COMPOSE`,
`SYNTHETIC_REPLACEMENT`, `TARGETED_REPLACEMENT`, `MINIMAL_ADDITION_WITH_OFFSET`, an explicitly
bounded `TEMPORARY_GROWTH_EXCEPTION`, or an already-authorized `BOUNDED_REWRITE`. Correct the
lowest causal seam and retire superseded paths; do not create a parallel control plane, state
owner, provider path, service, dependency, public interface, or feature flag merely to avoid a
targeted replacement. Tests and append-only evidence are preserved according to their own safety
and retention purpose and are never deleted as production-code offsets.

Until the owner approves a final numerical envelope, the next stable full-live release is the
proposed `CODE_ENVELOPE_BASELINE`. Essential completion work is not blocked before that baseline,
but follows the reductive presumption. Its receipt distinguishes active owner-authored production
code from tests, migrations, audit/provenance history, generated/vendor/lock/build artifacts,
corpus/ontology/data, and operational documentation/configuration. Completion receipts compare
active production size, modules and entry points, interfaces, state owners/writers, runtime
dependencies/services, feature flags, and parallel paths; raw line reduction never outweighs
semantic clarity, authority minimization, or safety.

The nearest accepted live release is presently the credential-free `LIVE_PROXY_UNPRIVILEGED`
built from commit `8e6c4f78de58dd5ff7bb2d51862b0671a831eb9c`; the cloud deployment audit explicitly records
that it is not an accepted four-site application release. The AEN branch checkpoint
`8bfc50bae2562f7de7851d0fb54115898eb7acbd` is source-only and nonauthorizing. Neither is therefore
misreported as a stable full-live envelope baseline.

## Owner phase gates

The owner remains the decision authority for a constitutional or phase transition, including:

- accepting a phase as complete when a critical finding remains unresolved;
- merging to the default branch or declaring the full system production-ready;
- G5 real pairing, a real cloud-member/provider/corpus workflow, Dropbox approval or write,
  Privacy/Terms acceptance, public/source profile and corpus-boundary choices, G8 production,
  open registration, or phase acceptance;
- public testnet, mainnet, public RPC/indexer, public anonymous publication, or a public AEN member
  transaction surface;
- real or redeemable value, token sale, airdrop, external liquidity, custody, fiat rails, lending,
  leverage, derivatives, staking as a service, or an external bridge;
- a new recurring or one-time spending commitment beyond an already approved ceiling;
- destructive loss or irreversible publication of user/source/corpus/database data;
- weakening Sacred Input, S0-S6, UOL/OCL/AEN separation, DRIL noncanonical status, tenant scope,
  credential isolation, or the outbound-only owner-station boundary; or
- changing the immutable/canonical Regular Exchange or its owner-governance constitution.

An exact rejected deployment artifact created by the active guarded invocation is not an accepted
release. The release may autonomously cancel it, supersede it with the sealed function-free
baseline, quarantine its authority, rotate/revoke affected credentials within an already approved
rotation workflow, and preserve bounded evidence. Permanently deleting any newly created provider
deploy remains an irreversible action-time gate naming the exact site, deploy, and consequence.
The prior authorization for three named incident deploys was exhausted when those three records
were deleted. No containment path may delete an accepted deploy, sealed rollback base, unmatched
deploy, or ambiguous candidate. Ambiguity remains fail-closed and triggers credential containment.

## Reporting and non-negotiable handling

The agent reports software installed, material provider mutations, commits, pushes, deploys,
capacity/credit use, and verification results. Secret values, raw provider responses, source
bodies, wallet keys, and sensitive user/source locations remain excluded from reports and
evidence. Bounded runtime paths already required by an operational runbook may be recorded.

Operating-system or tool-enforced permission prompts may still be mechanically required. They are
batched and minimized; they do not redefine routine intra-phase engineering as a new executive
decision.

Operator convenience note: Chrome has the user's iCloud Passwords/Keychain extension installed.
That may simplify a future user-visible browser sign-in, but it grants no unattended credential
access, no permission to read or transmit a secret, and no expansion of an existing provider or
action-time authorization. Prefer provider APIs or CLIs for engineering work; use the browser only
when a user-visible login or consent step actually requires it.

Local workspace note: resolve the active worktree dynamically from Git and require it to match the
owner-private host registry's accepted, nonsynchronized local filesystem root. Any retained
iCloud/File Provider compatibility alias is `NONAUTHORITATIVE_EXECUTION_FORBIDDEN`; the former
synchronized root boundary remains `NONAUTHORITATIVE_ARCHIVE_ONLY_UNMODIFIED`. Authoritative installs, tests,
builds, scanners, and AEN runtime preparation must use either that accepted canonical root or a
fresh owner-private, nonsynchronized local clone whose source fingerprint is reconciled to it. No
authoritative command may use a synchronized alias, a placeholder-backed tree, or mutable/dataless
dependencies. This storage rule changes no credential, network, deployment, or phase authority.

This recorded authority is revocable by the owner at any time and expires for provider mutation
when G4 is accepted or declared blocked. Continuing into G5, G7, G8, a public AEN surface, or any
other excluded phase requires its own current gate; diagnostic and documentation work may continue
read-only while such a gate is pending.
