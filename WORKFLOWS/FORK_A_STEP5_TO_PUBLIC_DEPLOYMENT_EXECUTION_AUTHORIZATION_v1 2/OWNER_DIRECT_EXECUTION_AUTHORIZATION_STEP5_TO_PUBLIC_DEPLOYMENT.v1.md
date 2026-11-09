# Direct Owner Execution Authorization — Step 5 through public deployment

Version: `1.0.0`  
Owner: `Edgar de la Cruz`  
Profile: `AGNG_AEN_VALUE_V1`  
Chain ID: `agng-aen-value-1`  
Authority state when activated: `DIRECT_OWNER_AUTHORIZED_FOR_STEP5_THROUGH_PUBLIC_PRODUCTION_DEPLOYMENT`

## 1. Why this authority exists

The Step-4 non-effect boundary was a sequencing safeguard. It prevented an executable-freeze acceptance from silently becoming a deployment command before the deployment topology, credentials, provider targets, rollback, and public checks existed. It was not a decision to stop the project.

I intend the project to proceed from the exact accepted Step-3/Step-4 freeze to a real, running blockchain ledger, a real locally hosted bridge/application process, a real Supabase production data/auth layer, and a real public Netlify application. I will oversee the process and its recorded results, but ordinary phase transitions do not require me to issue a new trigger.

## 2. Activation

This authorization becomes active when I provide or paste this complete contract into an AI session authenticated as my local Owner channel, or place this package into that session with an explicit instruction to execute it.

Activation does not waive preconditions. Before any live effect, the executing AI must:

1. verify this package and its embedded Steps 3–4 package;
2. locate exactly one `STEP3_EXECUTABLE_FREEZE_GREEN` result and its exact `ACCEPT_EXACT_EXECUTABLE_VALUE_PROFILE_FREEZE_ONLY` Step-4 acceptance;
3. prove the Step-4 digest set equals the candidate bytes to be deployed;
4. bind their hashes, the deployment topology, provider project/site identities, source commit/tree, migration set, production build, rollback plan, and this authorization hash into one immutable deployment intent; and
5. write and reread that intent before starting a live effect.

If any accepted byte changes, the AI must rebuild/retest and issue a replacement deployment intent. It must not deploy a candidate that Step 4 did not accept.

## 3. Authority granted

Once the activation and preconditions above are satisfied, I authorize the AI, acting as my technical execution facility, to perform the complete critical path without asking for routine phase approvals:

- inspect the real local repository, application, Git state, operating system, installed services, existing Netlify link, existing Supabase link, DNS state, and local credential facilities;
- create an isolated deployment worktree/branch and bounded local commits, preserving unrelated work;
- implement or repair the Netlify client/functions, Supabase migrations/RLS/grants/auth configuration, local ledger bridge/worker, health/readback APIs, service definitions, monitoring, backup, rollback, and deployment tooling;
- install pinned project dependencies and supported CLIs after version/help/changelog discovery and lockfile verification;
- create or reuse a Supabase project in my authenticated account and apply the exact reviewed migration set;
- create or reuse a Netlify project in my authenticated account, set environment variables with exact scope/context, deploy previews, and publish the passing production deployment;
- create production-only local homes, service users where supported, filesystem permissions, launchd/systemd service definitions, logs, backups, restart policies, and required bounded power/availability settings;
- install and start the exact accepted `agng-aen-value-1` binary and genesis as an Owner-controlled production ledger;
- run the local bridge outbound to Supabase while keeping validator RPC and signing material off the public internet;
- create, store, rotate, and invoke application credentials through the OS keychain/provider secret store without printing or committing them;
- execute the one exact production canary ledger transaction defined below;
- cut the public Netlify site from preview to production after all gates are green;
- monitor the deployment, automatically diagnose ordinary failures, and automatically rollback or isolate a failed cutover; and
- create the final public deployment receipt, URLs, service identities, hashes, evidence, and recovery instructions.

This is affirmative deployment authority. The AI is not to interpret earlier `install=false`, `start=false`, `sign=false`, `broadcast=false`, or `cutover=false` fields as a permanent prohibition. Those fields remain true descriptions of the Step-4 record itself. This later contract supplies the separately required Step-5-and-beyond authority for the exact deployment intent.

## 4. Autonomous progression law

After activation, a green phase automatically authorizes entry into the next phase. The AI must not pause merely because a checklist item moved from preparation to execution.

The AI may request my interaction only when a third party or physical security device requires a human ceremony that the AI cannot lawfully or technically complete, including:

- Netlify or Supabase OAuth login, MFA, CAPTCHA, account recovery, or organization invitation acceptance;
- a hardware-wallet, secure-enclave, or OS keychain confirmation that deliberately requires physical presence;
- a provider terms, identity, tax, or billing confirmation; or
- a paid purchase not covered below.

Such interaction is authentication or external confirmation, not a new design decision. The AI must initiate the correct flow, tell me only the exact action required, wait, verify success, and resume automatically.

## 5. Default decisions that do not require a question

To remain on the shortest legitimate path, the AI shall:

- reuse an already-linked suitable Supabase/Netlify project when its identity and ownership are unambiguous; otherwise create a new project in the currently authenticated Owner account;
- use an available free or already-paid-within-plan resource; it may not initiate a new paid plan, domain purchase, or usage commitment without an exact price confirmation;
- use the production `*.netlify.app` URL as the legitimate public URL when no already-controlled custom domain is ready; custom-domain work is not a launch blocker;
- use the existing application framework and pinned package manager instead of rewriting the app;
- use the locally hosted node and outbound bridge as the first integration topology, but expose only a public read-only pilot until the production-custody and independent-validator gates below are green;
- expose no validator RPC publicly; expose public ledger status only through an authenticated/read-only application gateway or a separately hardened non-validator node if one already exists;
- keep the public Supabase key/publishable key in browser code only with exact RLS and grants; keep secret/service-role/database/bridge/validator/signer material out of the browser and Git;
- treat the chain as authoritative for value effects and Supabase as auth, intent queue, application data, and repairable projection;
- use an idempotent queue/outbox with explicit `PENDING`, `CLAIMED`, `BROADCAST`, `COMMITTED`, `REJECTED`, and `RECONCILIATION_REQUIRED` states; and
- deploy the smallest complete public product that proves the accepted system, rather than expanding features during deployment.

## 6. Current-state reconciliation and prerequisite authority

Before Step 5, the AI must reverify and seal a successor status receipt recording:

- Step 1 is complete with seven exact public addresses and zero private material;
- Step 2's earlier `step1_owner_hrp_and_seven_public_addresses_bound=false` is stale because Step 1 completed later; the original record is preserved and the successor receipt supersedes only that status assertion;
- the full required AEN suite is not green until `processprobe.TestDarwinRealMachOProcessExecutableMatchesRetainedVnodeAndBytes` passes hermetically without hiding, skipping, or weakening the test;
- deployment work waits until the admitted V3 host-load predicate is sustainably below `4.0` and the hermetic-host gate is active;
- the managed Netlify capability fence is not bypassed through `/opt/homebrew/bin/netlify`, `ntl`, aliases, copies, or renamed binaries; the AI must obtain and record an exact, time-bounded capability activation and re-quarantine after provider work; and
- Event A remains unconsumed and Event B merely available unless an admitted operation explicitly selects one.

This contract authorizes the AI to repair the process-probe harness, reduce only in-scope deployment load, wait and remeasure, create the immutable Step-2 successor receipt, and initiate the exact capability ceremony. It does not authorize killing unrelated Owner work or bypassing a managed deny.

## 7. Custody and validator-independence gate

The five current key-backed roles reside in an `OWNER_BOUND_ISOLATED_LOCAL_SIGNER` and the recorded `independent_multisig_or_hardware_claim` is false. Together with a single validator, this is adequate only for local G1/integration and a public read-only pilot. It is not sufficient for public multiuser mutation or real-value production.

Before any public value intent, signing, canary broadcast, or claim of `FORK_A_PUBLIC_DEPLOYMENT_GREEN`, the AI must produce and independently verify:

1. `PRODUCTION_CUSTODY_GREEN`: hardware-backed or independently controlled multisig custody for every admitted value-bearing key role, with recovery, quorum, separation of duties, and zero secret export;
2. `VALIDATOR_INDEPENDENCE_GREEN`: the validator set and failure domains required by the admitted local V2/§B9 law, with `BFT_FAULT_TOLERANCE >= 1`, independently administered consensus identities, and no duplicate validator key or signing-state use; and
3. exact agreement between the production custody addresses/identities and the Step-1/Step-3/Step-4 lineage.

If production custody changes an account address, validator identity, genesis, or any accepted digest, the AI must create a superseding Step-1 binding and repeat Steps 3 and 4 for the changed bytes before returning to Step 5. It may initiate hardware-wallet setup, multisig participant enrollment, validator invitations, and independent-attestation ceremonies, but a physical device touch, outside participant acceptance, paid host purchase, or provider identity ceremony remains a narrowly stated external dependency.

For a conventional Byzantine-fault model, tolerating one faulty validator normally requires four independently operated validators (`3f+1`). The local admitted law controls if it is stricter. Multiple processes, keys, or VMs under one person/host/failure domain do not create independence.

## 8. Deployment topology and truthful claims

The first legitimate externally visible milestone is a public read-only pilot. It may display authenticated application data and bounded ledger status, but it has no public value-intent creation, signing, broadcast, funding, exchange, or custody path. Its status is `FORK_A_PUBLIC_READ_ONLY_PILOT_GREEN_AWAITING_PRODUCTION_CUSTODY`.

The final topology uses the admitted independently operated validator set and production custody. It may be described as live only to the extent proven by its recorded fault tolerance and administration; no unproved decentralization claim is permitted.

```text
public Netlify client
  -> Supabase Auth + RLS-protected application/intent tables
  -> outbound-polling local bridge worker
  -> private admitted AGNG application/Comet RPC topology
  -> agng-aen-value-1 committed block
  -> authoritative receipt/readback
  -> Supabase projection
  -> public UI confirmation
```

Validator consensus keys, node private keys, and account signing keys remain in their admitted independent custody systems. The browser never receives them. The read-only pilot cannot submit value intents. The final application may expose only the exact canary path until a later product-mutation authority exists; this contract does not create exchange listing, arbitrary user wallets, or third-party fund custody.

## 9. Exact canary authority

Only after the host/process/capability, preview, database, bridge, blockchain, rollback, `PRODUCTION_CUSTODY_GREEN`, and `VALIDATOR_INDEPENDENCE_GREEN` gates are all green, I authorize exactly one idempotent end-to-end production canary:

```text
source allocation class      = DEVNET_LIQUIDITY_FIXTURE
destination allocation class = DEVELOPER_CONTRIBUTOR_ALLOCATION
denom                        = aagng
amount                       = 1
maximum fee                  = the exact minimum admitted by the accepted transaction policy,
                               but not more than 1000000000000 aagng
duplicate committed count    = 0
expected committed count     = 1
```

The AI must bind the exact source/destination addresses from Step 1, use a precomputable idempotency key, compare pre-balances and sequence, sign through the admitted local signer, broadcast once, require a committed block and authoritative readback, compare the Supabase projection, and prove the final supply is unchanged. Unknown outcome forbids a second broadcast until reconciliation establishes whether the first committed.

No other live transfer, mint, burn, delegation, funding, or exchange effect is authorized by this contract.

## 10. Provider and spending boundary

Authorized without another approval:

- free-tier resource creation;
- use of resources already covered by an existing paid plan;
- normal zero-dollar preview and production deploys;
- the canary transaction above; and
- local disk, CPU, memory, and network use reasonably necessary for the deployment.

Not authorized without one exact additional confirmation:

- a new paid subscription, metered commitment, cloud VM purchase, custom-domain purchase, paid add-on, or third-party service charge;
- a market listing, token sale, liquidity-pool deposit, fiat/crypto exchange connection, or custody of third-party funds;
- a new validator or outside peer whose identity was not admitted in the production-custody/validator intent; or
- any material transfer beyond the exact canary.

The absence of a custom domain does not block the public read-only pilot. The absence of independent production custody or validator failure domains does block public mutation and the canary, even if the local node is healthy.

## 11. Security invariants

- Never print, chat, log, commit, archive, or place in evidence a seed, mnemonic, private key, keystore, validator key, database password, service-role/secret API key, Netlify token, refresh token, or bridge secret.
- Never expose CometBFT unsafe RPC methods. The validator RPC listener remains loopback/private.
- Use a distinct production chain home, database schema/migrations, Netlify contexts, Supabase project, and service identity. D1A remains disjoint.
- Enable RLS on every exposed table and use explicit grants plus ownership/role predicates. Authentication alone is not authorization.
- A database row or HTTP `200` never proves a ledger effect. Only committed-chain readback does.
- Every mutation uses an idempotency key, bounded retry, authoritative readback, and durable audit lineage.
- Every production binary/config/migration/client bundle equals its admitted hash.
- Secret scanning remains enabled; a secret finding causes quarantine and rotation, not safelisting by default.

## 12. Failure, rollback, and recovery authority

The AI is authorized to rollback automatically when a post-cutover invariant fails. Rollback means:

- stop accepting new value intents and place the public UI in an accurate maintenance/read-only state;
- stop or quarantine the bridge while preserving its queue and unknown-outcome reservations;
- restore the previously green Netlify deploy;
- revert application routing/configuration through the precomputed rollback mechanism;
- preserve chain/database evidence and never reset, delete, double-sign, or rebroadcast an unknown transaction;
- keep the blockchain running when it is healthy and the failure is above the ledger layer; and
- write a failure receipt and exact resume condition.

The AI may not solve a production failure by deleting chain data, running an unsafe reset, replacing genesis, disabling RLS/secret scanning, exposing validator RPC, or minting replacement value.

## 13. Terminal conditions

Deployment is complete only when all are true:

```text
accepted_step3_step4_lineage_verified
step2_successor_status_reconciled
hermetic_host_processprobe_and_capability_green
production_custody_green
validator_independence_green
production_blockchain_service_green
supabase_migrations_rls_grants_auth_green
local_bridge_idempotency_and_restart_green
netlify_preview_and_production_green
exact_one_canary_committed_and_projected
public_https_application_and_ledger_readback_green
rollback_backup_monitoring_and_reboot_recovery_green
zero_secret_or_cross_profile_effect
```

The terminal status is:

```text
FORK_A_PUBLIC_DEPLOYMENT_GREEN
```

The AI may stop before that only for an unavailable exact Step-4 freeze, unrecoverable source/state corruption, a confirmed secret/security incident, an unavoidable paid purchase awaiting confirmation, or a provider/physical authentication ceremony awaiting me. Ordinary errors are work to diagnose and resolve.

If the custody or validator dependencies are not yet fillable, completion of every safe read-only phase produces the truthful interim terminal:

```text
FORK_A_PUBLIC_READ_ONLY_PILOT_GREEN_AWAITING_PRODUCTION_CUSTODY
```

That interim status is forward progress, not full deployment, and it never satisfies the exact canary or public-mutation predicates.

## 14. Material expansions remain separately governed

After `FORK_A_PUBLIC_DEPLOYMENT_GREEN`, the AI may monitor, repair, restart, reconcile projections, and perform zero-value/read-only checks under this authority. New transfers, mint/burn, public third-party custody, exchange listing, new validator membership, public validator RPC, paid infrastructure, custom-domain purchase, or material application scope requires a new exact authorization.

This contract expresses my will to deploy. Its safeguards define how deployment is completed truthfully; they do not convert deployment into an indefinitely deferred possibility.
