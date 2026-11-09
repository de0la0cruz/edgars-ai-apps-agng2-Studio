# CERG perimeter suite — implementation blueprint v1.0.0-draft.1

Status: BLUEPRINT_COMPLETE / CONTRACT_DRAFT / IMPLEMENTATION_BLOCKED / NOT_GREEN / NOT_LIVE
Prepared: 2026-09-17, Capp0 (Codex Application Root; not an AEN custody root).
Target: /Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2
This file is a standalone review artifact, not an installed worktree package.

## 1. Outcome and current execution boundary

Build five independently enabled perimeter adapters around the preserved CERG v2.7.0 product:
Apify acquisition, Obsidian projection, YC QM collaboration, Quartermaster Tasks engineering observation,
and Voyage shadow retrieval evaluation. One small shared contract/policy kernel; no second CERG orchestrator.

The current Owner request authorizes pursuing implementation and GREEN/LIVE, rather than merely repeating
the proposal's old "not authorized" wording. It does not supply the exact accounts, vault, URLs, deployment
target, frozen evaluation data, spending ceilings, or authority records that the proposal explicitly leaves HOLD.
No value below labelled PROPOSED is a decision on the Owner's behalf.

Readiness measured on Edgars-Mac-mini, branch cursor/link-sector-packages-warehouse-stamps:

| Predicate | Measured state | Consequence |
|---|---|---|
| Proposal and eleven baseline references | SHA/size MATCH | Source context is usable |
| v2.7.0 MANIFEST verification | PASS for listed files | Preserve source package; not runtime proof |
| Capp0 manifest/precedent | FAIL: seven manifest entries differ | No AGNG2 installation from this turn |
| Capp0 catalog | Five canonical paths absent; stale catalog | Repair/rebind must be explicit, not blind repinning |
| Current boot | 6DA57047-609C-43E4-8490-6F47CDFE7D4D | Different from activation boot |
| Bound activation boot | 7BCD2D40-8BF6-4076-B353-D34B39BE078A | Historical activation cannot prove current LIVE |
| Exact product doctor | exit 2, CERG_PRODUCT_BLOCKED, stale activation boot | Fresh runtime recovery/registration needed |
| Section 13 provider decisions | Unbound | External canaries cannot run |
| Perimeter implementation | Not created | This delivery is blueprint/contracts, not connector execution |

Capp0 failures are README.md, bin/capp0, memory/WORKTREE_SOURCES.md, sops/MIXED_REGISTER.md,
sops/ROUTING.md, sops/MEASURE.SOP.md, and lib/verify/render.py.
Catalog misses are agent/SPEC.md, agent/BOARD.md, agent/HANDOFF.md, agent/PATH.LIVE.md, agent/WAVE.md.
The cited agent/protocol/CAPP0_WORKTREE_PRECEDENT_FIRST_SOP.v1.md is also absent.
Do not recreate historical canonical files merely to satisfy a stale catalog.

The historical activation covers the product face, doctor and control checkpoints. It explicitly does not prove
an ADMISSION-consuming fresh run, result command or export command. Keep those gates distinct.
The historical REGISTER_ACTIVATION lease is expired; never reuse it.

## 2. Proposed topology

~~~text
Owner-bound policy + immutable reference manifest
                    |
             perimeter policy gate
                    |
       +------------+------------+------------+------------+
       |            |            |            |            |
     Apify       Obsidian      YC QM       QM Tasks      Voyage
       |            ^            |            ^            |
 untrusted      exact cited   status /     engineering   approved public
 candidates     projections   proposals    observations shadow evaluation
       |            |            |            |            |
 quarantine     admitted CERG descriptors / verified receipts
       |
 Owner admission -> existing CERG run (five RASe evidence paths)
       -> designated independent audit -> G0 registration -> result / export
~~~

External provider outputs never become source admission, lexical registry authority, graph truth,
AEN identity, G0 custody, or evidence-class upgrades. The archive remains growing and multi-component:
CERG-R(ASe)LDLOMLAN SOURCE is not capped at 291 or 311 items. Each operation freezes a small exact subset.

Do not import core store constructors into the perimeter process. LanceDB construction itself can connect
to storage. Interoperate through pinned read-only descriptors and the existing product face, not through
Neo4j, Delta, LanceDB, LangGraph internals, AEN credentials, or source-directory mounts.

No core runtime substitution: current Ollama is loopback/digest bound; Voyage is a separate shadow path.
No Path-1 change, model pull, validator action, Netlify action, or delivery-lease use follows from this blueprint.

## 3. Proposed repository and runtime layout

Proposed implementation root (measured absent; not created):
WORKFLOWS/agng-cerg-perimeter-v1.0.0

~~~text
agng-cerg-perimeter-v1.0.0/
  README.md
  package.json                 Node 24, exact toolchain constraints
  pnpm-lock.yaml               exact integrity-pinned dependencies, pnpm 11
  MANIFEST.sha256              generated only for frozen candidate
  sbom/                       resolved dependency/license inventory
  bin/cerg-perimeter          new separate entry point
  src/
    cli.mjs
    contracts.mjs             strict parsing + structural validation
    policy.mjs                data, identity, scope, expiry, budget checks
    refs.mjs                  exact-byte and safe-path readback
    canonical.mjs             named canonicalization implementation
    journal.mjs               perimeter effects only, not CERG checkpoints
    egress.mjs                bounded HTTPS, redirect/SSRF controls
    redaction.mjs             logging allowlist, secret refusal
    adapters/{apify,obsidian,yc-qm,qm-tasks,voyage}.mjs
  schemas/                    common + five adapter schemas
  config/                     decision schema; no credentials
  machine/                    authority matrix, acceptance map, network policy
  fixtures/                   synthetic, public-safe, malicious controls
  tests/{contracts,policy,replay,privacy,face,adapters,canary}/
  scripts/{check,verify-manifest,make-sbom}.mjs
  docs/{OPERATIONS,ROLLBACK,SECURITY,AUDIT}.md
  prompts/IMPLEMENTATION_IR.md
~~~

Use one package with five independent enable bits and registrations (PROPOSED).
Do not edit the existing repository bin/cerg or the v2.7.0 package to add a subcommand.
Later aliasing as "cerg perimeter" is a separate reviewed integration change, not required for v1.

Proposed runtime state root (Owner must bind):
.agng/state/capp0/cerg-perimeter/v1.0.0/
  requests/<request-id>/{intent.json,plan.json,events/,receipts/}
  quarantine/<candidate-id>/  private, untrusted, no executable content
  projections/<projection-id>/
  shadow/<evaluation-id>/     isolated vectors and reports
  registrations/             exact authorized adapter scope
  disabled/                  append-only local deny records
No writes beneath core stores, archive, registry, selected GENERATIONS runs, or another lane's receipts.
Private data roots mode 0700; permitted content files 0600. Projection/export sharing needs its own decision.
No automatic deletion or retention cleanup. Retention age blocks additional accumulation and asks for
a separate disposal decision; it is not deletion authority.

## 4. Ownership and authority

Capp0 owns implementation/integration, not AEN-root custody.
G0 remains sole admitted durable CERG store writer and later perimeter registrar.
One named independent auditor per exact frozen candidate/audit contract; do not ask every root to repeat it.
Owner binds external accounts, data egress, budgets, vault, host policy, and enablement.
Face/relay transports references and receipts only; no implied effect or authority from a successful send.

Machine-readable authority_matrix.json defines allowed and denied effects.
Every operation defaults DENY until its scope is bound. Global proposal approval is not a provider credential.
External principals are namespaced; never accept a provider claiming to be Owner/G0/A0 as authority.

## 5. Common contracts

Draft schemas are in schemas/. They define wire shape, not an authorization service.
All JSON rejects duplicate keys, invalid Unicode and non-finite numbers before schema validation.
Reject unknown fields. Decode with bounded bytes/depth/items. Dates are timezone-qualified UTC.
The request contains:
- stable request_id; one transport message_id if sent;
- integration and closed operation enum;
- authority_class;
- exact references, Owner decision reference or explicit null;
- data_class and policy booleans;
- payload and payload_sha256;
- issued_at, optional expiry, status, nonempty next_exact.

References distinguish BYTE_VERIFIED from URI_ONLY_UNRETRIEVED. A URI-only locator has no digest and is
never sufficient to authorize source-backed actions. A missing digest is not the digest of an empty file.
Local artifact references require path + SHA256 + size. Keep source content out of logs and transport cards.

Canonical payload encoding is a separately pinned RFC 8785/JCS implementation with test vectors.
Do not pretend arbitrary JSON.stringify or Go map order is a cross-language canonicalizer.
Owner/activation inputs are hashed in their existing exact bytes; never normalize a signed predecessor.
Actual dependency version/integrity remains a lockfile gate, not a guessed pin in this draft.

Additional semantic validators (not expressible by shape alone):
- integration/operation/authority_class and policy.external_effect must agree with the authority matrix;
- operation-specific data class and exact Owner scope must match;
- payload digest, references, expiry and budget must verify immediately before effect;
- current host/boot/runtime binding required when asking CERG for runtime facts;
- no cross-account, cross-tenant or cross-run joins;
- no source/registry/core-store path, symlink escape, traversal, hardlink alias or TOCTOU swap;
- no public projection of private fields; provider receipt status never upgrades CERG state.

A false external_effect flag cannot make a network operation read-only. All outbound requests require egress
admission, even GET. Read-only provider access still discloses account/context and can consume quota.

## 6. Idempotency, concurrency and recovery

Request ownership key: (tenant/account namespace, integration, request_id).
Immutable intent digest binds operation, payload digest, scope, data selection and authority reference.
An identical repeat returns the prior receipt without another effect; any changed intent conflicts.
Never mint a new request/message ID to evade uncertain completion.

Before effect, persist a create-once intent and admission result under an exclusive per-request lock.
After effect, persist minimal response evidence plus provider identity and exact receipt.
Atomic creation must not overwrite; fsync before reporting durable. Containment checks precede writes.
Concurrent same-ID invocations: exactly one effect owner, others observe or return in-progress.

Crash before network transmission can be resumed only with evidence no effect started.
Timeout/disconnect after submission -> RECONCILING_UNKNOWN_EFFECT.
Reconcile against provider-issued run/request IDs and account; if authoritative reconciliation is unavailable,
STOP for operator decision. No automatic retry of a potentially billable Actor or embedding request.
Read-only GET retry is separately capped and uses the same request ID.
No "exactly once on the internet" claim: local dedupe plus provider reconciliation is the contract.

Perimeter effect states:
PREPARED -> ADMITTED_TO_EFFECT -> SUBMITTED -> RECONCILING or RECEIPTED.
Authority/run states stay separate:
OWNER_ADMISSION_WAIT -> ADMITTED_TO_ONE_CERG_RUN -> RESULT_WAIT -> TERMINAL_RECEIPT_RETURNED.
Not every adapter traverses a CERG run; an observation can terminate without admission.

If couriered, one capsule binds one message_id, exact typed body, byte count, digest and destination.
Type-time live identity and window checks apply; stored route cache is not currentness.
QUEUED != TYPED_ON_TAIL != RECEIVED != execution receipt. Do not create a sibling summary IR.

## 7. Command contract

The following commands are PROPOSED, not implemented or invoked:

~~~text
cerg-perimeter face
cerg-perimeter status --request <id>
cerg-perimeter doctor --bindings <file>
cerg-perimeter plan <integration> <operation> --request <file>
cerg-perimeter run --plan <file> [--act]
cerg-perimeter receipt --request <id>
cerg-perimeter disable <integration> --act
~~~

face/status/doctor/plan/run-without-act:
stdout only, no network, no journal/cursor/telemetry update, no vault write, no store construction.
Plan persistence is explicit outside the dry command; do not secretly write a "read-only" report.
run --act: validate exact plan hash, authority, policy, current provider pins and budgets before effect.
disable: append only a perimeter deny record and refuse new effects; preserve receipts and core state.
If a request is in flight, report it honestly; disabling cannot undo completed remote effects.

Output includes schema, version, host identity, request ID, operation, provider_status, CERG status,
lifecycle, proof references, error if any, green=false/live=false unless returning a separately registered
exact activation record. CLI success alone never self-mints activation.

Exit proposals: 0 scoped success/read, 2 validation/drift, 3 waiting/HOLD, 4 uncertain effect.
Tests bind these codes before implementation is accepted.

## 8. Five implementation slices

### 8A. Apify — acquisition into quarantine

Prefer a pinned REST Actor/build for production; MCP discovery is optional and separately scoped.
Official API: POST https://api.apify.com/v2/actors/<actor-id>/runs; use Bearer headers, never token URLs.
Pin Actor version/build and exact input; do not use floating latest.
Capture provider run ID, defaultDatasetId, Actor build identity, status and usage before dataset retrieval.
Follow only documented API signatures measured at implementation; never infer MCP tool signatures.

Freeze every dataset page with stable ordering, item count, byte limits and aggregate manifest.
Only accepted public URL scope; Actor URL allowlist alone is not an SSRF sandbox.
Actor must prevent off-scope fetch/redirect/private-address access. If that is not provable, HOLD that Actor.
Check terms/license/robots policy and provenance before admission submission.
Raw public-safe bytes are kept before transformation; if they contain secrets or prohibited data,
refuse/quarantine only in an approved restricted handling path, never persist secrets in ordinary evidence.

A mutable dataset change yields a new candidate linked to predecessor, never silent overwrite.
Acquisition success -> CANDIDATE_UNTRUSTED, not SOURCE membership.
First canary: one exact Owner-approved public URL, one Actor/build, bounded dataset, no core writes.

### 8B. Obsidian — projection and separate draft channel

Begin local-only (PROPOSED); no Sync login, community plugin or Headless install implied.
Exact vault must be selected. Do not select a user's whole existing notes folder.
Use separate generated and Owner-draft namespaces. Generated output is a create-once projection
of exact admitted descriptors; preserve source locators and original evidence classes.

Escape Markdown/HTML and filesystem names; do not execute templater/plugin/frontmatter instructions.
Links are navigation, not graph relations. Deny attachments by default until formats/sizes are bound.
Generated notes include projection_id, receipt references, content hash and rebuildable/projection labels.
Content hash excludes its own hash field according to the named projection encoding contract.

A locally edited generated note becomes DRIFT; do not overwrite it or import it as source.
Regeneration creates a successor version. Exporting an Owner draft freezes bytes into quarantine
and stops OWNER_ADMISSION_WAIT. It never writes SOURCE or consumes CERG admission.
Desktop Sync and Headless Sync are mutually exclusive on one device; Headless remains documented beta.
Opening a note/UI is an effect separate from producing a file.

### 8C. YC QM — outer collaboration boundary

Exact identity is yc-software/qm, not Quartermaster Tasks.
Pin repository commit, package artifact integrity, harnesses and deployment target before installation.
Expose only status, propose_run, get_receipt, get_result, propose_export through a narrow adapter.
Initial canary enables status only. Existing CERG get_result gates remain mandatory.
No generic execute/shell/SSH/tool forwarding, no Mini data mounts and no AEN or G0 credentials.

Remote requests authenticate a namespaced principal, rate limit, replay-check and validate tool arguments.
Callbacks/webhooks, if used, must have verified signatures/time windows; otherwise disable them.
Provider session IDs never become CERG run IDs.
Return original CERG descriptors unchanged; minimize which fields are visible to the external account.
Propose_run/propose_export create typed proposals only. Scheduled triggers do not grant admission.

### 8D. Quartermaster Tasks — delivery observation

Exact service: qmtasks.com. MCP endpoint/tool names/scopes must be obtained from the connected official
service and recorded; they were not established from the public homepage. No endpoint invented.
First canary is one read-only, minimally scoped project query.
Map exact repository identity + commit/PR + task + optional CERG run and receipt digest.
A task marked done or CODE_SHIPPED does not mean admitted, audited, RESULT_VERIFIED or EXPORT_VERIFIED.
Derive CERG state only from exact verified CERG receipts, with UNKNOWN on unavailable/mismatched records.
Writes of receipt links/status labels remain a separate choice; default proposal is read-only.
Never post raw corpus, candidate prose, leases or secret locations to team-visible tasks.

### 8E. Voyage — public-approved shadow evaluation

Initial evaluation is optional and blocked pending exact data/terms/budget decisions.
Official standard endpoint: POST https://api.voyageai.com/v1/embeddings.
Explicit document/query input_type, model, dimension, float dtype and truncation=false for pinned chunks.
No fallback model or silent truncation. Exact endpoint/model/API response identity must be receipted.
Provider model labels do not prove a weight digest; record that limitation rather than inventing equivalence
with digest-pinned Ollama. If immutable identity is a required policy predicate, HOLD until available.

Model choice remains HOLD. Current official standard docs list voyage-4-large/4/4-lite.
The contextual reference opened on this date still discusses voyage-context-3 dimension behavior;
do not assume the proposal's context-4 naming establishes a callable contract.
Contextual chunking is deferred until its exact current API/model contract is independently pinned.

Use a fully isolated shadow directory/index keyed by corpus revision set, model identity, dimension,
dtype, chunking, input type and transform digest. Never reuse core LanceDB tables or selected cache paths.
Compare baseline vs shadow on identical frozen source/query/judgment sets; predefined k and thresholds;
measure recall/ranking, citations, distinction retention, false relations, aporia collapse, latency,
usage, cost, egress and reproducibility. UNKNOWN usage/cost is not zero.
Improved metrics yield an evaluation report, not provider selection. Runtime replacement requires P8.

## 9. Security, resource and credential policy

Default deny network. Exact destinations/accounts/paths selected before enabling an adapter.
HTTPS certificate verification mandatory. Reject off-list redirects, URL credentials, private/link-local/
metadata targets, rebinding and unbounded decompression. Bind response content types and maximum sizes.
Separate process network admission from provider Actor fetch admission.
Never pass source text to a shell, tool argument interpreter, code loader or policy parser.

Credentials are injected just in time from an approved host secret mechanism; only opaque references in
configuration. No values in manifest, capsule, argv, telemetry, status, raw fixtures or provider URLs.
Logs use an allowlist of fields; pattern redaction alone is insufficient. Synthetic secret canaries test it.
No private archive egress by implication of "public" provider or a cloud account.

Proposed OFFLINE profile: one in-flight operation, max 1 MiB request/fixture, 100 synthetic items,
30 s total wall time, zero outbound requests, zero provider spend, no unattended process.
Proposed external profile: disabled until exact per-adapter total and per-operation limits are selected.
No estimated token/cost "0"; require measured budget availability before autonomous effects.
For the 16 GB Mini, any workload phase must use its current approved resource contract. Do not import
old 6 GiB gates or old telemetry as a universal current threshold. Unavailable telemetry means HOLD
for effectful workloads; metadata-only planning stays possible.

No new scheduler/KeepAlive by default. Reuse one admitted supervisor per domain and existing lean watches.
Transport/receipt watch events do not decide the next CERG slice. Offline package tests require no daemon.

## 10. Ordered delivery and stop-at-proof sequence

| Step | Work | Acceptance before next step | Current |
|---|---|---|---|
| P0 | Bind global offline choices; exact external choices per adapter | Immutable Owner decision ref, no inferred identities | BLOCKED |
| P1a | Freeze exact source references | Hash/size MATCH; manifest verifies | PASS, reference scope only |
| P1b | Reconcile Capp0 + current-boot CERG baseline | Verified tower predecessor; fresh exact runtime doctor/registration | BLOCKED |
| P2 | Install contract-only package and validators | Strict schemas + semantic rules, no network/store code | NOT_STARTED |
| P3 | Implement five fixture adapters | Deterministic positive/negative/replay tests | NOT_STARTED |
| P4 | Implement nonmutating command face | Zero-write/network tests; isolated reproducible package | NOT_STARTED |
| P5.1 | Obsidian local projection canary | Exact vault/output refs, no source writes, one designated audit | HOLD |
| P5.2 | QM Tasks observation canary | Exact read-only project scopes, state separation, audit | HOLD |
| P5.3 | YC QM status-only canary | Exact deployment/identity/sandbox, receipt fidelity, audit | HOLD |
| P5.4 | Apify public acquisition canary | Exact Actor/URL/account/budget, quarantine/provenance, audit | HOLD |
| P5.5 | Voyage public-approved shadow canary | Terms/data/model/budgets + honest comparative evidence, audit | HOLD |
| P6 | QM proposals and Obsidian draft export | Stop OWNER_ADMISSION_WAIT; no downstream run effects | NOT_STARTED |
| P7 | Freeze suite and perform one designated threat/comparison audit | Exact candidate hash/contract; changed fixes trigger scoped re-audit | NOT_STARTED |
| P8 | Optional source-successor decision | Separate versioned proposal/selection only if core change needed | NOT_APPLICABLE_TO_EDGE_V1 |
| P9 | G0 registration and scoped LIVE enablement | Current authority + all applicable adapter predicates | BLOCKED |

Dependency optimization: external accounts need not block P2–P4 once global offline decisions and tower
preflight are bound. Runtime-boot recovery need not block isolated fixture development, but it blocks
runtime-connected canaries. Independent implementation slices may parallelize inside a passed phase;
one integrator owns the shared contract and freezes one candidate. No stage skip.
Each P5 adapter is independent; no "all five installed" activation shortcut.
P5 audit scope is each exact canary; P7 is a genuinely distinct cross-adapter isolation/composition audit,
not five duplicate semantic audits.

Proposed commands after package implementation (not commands that passed this turn):
- node --test tests/contracts/*.test.mjs tests/policy/*.test.mjs
- node --test tests/replay/*.test.mjs tests/privacy/*.test.mjs
- node --test tests/face/*.test.mjs tests/adapters/*.test.mjs
- node scripts/verify-manifest.mjs
- node scripts/check.mjs --offline
- node scripts/check.mjs --canary <exact-adapter-plan>
Every acceptance artifact records exact command, exit code, stdout/stderr hashes, runtime/toolchain
identity, test count, candidate manifest and no-effect witnesses. Never write "tests should pass."

## 11. GREEN and LIVE predicates

Structural JSON/schema validation of this draft != implemented validator tests.
OFFLINE_PASS = P2–P4 tests on exact candidate + core bytes unchanged.
CANARY_PASS(adapter) = exact selected target + authorized bounded effect + measured output +
privacy/authority/replay/disable proof + designated audit.
REGISTERED(adapter) = G0 record binding exact adapter version/config/effects and current authority.
LIVE(adapter) = registration plus a fresh successful authorized operation in that exact selected deployment.
GREEN(adapter) = applicable acceptance matrix fully satisfied with independent audit and no open required miss.
LIVE != GREEN. Report disabled/HOLD adapters as such, not green by omission.
Suite GREEN must name its enabled scope. "All five GREEN/LIVE" requires all five separately proved;
no weakening to fixture-only/installed-only without an explicit revised goal.

Existing CERG control-surface LIVE, fresh-run PASS, result PASS and export PASS remain separate.
Do not request generic LIVE permission repeatedly; ask for missing exact decisions/evidence once per slice.
All create-once receipts preserve predecessors and include effect counts and explicit nonclaims.

## 12. Full acceptance plan

acceptance.json names the required tests, targets and proof classes. Minimum controls:
- source/core baseline remains byte-identical before and after every canary;
- strict shape plus identity/policy/expiry/digest semantic checks;
- dry-run zero network/filesystem/provider/store mutations;
- replay, changed replay, concurrent ID collision and crash ambiguity;
- prompt injection, malicious URL, redirects, symlink/hardlink and path-swap attempts;
- account/tenant separation, external identity impersonation and secret canary;
- budget UNKNOWN/stale, oversize response, compressed bomb, timeouts and rate limits;
- independent provider/CERG status and downgrade on missing evidence;
- projection drift, task/run mismatch, mutable dataset, vector dimension/model drift;
- disabling/removing each adapter leaves the core usable without it.
Core operational usability test must wait for current-boot recovery; byte integrity alone is insufficient.

## 13. Rollback, disable and incident response

Normal disable appends a deny record, revokes only that adapter's scoped credential/session as authorized,
blocks new effects and reports in-flight requests. No core stop/restart or state modification.
Package rollback selects an earlier exact independently admitted perimeter version; never erase receipts.
Projection rollback leaves user edits intact and marks generated successors retired, not silently deleted.
Remote acquisition/model costs and sent data cannot be undone; report irreversible effects honestly.

Incident: stop new perimeter effects; preserve minimal restricted evidence; quarantine by exact ID;
reconcile unknown effects before any retry; notify Owner with one precise decision when authority/data
handling is needed. Source drift, secret exposure or authority collision prohibits further canaries.
No automatic key rotation, destructive purge or provider account reset.

## 14. Required artifact closure map

| Proposal requirement | This draft / implementation destination |
|---|---|
| 1 versioned root | Section 3; pending Owner bind |
| 2 manifest + dependency lock | package.json, pnpm-lock.yaml, MANIFEST.sha256 at P2/P4 |
| 3 common schema | schemas/envelope.schema.json |
| 4 five schemas | schemas/{apify,obsidian,yc-qm,qm-tasks,voyage}.schema.json |
| 5 authority matrix | authority_matrix.json |
| 6 network allowlist | policy/provider-pins.json at P0; deny until exact accounts/hosts |
| 7 data classification | Section 9 + schema enums |
| 8 secret policy | Section 9; tests/privacy at P3 |
| 9 provider pins | decisions.json + official references; exact installation pins at P0 |
| 10 command contract | Section 7 |
| 11 storage layout | Section 3 |
| 12 replay/conflicts | Section 6 |
| 13 budgets | Section 9 + decisions.json |
| 14 malicious fixtures | acceptance.json; synthetic fixtures at P3 |
| 15 test suites | Section 10 + acceptance.json |
| 16 SBOM/licenses | sbom/ at lockfile freeze, before install/canary |
| 17 migration/disable | Section 13; no v2.7.0 migration |
| 18 adapter canaries | Section 8 + P5; separate selected plans |
| 19 audit contract | P5 exact scope, P7 cross-adapter scope; designate one auditor |
| 20 registration | Section 15 |
| 21 operations SOP | Sections 6, 7, 9, 13 |
| 22 IR + references | HANDOFF.md, references.json |

## 15. Registration and handoff fields

Future G0 registration must bind: product/version, integration, candidate manifest, dependency lock,
configuration digest, provider identity/account, enabled operation list, data classes, target paths/hosts,
budgets, canary receipt, designated audit/contract, disable test, current host/boot as applicable,
authorization reference, timestamp/expiry and explicit nonclaims. No blank or "latest" fields.
A registration is not generated by this draft.

Handoff IR: one message ID, blueprint and all contract digests, target host/root, exact permitted phase,
Owner decision refs, stop conditions, tests and return receipt schema. No broad source-body transmission.
The original proposal's blueprint-only sentence is preserved in HANDOFF.md as a limited drafting boundary;
it does not misrepresent the latest Owner execution request or override a later exact admitted slice.

First unfinished action: Owner decision on scoped Capp0 preflight repair/rebinding plus proposed
global offline defaults. External accounts/vault/data/budgets remain HOLD and are bound incrementally.
Do not use this draft to self-repair the tower, alter activation boot, select a provider, or start a service.

