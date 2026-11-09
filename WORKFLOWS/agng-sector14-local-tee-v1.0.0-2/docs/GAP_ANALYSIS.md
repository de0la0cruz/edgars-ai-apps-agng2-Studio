# Gap analysis

## Predecessor-to-successor closure

| Prior gap | Sector 14 closure | Residual limit |
|---|---|---|
| Nonce echo has no hardware identity | Persistent Secure Enclave P-256 signature and pinned public-key fingerprint | Compromised host may invoke an unattended key; signed measurements can still be dishonest |
| Wall-clock TTL is mutable and drifts | Absolute `mach_continuous_time` deadlines with timebase binding | Host kernel controls observations; no execution while powered off |
| No missed-hour record | Typed gap and no-backfill rule | A later valid slot cannot erase historical incompleteness |
| A partial due-time execution could be resumed late | G0-admitted stale-binding closure preserves partials, typed root/aggregate gaps, and absolute-cadence successor CAS without a public commitment | Does not create an on-time proof after a real outage |
| A later finality could mask a newer failed local state | Four-branch newest-source current-LIVE selector and separately named historical finality | Still relies on measured G0/database custody |
| Runtime drift after cutover could leave cached green | Append-only runtime-health chain; only fresh current-boot `RECOVERED` is `CONVERGED` | Does not protect the host from privileged compromise |
| No measured state | Exact admitted executable/config/plist/image/package/code-signing digests | Not a complete runtime-memory measurement |
| One-process acceptance | Three host-signed root-labeled envelopes, native signer, watchdog, and hardened Docker PRECHECK/POSTCHECK | All remain subordinate to the same physical host and one SEP key |
| Local storage rollback | Finalized public predecessor and boot-transition comparison | Digest cannot restore deleted private evidence |
| Broadcast confused with finality | Sector 12.5 code-zero/readback/light-client/AppHash gate | Depends on chain liveness and trust assumptions |
| Hourly human ceremony would block automation | Exact Owner-adopted standing policy for one message class | Policy/key/cutover/exception changes still require fresh ceremonies |
| Possible public data leak | Frozen per-root/aggregate allowlists, known private-value/pattern scan, and 8,192-byte ceiling | Production release-path binding and negative canaries remain activation gates; new data classes require a successor |
| 16 GiB host threatened by per-agent VMs | One tiny native pair and one capped verifier container | Docker Desktop's global VM has its own baseline memory cost |

## Deliberate non-goals—not unresolved implementation gaps

- protecting agent memory from a compromised macOS kernel;
- remotely attesting arbitrary application execution through Apple's SEP;
- proving correctness or identity of remote model inference;
- creating an always-running clock during power loss;
- allowing Air to approve or sign;
- creating a new AEN ledger or replacing Cosmos finality;
- turning Docker, Virtualization.framework, hashes, or code signing into a TEE
  claim.

## Production seams that must be closed at activation

The package must remain non-live until evidence proves every item below. A
reference unit test or interface name is not proof that the physical-host seam
is bound.

| Seam | Required closure |
|---|---|
| PRECHECK binding | Docker receives the exact adopted policy/host-binding and measured runtime bytes; every field in the architecture comparison matrix matches without optional omissions. |
| G0 write custody | The live adapter authenticates the bound `MINI/G0` writer and atomically admits all three roots/aggregate against the current AEN head, epoch, and fence. The reference memory store is never live authority. |
| Public minimization | The bound release path invokes the exact measured allowlist/private-value/pattern scan and 8,192 canonical-byte maximum before Cosmos signing. |
| Chain proof | The bound Sector 12.5 adapter validates the exact binding/proposal/approval/release/attempt/finality artifact set; Sector 14 merely joins its typed receipt. |
| Signer invocation | The native signer remains exact-schema/domain restricted, but this package provides no caller-authenticated XPC enclave. Same-user/authorized-service invocation risk is disclosed as an out-of-profile activation caveat. |
| Stable versus mutable binding | Host/runtime digests and the durable directive contain stable adoption/schedule/predecessor floors. Current per-slot AEN/finality comes only from the due-time G0 exact-PEM Ed25519 execution-binding receipt plus commit-time extension/no-conflict checks; ordinary progress must not rewrite activation bytes. |
| Durable slot race closure | The G0 directive-admission receipt proves schedule-event ancestry; `bindPendingDirectiveForExecution({directiveDigest})` selects current AEN/finality in one `BEGIN_IMMEDIATE` snapshot and returns a signed receipt plus full provenance evidence. Plan/slot/commit bind both receipt digests and `slot_execution_provenance_evidence_digest`. Bootstrap-anchor fallback is forbidden after eligible Sector 14 finality, and malformed newer finality blocks. Physical activation must canary the exact provider metadata, measured adapter/key/artifact joins, 120-second freshness, receipt substitution, finality ordering, and atomic successor CAS. |
| Adapter/runtime closure | Each adapter is a self-contained single-file ESM loaded only from its exact bytes by the pinned reviewed loader; reviewed policy forbids local/file/network and dynamic imports. Both adapter digests plus the exact Node executable and code requirement are bound. In ENFORCED mode adapters are root-owned regular nonsymlink files with no group/world write and a LaunchAgent read-but-not-mutate canary. There is no separate dependency-closure digest. The scanner/loader is static lint and drift detection, not an authorization sandbox, complete reachability proof, capability isolation, or RCE containment. |
| Recoverable cutover | The canonical preparation object/digest and G0 event are admitted to `sector14_cutover_preparations` before the database-only ENFORCED commit. That commit stores `PENDING_POSTCOMMIT`; the separate launchd postcheck advances only through a typed convergence receipt. Any mismatch is `RED_CUTOVER_RUNTIME_MISMATCH`, never legacy fallback. |
| Resume evidence | A private append-only phase/failure journal records every installer gate and retry. It improves recovery but never substitutes for G0/AEN admission. |
| Owner/SQL adoption gate | ENFORCED mode requires digest-exact, finite, unexpired, unrevoked activation and `AEN_ATTESTATION_COMMITMENT_V1` grants plus immutable adopted policy/binding/schema rows and a fresh append-only authorization-status/revocation join. A bare foreign key, caller boolean, or application-only check blocks activation. |
| Authorization lease clock | Cadence is governed only by `mach_continuous_time`. The manifested policy now separates `wall_clock_cadence_role=INFORMATIONAL_ONLY` from `wall_clock_authorization_lease_role=SECURITY_RELEVANT_HOST_UTC_BOUNDED_BY_MONOTONIC_STATUS_RECEIPT`. UTC is a narrow fail-closed grant-expiry input, not hardware-rooted elapsed-time proof. |
| Activation bootstrap | A G0-authenticated enforcement-admission proof authorizes only the narrow pre-green append path; the final activation record is post-canary and binds the real triad/finality evidence. The final record can never be its own prerequisite. |
| Final activation schema | The schema file digest must join evidence `final_activation_schema_digest`, host component `final_activation_schema_digest_sha256`, and final-record `final_activation_schema_sha256`; any missing executable field or validator join is a hard activation blocker. |
| Final activation validation/registration | Record construction, read-only validation, and atomic G0 registration are separate. Validation uses a fresh `FINAL_ACTIVATION` status receipt; registration requires a second later receipt plus connection-local native clock guards inside `BEGIN_IMMEDIATE`. Replaying the validation lease or accepting caller clock/auth values blocks activation. |
| Current-status recomputation | The final activation record is historical bootstrap evidence. Each query uses an independent native clock sample plus the exact measured G0 `BEGIN_IMMEDIATE` atomic latest-state reader and yields `CURRENT_LIVE_GREEN|CURRENT_LIVE_RED`; a cached LIVE flag is forbidden. |
| Current-source union | The snapshot chooses canonical newest ledger evidence across `GREEN_AGGREGATE`, `ADMITTED_GREEN_TRIAD_BLOCKED`, `ADMITTED_NON_GREEN_TRIAD`, and `AGGREGATE_GAP`. Historical finality is a separate continuity field. Only the green branch can demand its exact same-slot finality; missing finality is `LATEST_GREEN_AGGREGATE_FINALITY_PENDING`, while the other branches are durable red. |
| Typed continuity and reboot | Root predecessors are exactly `GENESIS`, `ADMITTED_ATTESTATION`, or `ROOT_GAP`. Gap/reboot/green transitions preserve kind, digest, and slot. A boot change needs the schema-bound measured G0 reanchor bundle and distinct admission. |
| Stale execution closure | After deadline plus grace, a due-time binding is closed only by a distinct G0 stale-closure admission after successor directive admission, with exact consumed→successor CAS and no public commitment. Existing partials/gaps remain immutable. |
| SQLite connection custody | Every production read/write connection must set/read back foreign keys and recursive triggers as integer `1`, journal mode as `wal`, synchronous `FULL` as integer `2`, and busy timeout as integer `5000`, outside a transaction and before statement preparation. The exact seven-key guard is reverified before every constitutional transaction; mismatch is `SQLITE_CONNECTION_BOOTSTRAP_GUARD_FAILED`. Append-only tables forbid `REPLACE`, `INSERT OR REPLACE`, and `ON CONFLICT ... DO UPDATE`; bootstrap and mutation-rejection canaries are hard activation gates. |
| Durable current RED | The measured `currentLiveDecisionStore` compare-and-swaps the exact latest snapshot and appends green or expected reasoned red decisions. Expiry/revocation/newer-failure red remains recordable without positive effect authority; corruption, signature, schema, and binding failures still throw. |
| Finality timing | The adopted 1,800-second deadline requires a typed timing receipt plus measured adapter/SQL enforcement. Cryptographically valid late finality remains historical `CHAIN_FINAL_GREEN`, but `LATE` or `CLOCK_DOMAIN_CHANGED` cannot make the hourly/current LIVE dimension green. |
| Privileged G0/direct-database boundary | Exact adapter digests/custody, Ed25519 signatures, connection guards, append-only triggers, ancestry, and canaries constrain G0. They do not provide OS isolation from a compromised G0 adapter, direct database authority, receipt key, or privileged host; such compromise is quarantined/out of profile. |

## Activation facts that remain host-bound

The delivered package cannot know these facts and must not fabricate them:

- exact Mac model identifier, memory, serial-derived private identity, macOS
  version/build, boot session, Full Security/SIP/FileVault/KEXT posture;
- canonical project/AEN paths, schema head, epoch/fence, root endpoint subjects,
  and event digest;
- Keychain access domain, key tag, accessibility class, public key, and signing
  canary;
- compiled executable/code requirements and launchd rendered plist digests;
- Docker versions/context/settings/image digest and actual enforced controls;
- live chain ID, validator powers/trusted header, RPC/query endpoints, message
  type, signer partition/account/sequence, gas/fee/expiry, and state proof;
- Owner/root authorization and the first real scheduled interval.

These are gates, not missing package design. Status remains
`PACKAGE_VERIFIED_CONSTITUTIONAL_SUCCESSOR_CANDIDATE_NOT_ACTIVE` until they are
bound.
