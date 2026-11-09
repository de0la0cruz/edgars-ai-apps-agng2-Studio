# AEN implementation ledger

## Current checkpoint

| Fact                              | State                                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------------- |
| Baseline                          | `317276acc64276da9a688213591de5f36a1acac5`                                                  |
| Historical pre-builder checkpoint | `2d07219e2f09407785f8b3adb50923b11ca4534e`                                                  |
| Candidate parent HEAD             | `45c1cb04a2a710250afeb2187eed6c1802c0575b`                                                  |
| Source checkpoint commit          | `9c4fba2e8ff9e225cd972215754591229c8dd6fc`                                                  |
| Branch                            | `codex/aen-sovereign-devnet`                                                                |
| Committed AEN node source set     | `ced8f014a7974f5f1eb30b37aad279e443f035b5465abd58bd8d60982017047e`                          |
| Committed source-lock file        | `bd3e6c8e94ec1f6d293dfee95ad9aa8e36cf3a034719fb5375bec0681be2397f`                          |
| Frozen release contract           | `8803372c53c2337848057d3f427018afe9b8386d0e6b2d97d53853b44641d865`                          |
| Last executed D1A source          | `cfb17fe1e7c15c6cceea93fb1cd9444dc410c716`                                                  |
| Accepted cloud state              | `LIVE_PROXY_UNPRIVILEGED`                                                                   |
| Phase 6B lessons                  | 7 `OPEN`: 5 `IMPLEMENTED_NOT_LIVE`, 2 `LIVE_VERIFIED`, 0 `CLOSED`                           |
| AEN stage                         | `D1A_FIXED_LIVE_OBSERVER_SOURCE_CHECKPOINT`; non-activating                                 |
| Public or real-value authority    | none                                                                                        |
| Next runnable action              | validate the exact committed source through the D1 candidate gate (two builds and scanners) |

The cloud lesson lifecycle is not a blanket AEN stopgate. The exact seven rows and their triggers are
preserved in `aen/manifests/a0-checkpoint.v0.json`; none is rewritten or closed by AEN evidence.
The planning allocation is 85% AEN critical path, 10% trigger-based cloud ledger maintenance, and
5% cross-lane collision/self-audit. Those percentages are planning evidence, never runtime input.

### Fixed live-observer source checkpoint

The existing controller now composes one private branded live session only after the exact child
survives both executable-attestation gates and emits its first authenticated runtime `BEGIN`. A
fixed controller-owned sequence reads one finalized baseline, collects the first exact-process
Darwin listener inventory, proves the next consecutive finalized block and literal fixed loopback
RPC behavior, then collects a second distinct ordered listener receipt. The native request, receipt,
inventory digest, high-level receipt, and controller transcript bind a fresh collector-minted
invocation identity for each observation; a retained native snapshot cannot be relabeled at a later
height. The resulting transcript is bound into the v2 controller close digest before the
controller-owned abort closes FD4 and the existing supervisor proves the authenticated STOPPED
checkpoint and exact child death. Callers can select no transport, URL, observer, PID, process hook,
or normal shutdown hook. The raw supervisor is absent from the package root, so callers cannot bypass
the fixed observed controller through the supported package entrypoint. All activation, provider,
public-network, real-value, and runtime-acceptance authority remains `NONE`/`NOT_AUDITED`.

Focused closure on Node `24.18.0` / pnpm `11.13.0`: package typecheck and 47
controller/auditor/listener/export tests pass; the focused Go process-probe suite also passes. The
real loopback/AF_UNIX collector-supervisor run
passed 93 of 94 tests; its sole 60-second timeout was the pre-existing compiled-`aend` pre-GRANT
fixture, which passed immediately on the exact isolated rerun in 56.19 seconds. This is source and
test evidence only: no AEN host activation, provider operation, runtime acceptance, or deployment
occurred.

### 2026-07-25 authenticated-observation source-lock refreeze

Commit `4b09a69111d2c5ad26c3720e54a72ea58c8eea1a` advanced three existing
`aen/node/processprobe/` files after the earlier `abb3fbd` checkpoint without changing source-set
membership. The deterministic derivation therefore found 41 expected and 41 actual files, with no
added or missing path, but correctly rejected the stale source-set digest.

The bounded refreeze at `9c4fba2e8ff9e225cd972215754591229c8dd6fc` updates only the three
changed file records and the aggregate source-set digest:

- source-set SHA-256:
  `ced8f014a7974f5f1eb30b37aad279e443f035b5465abd58bd8d60982017047e`;
- source-lock file SHA-256:
  `bd3e6c8e94ec1f6d293dfee95ad9aa8e36cf3a034719fb5375bec0681be2397f`;
- deterministic derivation tests: 3/3 pass on Node `24.18.0`.

The full verifier separately refused to promote this shared worktree because unrelated Owner state
keeps the complete repository porcelain non-clean. That is a valid fail-closed result, not a source
inventory mismatch. The refreeze creates no node, signer, provider, deployment, transaction, or
activation authority; authoritative verification still requires the accepted clean-root workflow.

### 2026-07-21 milestone-resumption audit

The source worktree is accessed directly at
`/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2`.
That removes the prior `CloudDocs/Codex` alias from ordinary source access, but it does not prove
that macOS has removed `~/Desktop` from its FileProvider domain. The provisioner deliberately treats
Desktop, Documents, Mobile Documents, and CloudStorage as synchronized boundaries. Authoritative
installation, full-candidate validation, builds, scanners, and runtime preparation therefore still
require a fresh owner-private non-synchronized local clone whose source fingerprint is reconciled to
this worktree. A hydrated Desktop file is not evidence that this boundary may be weakened.

Candidate parent `8bfc50bae2562f7de7851d0fb54115898eb7acbd` is the current committed, inert
controller/auditor checkpoint. Historical recovery handoff
`0c8e6d362401e945337f0d8112b83ed005ef685c` remains provenance only and is not the current parent.
Source checkpoint `abb3fbd7bf5d738af6d58c216ee3b9c582a38359` binds the source-set, source-lock,
and release-contract identities in the checkpoint table as `CLEAN_COMMITTED_SOURCE_BOUND`, with
source tree `a5c5c7e5947d160daf1874ca6d9ba96c4a8e6e5a` and context-archive SHA-256
`6e60bc73d17a19f59c4f50d4119852fd983d15ecf43dd58942f4f991689e0218`. That receipt is not CI,
an authoritative build, scanner result, runtime receipt, or activation authority. Prior relocated
test processes were interrupted and reconciled, and no partial checkout or baseline-only temporary
clone is evidence for this candidate.

The milestone audit closed these nine P1 findings in source:

| P1 closure                                                                                                        | Source and focused evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Current evidence state             |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Real six-executable release mode contract                                                                         | `packages/aen-operator/src/a2-point-of-use.ts`; hostile release-shaped inventory coverage requires exactly the build-A/build-B copies of `aend`, `aen-process-probe`, and `aen-provision` to be `0700`, and every other evidence file to be `0600`                                                                                                                                                                                                                                                                                                      | `IMPLEMENTED_SOURCE_FOCUSED_GREEN` |
| Activation bound to candidate chain/resolved genesis                                                              | `packages/aen-operator/src/inherited-supervisor.ts`; supervisor binding tests reject chain, genesis, candidate, source, or binary substitution before spawn                                                                                                                                                                                                                                                                                                                                                                                             | `IMPLEMENTED_SOURCE_FOCUSED_GREEN` |
| Provision Receipt v2 and provision-derived runtime identity transitively bound through TS/Go                      | `packages/aen-operator/src/provision-receipt.ts`, `packages/aen-operator/src/inherited-supervisor.ts`, `aen/node/provision/provision.go`, and `aen/node/inherited_operator.go`; the public receipt and Go binder independently derive the same runtime identity                                                                                                                                                                                                                                                                                         | `IMPLEMENTED_SOURCE_FOCUSED_GREEN` |
| Darwin two-gate executable/process proof -> consumed journal -> capsule/readiness/path-release -> signer ordering | `packages/aen-operator/src/inherited-supervisor.ts` and `aen/node/processprobe/`; one synchronous in-flight capability guard permits a single local spawn, the first exact owner-built Mach-O vnode/process receipt precedes nonce consumption, the second canonical receipt must match it, and the consumed journal and signer are reclosed. The capsule is sent while both owner-private launch paths remain; the first authenticated `BEGIN` proves parse/runtime readiness, then both exact paths are unlinked before signer authority or `GRANTED` | `IMPLEMENTED_SOURCE_FOCUSED_GREEN` |
| Immutable branded activation capabilities                                                                         | `packages/aen-operator/src/a2-point-of-use.ts` and `packages/aen-operator/src/activation-journal.ts`; module-private brands and frozen handles reject structural clones and caller-dispatched test seams                                                                                                                                                                                                                                                                                                                                                | `IMPLEMENTED_SOURCE_FOCUSED_GREEN` |
| Real authoritative release/scanner/SBOM/helper evidence semantics rather than synthetic subset                    | `aen/release/` and `packages/aen-operator/src/a2-point-of-use.ts`; the 78-entry release subtree, 11-entry overlay, three entrypoints, six executable copies, helper invocation receipts, both build-lane graphs, and cross-domain closures are byte- and role-bound                                                                                                                                                                                                                                                                                     | `IMPLEMENTED_SOURCE_FOCUSED_GREEN` |
| Binary-specific helper compiled graphs                                                                            | `aen/release/scripts/release-binaries.mjs` and `verify-evidence.mjs`; each of `aend`, `aen-process-probe`, and `aen-provision` has an exact root and allowed selected dependency profile, with hostile substitution coverage and real Go metadata verification                                                                                                                                                                                                                                                                                          | `IMPLEMENTED_SOURCE_FOCUSED_GREEN` |
| Path-neutral helper advisory evidence after capsule relocation                                                    | `aen/release/scripts/helper-binary-evidence.mjs`; execution checks the exact read-only database URI while committed evidence retains only an invocation/capsule-bound opaque identity, and completed-state verification rederives it from private raw bytes without comparing a relocated path                                                                                                                                                                                                                                                          | `IMPLEMENTED_SOURCE_FOCUSED_GREEN` |
| Randomized identity-scoped AF_UNIX cleanup                                                                        | `packages/aen-operator/src/inherited-supervisor.ts`; concurrent supervisors use randomized owned socket identities and cleanup preserves pre-existing or substituted entries                                                                                                                                                                                                                                                                                                                                                                            | `IMPLEMENTED_SOURCE_FOCUSED_GREEN` |

`IMPLEMENTED_SOURCE_FOCUSED_GREEN` is local milestone shorthand only. It is not a deployment-ratchet,
owner-requirement, commit, CI, build, scanner, runtime, or acceptance state.

Current focused evidence is repository-wide format/lint/typecheck green; 149/149 AEN operator tests
against the real macOS process/socket boundary; 69/69 AEN config tests plus verification; 37/37
continuity tests; all Go node, provisioner, and process-probe packages; 285/285 portable release
tests with two intentional specimen/platform skips; and 2/2 owner-Mac release integrations. The
controller/auditor subset contributes 17 focused hostile cases and remains unexported and
non-invoked. This is intentionally narrower than the complete repository definition of done. No
authoritative two-build execution, production scanner execution, runtime provisioning, node start,
listener inspection, finalized block, restart, backup/restore rehearsal, or D1A acceptance evidence
exists.

The A1 manifest set is a Git-reviewed closed content inventory. It excludes itself and has no
independently stored root digest or signature, so it detects drift against the checked inventory but
does not constitute standalone tamper-evident sealing.

Commit `26787cc9719564393a564510c2a5482f0944669c` remains the atomic A1 policy/evidence boundary.
Commit `ab35fe5ce06302ab7e619952babd54d8b98ac6de` is the committed, non-activating A2/D1A source base.
Commit `84f23688c651b8983024c13f391477d6747216f1` is the source-complete D1A release candidate: it
upgrades the transaction-disabled node to CometBFT v1.0.1, closes the physical mutable-path policy
and runtime-anchor monitor in source, resolves the positive-only scanner architecture in source,
and retains the inherited-capability-only `cmd/aend` entrypoint. Commits
`7c4168343dda1a4e3521fe57ff6c303e9e5ce8c9` and
`55cc282d79c058d67886d4bdb21f099cfc05cb42` bind the supported Buildx 0.35 lifecycle evidence and
atomic two-build preparation. Commit `cfb17fe1e7c15c6cceea93fb1cd9444dc410c716` closes that
platform/cleanup correction and remains the last executed release source. Its third exact
execution attempt completed lane-A compilation but stopped before an authoritative receipt when
the host exposed a two-format BuildKit provenance contract that the closed export inventory did
not yet cross-bind. Commit `1c10d426ab3ba8e7a84ab8332e9dcd82ffd47257` cross-binds both forms.
Commit `2d07219e2f09407785f8b3adb50923b11ca4534e` is the clean committed pre-builder checkpoint: it
hardens the separately versioned A2 prelaunch and post-run schemas and the crash-consistent binary
build, scanner-state, positive-evidence, and read-only APFS capsule workflows. The historical
checkpoint `d9f205a6c229f27b3db5b224cfae33d44071f258` adds the separately bound builder-image archive,
scanner, APFS capsule, finalizer, public-projection, binary/builder cross-domain closure lane, and
portable Mach-O fixture correction. The current source checkpoint adds the exact three-binary
release, point-of-use A2 materializer, activation journal, inherited-channel supervisor, provisioner,
process probe, non-invoked START/RESTART controller, and pure runtime-receipt auditor described above.
These workflows are source and focused tests only: no APFS image was created or mounted, and no
authoritative build, production scanner, node, key, listener, or provider operation was run.
Source-complete means implementation exists for review; it does not mean build, scanner,
preparation, launch, or acceptance evidence exists. Whole-repository clean committed-mode
verification remains mandatory before execution. Supervisor, provisioner, and process-probe source
now exists, but no committed full-candidate result, authoritative binary, scanner result, validator
key, runtime home, socket, finalized block, recovery receipt, or `VERIFIED_A2` activation exists.

The binary scanner remains intentionally specific to `aend`, its Go module graph, compiled
reachability, and license capsule; it cannot truthfully stand in for the pinned Go builder image.
The separate builder lane now verifies the exact Docker archive/registry-manifest graph, binds a
bounded Alpine 3.24 advisory-policy adoption, and inventories the exact final-image Go distribution
license input set: 35 files, 67,124 bytes, SHA-256
`ae22947fda273c9c469a6b33ffbb68f234f1fc4100595b9b9c8dad5119f42f42`. The historical Alpine
review remains nonauthorizing, the adoption is limited to the D1A builder snapshot, and no global
zero-advisory, single-SPDX, artifact-conjunction, legal, or distribution claim is made. The exact
source must still be committed and reverified from a clean non-synchronized checkout. The resulting
exact commit must prepare two isolated build lanes, build all three Darwin/arm64 executables twice,
derive the builder identity from all four verified BuildKit material occurrences, acquire the exact
Linux/arm64 builder archive, and run both scanner domains only from owner-private read-only capsules.
The policies and verifiers are source, not scan evidence; raw scanner output and exact private paths
stay outside committed evidence. The TypeScript operator package now contains the production
inherited-channel supervisor plus non-invoked controller and pure auditor source, but it deliberately
does not claim an integrated fixed collector, trusted live PID/fd or listener inspection, coherent
snapshot/restore execution, or an activation entrypoint. Those remain runtime blockers rather than
source-candidate evidence.

### D1A local path and owner boundary

For canonical absolute runtime root `<R>`, the source fixes CometBFT's database directory,
address-book file, and consensus WAL to `<R>/data`, `<R>/config/addrbook.json`, and
`<R>/data/cs.wal/wal`. The activation files are exactly `<R>/config/genesis.json`,
`<R>/config/node_key.json`, `<R>/config/priv_validator_key.json`, and
`<R>/data/priv_validator_state.json`; application state is
`<R>/data/aen-d1a-app-state.json`. Startup retains and rechecks the runtime-root, `config`, and
`data` identities and immutable genesis/node-key/validator-key bytes. After start, a 100 ms monitor
rechecks those anchors and stops the node on drift; the atomically replaced signing-state body is
intentionally mutable.

The boundary is explicitly same-owner. Runtime directories, inherited descriptors, and the local
Unix peer must match the node's effective uid, but another process already running as that uid is
trusted rather than isolated. The database provider still opens the exact data directory by
pathname. The monitor detects anchor replacement and stops the node; it does not claim descriptor-
safe database access or protection from a malicious process with the same uid.

### D1A scanner custody boundary

Preparation creates and seals an owner-only read-only capsule from exact subjects, tools,
databases, license inputs, and path-neutral invocation receipts; it runs no scanner. Execution is a
separate claimed operation that reverifies every bound input before invoking pinned Syft, OSV,
govulncheck, and Gitleaks processes. A second sealed lane invokes pinned Syft and OSV over the exact
builder archive. All six raw outputs remain in their separate private execution states. The public
release inventory may contain only raw identities, literal container-internal locators from the
closed allowlist, path-neutral receipts, and positive SBOM, license, security, and aggregate
projections rederived from the raw bytes. Source now includes owner-private same-filesystem
finalizers, a positive-only evidence materializer, two APFS UDRO create/mount/unmount workflows,
and a cross-domain release-security closure. Active or interrupted claims and pending siblings
block acceptance, synchronized storage is rejected, exact directories remain descriptor-bound,
and filesystem durability barriers order publication. Both mount workflows were statically and
hostile-test verified but have not created or mounted a real image. Preparation and execution
remain unperformed at this checkpoint.

The official Alpine OSV `all.zip` archive was acquired once into owner-private temporary storage as
a nonauthorizing review candidate. That observed candidate is 3,940,269 bytes with SHA-256
`57823a7198c3a2e547c7f25afa21d7b38313d0b36d09bbc11dd2c29e52ba6400`; its bounded expanded tree
contains 4,359 files and 18,635,657 bytes with source-set SHA-256
`3ccefb87f1c9c906b0a5babb6fd52661f0060c48bee73f25d2f09b3feab6cd75`. Strict validation found
4,359 unique advisory IDs and 2,983 Alpine v3.24 affected-package records, with no malformed,
duplicate, traversal, encrypted, ZIP64, linked, special, or bounds-violating entry. The versioned
policy now adopts those exact bytes and expanded-tree identities only for the bounded D1A builder
snapshot scan. The historical candidate review remains nonauthorizing, and neither document claims
global zero advisories or grants activation authority.

### First exact build attempt: preserved fail-closed evidence

The first two-lane execution attempt for committed source
`84f23688c651b8983024c13f391477d6747216f1` stopped before compilation because Docker Buildx
`v0.35.0-desktop.2` does not support `buildx inspect --bootstrap --format`. The attempted output
root and its execution claim remain non-authoritative failure evidence and must never be reused for
a retry. The failed plan's run ID was `efc4a38d5fbf2c156dd4117c3556740a` and its SHA-256 was
`9c855f00d3855590761a5975dcf57c5c341ed33b3092755efd281cf9d7e1be75`; those identifiers preserve
the failed attempt rather than authorizing reuse. No `buildx build` invocation occurred.
Post-failure inventory confirmed that no AEN Buildx builder or builder container remained; no
`aend` binary, scanner result, runtime root, key, genesis, listener, or activation authority was
created.

The supported host contract is an explicit `buildx inspect <builder> --bootstrap` followed by a
machine-readable `buildx ls --format '{{json .}}'` inventory. The inventory projection must bind
the exact builder and node names, `docker-container` driver, pinned BuildKit image digest, BuildKit
`v0.31.2`, endpoint, running status, duplicate-free allowlisted platform set with exact arm64
support, and exactly `--allow-insecure-entitlement=network.host`. Duplicate inventory
rows may be collapsed only when their closed stable projections are identical. Any post-create
bootstrap, projection, or node-inspection failure may remove the builder only after its complete
ownership identity is independently re-proven; otherwise it remains preserved for manual recovery.
That failed attempt required its successor to use a new committed source identity and a fresh
owner-local output root.

### Second exact build attempt: preserved fail-closed evidence

The second two-lane execution attempt used committed source
`55cc282d79c058d67886d4bdb21f099cfc05cb42`, builder run ID
`cf6144588a738d3a8ac83774175d2c4b`, and plan SHA-256
`ce7596eae97243d42abb07f1064f53e15b91e7ddbe504bba03fe81765b394b4f`. Bootstrap created exactly
one temporary lane-A builder and its digest-pinned BuildKit container. Inventory validation then
failed closed, before planned node inspection, because the observed platform set included the
legitimate `linux/arm/v7` and `linux/arm/v6` capabilities while the code allowlist omitted them. No
`buildx build`, compilation, `aend` binary, scanner, AEN node runtime, validator key, genesis,
listener, finalized block, or activation authority resulted; lane B was never created.

Manual containment re-proved the exact planned lane-A identity and remaining container identity.
Container `e6df5098675eeb9df92f59b4de16d276d51670a078ebcff9511229b336211c8a`
and its immutable image identity and configured image matched the pinned BuildKit contract. The
failure finalizer had already removed the private builder record with `host-runtime`; the exact
remaining container was removed manually, and subsequent builder/container inventories proved
absence. That containment does not turn the attempt into release evidence.

The same diagnosis exposed two host-contract defects: Docker 29.6.1 rejects the planned
`docker container inspect --type container` form, and the failure finalizer removed the
attempt-private Buildx configuration with `host-runtime`, preventing normal post-failure
reinspection. The correction removes `--type` and preserves the complete owner-private
`host-runtime` on incomplete execution; a successful complete execution may still remove it.
Preservation grants no authority and does not permit resuming the failed root. That root and its
execution claim remain non-authoritative, non-reusable failure evidence. The subsequent third
attempt therefore required the correction in a new commit and a fresh owner-local output root.

### Third exact build attempt: preserved fail-closed provenance evidence

The third two-lane execution attempt used committed source
`cfb17fe1e7c15c6cceea93fb1cd9444dc410c716`, builder run ID
`0d389b22e7cf5a2c6186216a3701d76e`, and plan SHA-256
`54ed2c10090ef5d6fd16bd55631bee732ae9520cb31e71ad3fef7b5b4073f42c`. Lane A
bootstrapped, passed its exact source and module checks, acquired its dependency closure, and
completed the network-disabled compile. Its local export contained the eight expected lane
outputs, including a 42,249,778-byte `aend`, plus BuildKit's `provenance.json` sidecar. The builder
remained ownership-proven through cleanup, was removed, and was subsequently proven absent. Lane B
never started.

The executor rejected the unexpected sidecar before it could emit an authoritative lane or
two-build receipt. This is a fail-closed diagnostic result, not partial build evidence: the binary
was not executed, scanners did not run, and no AEN runtime, validator key, genesis, listener,
finalized block, or activation authority exists. The failed root, execution claim, lane-A output,
and host-runtime records remain owner-private, non-authoritative, and non-reusable.

The observed Buildx 0.35 contract has two complementary provenance representations. The local
sidecar is an in-toto Statement v1 with a SLSA v1 predicate; the separately captured BuildKit
metadata contains a SLSA v0.2 predicate. The corrected contract parses and cross-binds both to the
same lane, invocation, materials, and exported subjects. Deleting or ignoring either representation
would weaken the evidence boundary and is prohibited. A fourth attempt requires an exact clean
commit containing that correction and an entirely fresh owner-local output root.

## Instruction precedence

The five documents are applied in chronological semantic order, not filename order:

1. dual-ledger/Sacred Input base;
2. DRIL correction;
3. STARK and architecture correction;
4. PoS/tokenomics correction;
5. sovereign-devnet/wallet/assets/art/DEX implementation correction.

The exact SHA-256 tuple is bound by the A0 checkpoint manifest. The final document narrowly turns
AEN from a reservation into a required local devnet. It does not weaken Sacred Input, S0–S6,
UOL/OCL/AEN separation, DRIL noncanonical status, proof nonclaims, provenance, tenant scope, or the
public/real-value owner gates.

### Deployment-sequencing steering supplement

The constitutional five-document tuple above remains unchanged. Two later deployment-sequencing
documents apply separately and conjunctively:

| Precedence | Document                                                                                           | SHA-256                                                            | Effect                                                                                                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1          | `OpenAI_Codex_Steering_Prompt_AGNG_Three_Deployment_Live_Ratchet_and_Blockchain_Integration.v1.md` | `06da620ee6e93f6f76e9ca1cf4feb8f5ea82997e2b5e64db5b81c23e5b190546` | Defines the bounded blockchain and integration evidence ratchet.                                                                                                                                             |
| 2          | `OpenAI_Codex_Addendum_AGNG_Three_Deployment_Live_Ratchet_and_Blockchain_Integration.v1.md`        | `6c52268ed086d987a544eda6b7c1b7ed9deebc7b3eb50b7d8cae23481be99d42` | Corrects only the named parent clauses: introduces D1A and I1, reserves D2 for the full local AEN foundation plus the exact accepted cloud scope, and tightens A1/A2 evidence and runtime-root requirements. |

The parent remains byte-for-byte unchanged. The addendum does not convert documentation into live
evidence or operating authority. Actual repository, runtime, and provider facts supersede its dated
snapshot, and every parent requirement not expressly corrected remains in force.

### AEN-only narrow-supersession map

| Instruction source and clause                                                                   | AEN-only delta                                                                                                                          | Invariant that remains unchanged                                                                                                     |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Dual-ledger/Sacred Input base: S0–S6, private UOL/OCL, publication, receipt, and contract rules | Later addenda permit a separately bounded public/economic AEN domain; they do not convert a private artifact or receipt into AEN state. | Sacred Input, publication consent, anonymous transport, UOL/OCL privacy, provenance, and no input-derived commitment remain binding. |
| DRIL addendum: no-second-chain and noncanonical-index restrictions                              | The later PoS and sovereign addenda supersede the no-second-chain wording only to create AEN as an isolated third domain.               | DRIL remains noncanonical, privacy/cohort gated, owner reviewed, and unaffected by wallets, prices, staking, or market popularity.   |
| STARK addendum: wallet-free private proofs and no per-artifact public transaction               | AEN may reserve separate public economic/artifact statements for separately consented public data.                                      | UOL/DRIL proof registries, witnesses, identifiers, nonclaims, and batch-level private-ledger behavior are not imported into AEN.     |
| PoS/tokenomics addendum: Path A presumption and architecture-only executable flags              | The sovereign addendum selects an eventual native-PoS AEN and requires a real, valueless local devnet rather than only a reservation.   | UOL/OCL stay private QBFT/PoA; public network, real value, bridge, custody, sale, and production economics remain owner gated.       |
| Sovereign-devnet addendum: local implementation exception                                       | AEN may implement local node, wallet, typed-asset, art, and DEX paths in ordered A2–A6 stages.                                          | The exception is AEN-only and does not weaken S0–S6, tenant scope, the Regular Exchange, no-bridge rules, or proof nonclaims.        |

At baseline `317276acc64276da9a688213591de5f36a1acac5`, repository inspection found no
executable UOL, OCL, DRIL, or STARK implementation outside documentation, and this A0/A1 increment
adds none. References to those domains below are inherited architectural constraints, not evidence
that their ledgers, contracts, workers, provers, verifiers, or runtime paths exist or have passed
tests. The AEN STARK file is an inactive reservation and nonclaim registry only.

## Imported lessons, without false closure

- Versioned rollback becomes deterministic genesis, restart, snapshot, backup, restore, and signer-state proof.
- Deleting environment data is not key revocation; validator and wallet keys require explicit rotation, quarantine, and old-state reach analysis.
- A blockchain node is a persistent local process and can never be hosted as an ordinary Netlify Function.
- Small coherent green increments are committed early; no more than one completed green increment remains uncommitted.

Netlify Function metadata, provider skew configuration, aggregate response projection, and the
privileged four-site acceptance proof remain cloud-specific and dormant until their exact provider
surface is touched.

## Deployment ratchet

These labels are evidence states, not additional public deployments or broader authority:

```text
D0  LIVE_PROXY_UNPRIVILEGED
    accepted static zero-authority member proxy; cloud incident OPEN

D1A AEN_CHAIN_BOOTSTRAP_DEPLOYED_AUDIT_PENDING
    one real loopback validator finalizes empty/system blocks
    every user-transaction, wallet, EVM-transaction, precompile, and signing path disabled

D1  BLOCKCHAIN_LOCAL_DEVNET_LIVE_VERIFIED_OPEN
    accepted transactional blockchain-only MVP after the complete D1 live audit

I1  INTEGRATION_CANARY_DEPLOYED_AUDIT_PENDING
    bounded typed local/AEN and cloud/local composition evidence only

D2  FULL_APPLICATION_PREVIEW_LIVE_VERIFIED_OPEN
    committed full local AEN foundation plus the exact cloud/local preview scope
    public AEN and real value remain prohibited
```

D1A is the first runnable A2 boundary but never D1 acceptance. The known base-fee/burn gap may not
delay D1A because D1A exposes no user-transaction authority; it blocks D1 transaction activation.
I1 is the corrected name for the parent's smaller integration canary and never satisfies D2. D2
requires `AEN_LOCAL_FOUNDATION_COMPLETE`, accepted cloud G4 authority for the exact enabled scope,
any D2-required G5/G6 path, separate cloud/local and local/AEN canaries, and all applicable
prohibited-path tests. Without a separately authorized and exercised G7 workflow, D2 must disclose
`provider-free cloud canary only`.

## Deployment delta matrix

This is the sole cross-deployment sequencing matrix. The owner-requirement matrix below remains the
separate product-capability closure record.

| requirement_id                        | source_document                                    | current_status                    | evidence_path_or_live_id                                                                                                                                                                                                                                                                                                 | owner_agent                 | D1_required            | D2_required               | public_network_only | blocking_severity           | next_action                                                                                                                                             |
| ------------------------------------- | -------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- | ---------------------- | ------------------------- | ------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `D0_ACCEPTED_PROXY`                   | Cloud live audit                                   | `ALREADY_EVIDENCED`               | Member deploy `6a5dd33f729238b86b043742`; `docs/CLOUD_LIVE_DEPLOYMENT_AUDIT.md`                                                                                                                                                                                                                                          | Cloud release lane          | no                     | yes, as rollback baseline | no                  | none for D1                 | Preserve unchanged; never infer privileged G4 acceptance.                                                                                               |
| `RATCHET_INPUT_IDENTITY`              | Parent plus source-grounded addendum               | `ALREADY_EVIDENCED`               | Exact SHA-256 pair recorded above and committed at `26787cc9719564393a564510c2a5482f0944669c`                                                                                                                                                                                                                            | AEN integrator              | yes                    | yes                       | no                  | none                        | Preserve the pair without altering the five-document constitution.                                                                                      |
| `A1_POLICY_PIN`                       | Sovereign-devnet addendum plus ratchet addendum §4 | `VERIFIED_COMMITTED`              | Commit `26787cc9719564393a564510c2a5482f0944669c`; `aen/manifests/`, `packages/aen-config/`, ADR-01                                                                                                                                                                                                                      | AEN integrator              | yes                    | yes                       | no                  | none for A2 source          | Preserve the v0 resolver as non-executable; A2 must add a separate versioned runtime contract.                                                          |
| `A1_REPRODUCIBLE_BUILD_EVIDENCE`      | Ratchet §7.2 and addendum §2.1/§10                 | `SOURCE_COMPLETE_PRELAUNCH`       | The frozen source candidate cross-binds both BuildKit provenance forms, all three binaries in both lanes, binary/helper/builder scanner domains, exact license inputs, policy adoption, and crash-safe finalization; focused source gates are green, but no authoritative build/scan has run                             | Build/SBOM lane             | yes                    | yes                       | no                  | D1A blocker                 | Pass the full candidate gate and commit it, then build both lanes from a fresh exact root and execute both scanner lanes.                               |
| `D1A_BOOTSTRAP`                       | Ratchet addendum §3.1/§10                          | `SOURCE_CHECKPOINT_FOCUSED_GREEN` | Transaction-disabled node, exact mutable paths, runtime monitor, point-of-use verifier, journal, supervisor, provisioner, process probe, three-binary release, fixed observed START/RESTART controller, invocation-bound live collectors, and pure receipt auditor exist; no runtime packet or acceptance receipt exists | D1A runtime lane            | yes                    | yes                       | no                  | first live blocker          | Seal this checkpoint, close recovery-maintenance binding, then run authoritative builds/scanners before any loopback activation.                        |
| `D1_FEE_BURN`                         | Ratchet §7.2/§8.3 and addendum §5                  | `CONTRADICTORY_OR_UNSAFE`         | `aen/manifests/economic-parameters.v0.json` records `implementationVerified=false`                                                                                                                                                                                                                                       | Chain economics lane        | yes                    | yes                       | no                  | D1 transaction blocker only | Identify maintained handlers, write the focused ADR, and differentially prove positive 100% native base-fee burn across every enabled Cosmos/EVM route. |
| `D1_TRANSACTIONAL_POS`                | Ratchet §7-§8                                      | `MISSING_REQUIRED_FOR_D1`         | No transactional, staking, governance, second-node, local-four, replay, or supply live evidence                                                                                                                                                                                                                          | Chain core lane             | yes                    | yes                       | no                  | D1 acceptance blocker       | Complete and live-audit the transactional MVP after D1A and fee/burn resolution.                                                                        |
| `I1_TYPED_CANARIES`                   | Ratchet addendum §3.2                              | `MISSING_REQUIRED_FOR_D2`         | No typed loopback adapter, isolated human-confirmation signer, or integration canary                                                                                                                                                                                                                                     | Integration lane            | no                     | precursor only            | no                  | does not block D1           | Run only after D1; label `INTEGRATION_CANARY_DEPLOYED_AUDIT_PENDING`, never D2.                                                                         |
| `D2_FULL_FOUNDATION`                  | Ratchet addendum §3.3                              | `MISSING_REQUIRED_FOR_D2`         | A3-A8 capabilities and accepted exact-scope cloud G4/G5/G6 evidence are absent                                                                                                                                                                                                                                           | AEN and cloud integrators   | no                     | yes                       | no                  | D2 acceptance blocker       | Complete `AEN_LOCAL_FOUNDATION_COMPLETE`, then reconcile exact provider authority and run separate canaries.                                            |
| `D2_PROVIDER_GATES`                   | Ratchet addendum §8                                | `BLOCKED_EXTERNAL_AUTHORITY`      | `docs/EXECUTION_AUTHORITY.md`; exact future gate not yet reached                                                                                                                                                                                                                                                         | Owner checkpoint            | no                     | when reached              | no                  | future D2-only              | Ask only for the smallest missing action-time provider gate; continue independent local work.                                                           |
| `PUBLIC_AEN_OR_REAL_VALUE`            | All controlling documents                          | `DEFERRED_PUBLIC_NETWORK`         | Every current public/real-value flag is false                                                                                                                                                                                                                                                                            | Future public-network phase | no                     | no                        | yes                 | outside D1/D2               | Keep disabled; do not infer authority from D1, I1, or D2.                                                                                               |
| `UOL_OCL_DRIL_STARK_RUNTIME_NONCLAIM` | Constitutional five-document stack                 | `ALREADY_EVIDENCED`               | Architectural obligations and inactive AEN STARK reservation only                                                                                                                                                                                                                                                        | Cross-boundary audit lane   | feature-off tests only | feature-off tests only    | no                  | no runtime claim permitted  | Preserve separation and nonclaims; do not describe nonexistent runtimes as implemented.                                                                 |

## Owner-requirement closure matrix

Only `PENDING`, `PARTIAL`, `BLOCKED`, and `VERIFIED_COMMITTED` are valid states. Configuration,
documentation, schemas, checksums, or mock tests can support at most `PARTIAL`. A row becomes
`VERIFIED_COMMITTED` only when its controlling-packet evidence exists in committed source and has
passed the named real-path verification.

| Owner requirement               | State     | Evidence now and smallest evidence needed to advance                                                                                                                                                                                             |
| ------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sovereign proof of stake        | `PARTIAL` | The Comet-only D1A source binds one power-1 consensus identity but creates no staking state; Cosmos SDK/EVM PoS, delegation, finality receipts, and slashing transitions remain absent.                                                          |
| One active local node           | `PENDING` | No node, process, finalized block, health proof, restart, or restore evidence exists; A2/D1A must supply the one-command loopback `local-one` bootstrap with user transactions disabled.                                                         |
| Future node deployers           | `PENDING` | No deployer bundle, `local-four` profile, second-node join, state agreement, or operator runbook exists.                                                                                                                                         |
| Wallet creation                 | `PENDING` | No isolated signer, built-in wallet, backup/restore/send flow, or secret-boundary canary test exists.                                                                                                                                            |
| External wallet                 | `PENDING` | No compatible connector, chain-ID check, direct-human signature, or disconnect E2E exists.                                                                                                                                                       |
| Native token                    | `PARTIAL` | The devnet denomination and native-only policy are reserved; the EVM representation is deliberately unselected and no bank/EVM balance or supply reconciliation exists.                                                                          |
| User-created tokens             | `PENDING` | No fixed/capped factory, UI, transfer/trade path, or native-authority bypass test exists.                                                                                                                                                        |
| Decentralized exchange          | `PENDING` | No AMM/router, deployment, pool/liquidity/swap state, UI, or invariant/fuzz evidence exists.                                                                                                                                                     |
| Unique-art exchange             | `PENDING` | No `ArtifactExchangeV0` implementation or list/cancel/buy evidence exists.                                                                                                                                                                       |
| Fully on-chain art              | `PENDING` | No consensus-native artifact module, canonical-byte storage, offline reconstruction, or content-complete snapshot proof exists.                                                                                                                  |
| Ordinals/Taproot lessons        | `PENDING` | No repository-native typed-ownership, commit/reveal, tagged commitment, or artifact-never-fee property implementation exists.                                                                                                                    |
| Founder/originator allocation   | `PARTIAL` | A nonzero test-only founder class and separate validator fixture exist; resolved addresses, enforced locks, owner-wallet handoff, and real-chain reconciliation remain absent.                                                                   |
| Native-only security/governance | `PARTIAL` | D1A source exposes one empty-block ABCI module and no messages/precompiles/economic state; actual-binary attestation and transactional D1 bypass/fuzz evidence remain absent.                                                                    |
| Transaction burn                | `BLOCKED` | The selected upstream default does not satisfy the required positive 100% native base-fee burn; a maintained handler and successful/reverted Cosmos/EVM supply tests are required.                                                               |
| dApp capacity                   | `PENDING` | No narrow SDK, sandboxed example dApp, public-state read, human-signed action, or host-capability denial test exists.                                                                                                                            |
| STARK continuity                | `PARTIAL` | Disabled AEN-only statement reservations and nonclaims exist; no prover, verifier, program/version binding, or proof test exists.                                                                                                                |
| Privacy/ledger separation       | `PARTIAL` | Strict cloud-envelope and bundle-source tests reject AEN RPC/transaction/wallet/signer bindings; no running-chain cross-domain database or network scan exists.                                                                                  |
| Actual commitment               | `PARTIAL` | The last-executed D1A source remains `cfb17fe1e7c15c6cceea93fb1cd9444dc410c716`; source checkpoint `abb3fbd7bf5d738af6d58c216ee3b9c582a38359` is clean, committed, and nonauthorizing, with no authoritative build/scanner or activation result. |

## Active critical signals

The upstream `evmd` example is not an acceptable AGNG node unchanged: it compiles IBC, `authz`, and
`feegrant`, enables every static precompile, includes known test keys, and carries unsafe/non-loopback
development defaults. Cosmos EVM is also pre-1.0. AEN therefore needs repository-native strict app
wiring and remains local-only.

The selected stack's documented default distributes EIP-1559 base fees, while the governing AEN
contract requires every included user transaction to pay a positive native base fee and burn 100%
of that component. `economic-parameters.v0.json` marks this handler unverified, so no user-transaction
surface may activate until D1 proves a maintained, audited-compatible implementation. This blocks
that authority through D1 only; it does not block custom app wiring, deterministic genesis, or the
nontransactional D1A first-block, restart, socket, and recovery work.

## Guarded D1A controller checkpoint and forward slice

The guarded controller/auditor source checkpoint was committed and published on the private
`codex/aen-sovereign-devnet` branch as
`8bfc50bae2562f7de7851d0fb54115898eb7acbd`. Pull-request CI for that exact commit failed only in
the inherited-supervisor test fixture: it passed a macOS-specific `/private/tmp` template to
`mkdtemp`, while the Linux runner has no `/private/tmp`. All 165 preceding test files passed before
the 33 fixture-dependent cases reached that path. The fixture now derives and canonicalizes the
platform temporary directory. This is a bounded portability correction; it is not runtime,
listener, signer, or activation evidence, and the older successful CI run does not validate the
new correction until a later checkpoint is committed and rerun.

Forward implementation continues by consequence rather than by treating every coherent dirty
slice as a stop condition. The authenticated FD4 shutdown boundary, exact child-death receipt,
atomic authority-`NONE` recovery-maintenance fence, and native Darwin per-process socket inventory
and fixed internal listener/route/finality collection are source-complete and focused-green. The
native inventory uses bounded
`PROC_PIDLISTFDS`/`PROC_PIDFDSOCKETINFO` passes bracketed by exact process identity; its ABI offsets
were independently checked against the installed macOS SDK and exercised against a real loopback
listener. Each collection is bound to a fresh collector-minted invocation identity throughout its
native and high-level receipt chain. None of those facts claims that the controller has actually
collected live listener, route, finality, stopped-checkpoint, restart, backup, or restore evidence.
The recovery-maintenance source binding is closed by the v3 runtime-auditor packet contract: it
requires one exact completed authority-`NONE` maintenance record, verifies that record's digest and
four distinct typed receipt identities, and binds its clean-stop, controller-completion, backup,
restore, fencing, and continuity evidence to the exact restarted session. The authoritative
build/scanner gates remain the immediate source-to-live boundary, and no AEN node or signer
authority has been activated.

The v3 runtime auditor is likewise a nonexported, source-only consistency checker and remains
`D1A_DEPLOYED_AUDIT_PENDING_ONLY` / `NOT_CLAIMED`. All three mandatory MAIN source integration
gates are now closed: controller and supervisor completion domains advance coherently to v2; the
controller owns an invocation-bound transcript proving two distinct ordered native listener
observations rather than accepting a self-digested snapshot relabeled at another height; and
continuity/backup/restore evidence binds an exact completed authority-`NONE`
recovery-maintenance record plus its four typed receipt hashes rather than an opaque caller-supplied
fence digest. A future runtime evidence writer must obtain that record through the durable signer
registry read path; the pure auditor validates its copied closed record and never treats the copy as
an authority grant. Public SHA-256 receipt domains remain same-owner consistency evidence, not
authentication or acceptance authority. This source closure does not supply a runtime packet,
authoritative build, scanner, deployment, or acceptance receipt.

### Active targeted STOPPED repair contract

- Deliverable and acceptance: an authenticated FD4 stop at any idle or GRANTED signing boundary
  either completes the already-granted exchange, emits one exact durable STOPPED checkpoint, and
  exits unsignaled with code 0, or fails closed without a clean receipt. A real Go-child
  stop-after-GRANTED test is the discriminating acceptance case.
- Evidence and causal seam: the single v2 gate owns an explicit phase oracle. A stop before grant
  returns one sequence-bound `STOPPING` response without invoking the signer callback; a stop after
  grant drains the exact END/`COMPLETED` exchange before admitting no further BEGIN. FD6 remains a
  retained duplex authenticated socket: the child writes one canonical STOPPED frame and cannot
  exit cleanly until it receives one supervisor ACK bound to that frame's SHA-256 and then EOF.
- Disposition: `TARGETED_REPLACEMENT`. The earlier one-way-pipe proposal is disproven because a
  pipe EOF or child-close callback cannot prove that the supervisor parsed and accepted the exact
  evidence before child exit, and descendant-held writers can obscure closure. The implemented
  retained duplex FD6 ACK edge supplies that missing causal proof while preserving the existing
  inherited-channel topology, durable signer state, and descendant-writer defense; no second
  protocol, state owner, service, dependency, feature flag, or public interface is introduced.
- Affected contracts: FD4 stop linearization, FD3 granted-operation completion, FD6 evidence
  ordering, exact uncommitted-genesis application identity, and committed HRS reachability. The
  activation capsule, bound genesis, STOPPED evidence, and auditor now carry one deterministic
  `genesisAppHashSha256`; checkpoint zero must report that exact hash. A committed checkpoint at
  height H accepts only H/round/step=3 or H+1/round/step=1..3 signer state, while checkpoint zero
  accepts 0/0/0 or height 1/round/step=1..3.
  Rollback is the pre-checkpoint source commit because no node or signer authority has activated.
  Verification is the focused Go/TypeScript hostile matrix followed by the mandatory repository
  gates. No temporary growth exception is open.

### Self-reductive v3 pre-baseline completion receipt

- Governance: `agng-self-reductive-code-envelope-v3-final`, SHA-256
  `fbbc6d55d99546f5f8074e3be83fb7f6ab9ccdc7de44478b66e8fc9dcd55cb92`, is the sole operative
  envelope instruction. Its v1 and v2 predecessors are non-operative. This is development
  governance, not a recovery trigger, deletion authority, or runtime self-modifier.
- Measurement boundary: no owner-approved `CODE_ENVELOPE_BASELINE` exists. The prompt arrived after
  this branch already contained an uncommitted D1A controller/auditor increment, so there is no
  truthful clean pre-repair tree from which to attribute the targeted STOPPED delta alone. The only
  reproducible observation is the complete affected active-production surface from committed HEAD
  `8bfc50bae2562f7de7851d0fb54115898eb7acbd` to this worktree: 15 files / 14,152 authored lines
  before and 18 files / 19,187 authored lines after, a checkpoint-wide delta of +3 files / +5,035
  lines. It excludes tests, fixtures, documentation, configuration, audit history, and generated
  artifacts. It includes broader pre-existing uncommitted work and is neither a formal baseline nor
  a task-attribution claim.
- Disposition and seam: `TARGETED_REPLACEMENT`. The smallest defective causal seam was the existing
  inherited lifecycle protocol. Its one-way STOPPED proposal and v1 gate were retired; one v2
  FD3/FD4/FD6 protocol now owns pre-grant STOPPING, granted-operation drain, exact STOPPED evidence,
  hash-bound ACK/EOF, and clean child exit. No compatibility pathway remains active.
- Reuse and rejected alternatives: the existing supervisor, signer lease, provisioned Go runtime,
  process probe, activation capsule, and durable signer state remain authoritative. `NO_CHANGE` was
  rejected by the missing causal proof; configuration and composition could not make a one-way pipe
  prove supervisor acceptance; a second protocol, controller, queue, service, or signer state owner
  would have created competing authority.
- Semantic before/after: the measured affected surface has three additional internal implementation
  files and no new executable entrypoint, state owner/writer, external runtime dependency, external
  service, feature flag, or parallel active protocol. The speculative recovery-maintenance alias
  façade was deleted; its tests import the one authoritative signer-lease/schema flow. Public/root
  contract changes are explicit rather than hidden: maintenance receipt schemas/types are exposed by
  the pre-existing schema wildcard; transition and journal contracts advance to their maintenance-
  aware v2 forms; `InheritedSupervisorClosedReceipt` advances from v1 to v2; Go exports the exact
  operator-stop sentinel and listener-inventory API. Those versioned surfaces bind the single
  lifecycle/controller proof and do not create another authority path. Legacy v1 literals remain
  solely as hostile rejection fixtures.
- Verification and rollback: all AEN Go packages pass once against the final source, and the full
  AEN operator suite passes 13 files / 238 tests. The added actual compiled-`aend` pre-GRANT case
  exposed and then closed every pre-start stop rewrite: zero signer callbacks,
  STOPPING/STOP_DRAINED, a durably reread height-zero checkpoint, hash-bound FD6 ACK/EOF, unsignaled
  exit 0, and a dead PID. Independent adversarial re-review reports no remaining P0/P1 lifecycle
  finding; independent envelope re-review likewise reports no P0/P1 after the alias removal,
  interface disclosure, exact recount, and source-lock reconciliation. The complete split
  pre-commit gate is green: format, lint, all package typechecks, knowledge verification, AEN
  configuration verification, 285 portable release tests with two intentional skips, the full Go
  module graph/vet/ordinary/race/cross-build gate, 1,591 repository tests with 18 intentional skips,
  all four production builds, and both Playwright browser flows. At source checkpoint
  `abb3fbd7bf5d738af6d58c216ee3b9c582a38359`, the regenerated source lock verifies as
  `CLEAN_COMMITTED_SOURCE_BOUND`, source-set SHA-256
  `05383276bc4a8b2ef6eef492734255041ad5b094fd0911d0151109b5d5bb8b04`, source-lock SHA-256
  `3746746caca2f01fea2db6fe451b5ed868d303deb74fe4d011025f2f679d2e15`, and activation authority
  `NONE`. Rollback remains candidate parent `8bfc50bae2562f7de7851d0fb54115898eb7acbd` because no
  node, signer authority, provider mutation, or deployment was activated. The canonical post-commit
  `test:all` run and remote CI remain the next mandatory checkpoints.
- Envelope status: the formal `REDUCED | NEUTRAL | TEMPORARILY_EXCEEDED_APPROVED` classification is
  not applicable until the owner approves a stable full-live baseline. The truthful current label is
  `PRE_BASELINE_TARGETED_REPLACEMENT`; it opens no temporary-growth exception and does not pre-approve
  any permanent envelope increase.

### Linux CI retained-path portability closure

- Exact evidence: GitHub Actions run `29915933293`, job `88909665078`, tested committed source
  `7e2ed122b27034fbc602c9a23092005b0e2d608b`. Its single aggregate check failed in the two
  parameterizations of the retained-executable-path attack test after 1,597 other tests passed and
  10 were skipped. Because `test:all` is an ordered chain, that run did not reach its build or
  Playwright stages and is not accepted as a complete gate.
- Root cause and consequence: the test applied a Darwin-only premise on Linux. Darwin intentionally
  retains one owner-only launch pathname through both executable proofs and until the first
  authenticated BEGIN/runtime-readiness boundary, before GRANTED; Linux intentionally unlinks the
  snapshot, proves `nlink=0`, and executes the inherited descriptor via `/proc/self/fd/5`. The Ubuntu
  runner therefore supplied `launchPath: null`, and the test's own
  non-null assertion failed before either hostile mutation reached the intended fail-closed boundary.
  Three independent read-only reviews found no production supervisor defect or second masked test
  failure.
- Targeted correction: the two retained-path substitution/rewrite attacks now run only on Darwin.
  The adjacent cross-platform hostile-source test explicitly proves that Linux exposes no launch
  pathname while continuing to execute the authenticated unlinked descriptor snapshot. No
  production implementation, authority path, compatibility route, feature flag, or dependency was
  added or changed.
- Local closure: the exact Node `24.18.0` / pnpm `11.13.0` package typecheck passes, and the complete
  unrestricted AEN operator suite passes 13 files / 238 tests. A sandboxed attempt that denied
  `/bin/ps`, AF_UNIX listeners, and loopback binds is excluded as invalid environment evidence. A
  fresh full repository gate and exact-SHA GitHub CI rerun remain mandatory before this portability
  correction is accepted.

## Ethos checkpoint

- Increment: `D1A_FIXED_LIVE_OBSERVER_SOURCE_CHECKPOINT`; node, exact path/anchor monitoring,
  strict point-of-use A2 materialization, consumed-once activation journal, inherited-channel
  supervisor, fresh-root provisioner, high-resolution process probe, three-binary reproducibility,
  positive-only scanners, crash-consistent publication, APFS capsule workflows, and cross-domain
  closure, fixed invocation-bound observed START/RESTART controller, and pure receipt auditor exist
  in this source checkpoint.
- Minimum authority: local repository and isolated disposable test/build resources only.
- Temporal evidence: the bounded focused source gates recorded in the milestone audit are green;
  neither the full candidate gate, authoritative build, scanner preparation/execution, runtime
  preparation, nor live-chain evidence exists yet.
- One stopping signal: no node is authorized or supported to start until this
  recovery-maintenance binding close is committed, the exact candidate is
  authoritative-build/scanner verified, and it is ready to produce coherent live restart and
  offline-recovery receipts.
- Deferred cloud work: all seven rows retain their recorded states and triggers.
- Next live action: validate the final committed source from a fresh owner-private non-synchronized
  clone before authoritative builds, scanners, or the supervisor-controlled D1A runtime.
