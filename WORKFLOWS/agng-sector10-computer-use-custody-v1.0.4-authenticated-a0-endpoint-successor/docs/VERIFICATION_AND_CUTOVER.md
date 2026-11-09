# Verification and cutover

## Evidence layers

1. **Package:** manifest, schemas, source and tests match exact candidate bytes.
2. **Host:** worktree, OS user, console session, AEN roots, Agentastic terminals,
   installed services and path permissions match fresh readback.
3. **Broker:** signatures, CAS, compatibility, fences, queue, journal, restart
   and idempotency behave as specified.
4. **Integration:** all admitted C0/A0/G0 and A1-delegated mutation paths claim
   resources; Sector 9/Agentastic transport cannot bypass custody.
5. **Actuator:** stable identity, minimum TCC, focus/Owner-input abort, typed actions
   and independent poststate evidence pass non-destructive fixtures.
6. **Recovery:** every declared failure reaches a correct terminal without
   duplicate effect or silent release.
7. **Cutover:** three root receipts and a fresh Owner-signed decision bind the
   same runtime configuration and weakest enforcement matrix; G0 compiles,
   materializes/stages only that exact ACTIVE successor, C0/A0 verify it, and
   G0 then obtains a distinct fresh signed start admission before the canonical
   LaunchAgent replacement and start.

## Required proof matrix

| Property | Minimum test |
|---|---|
| atomicity | conflicting multi-resource request never receives a subset |
| mutual exclusion | 100 simultaneous claims for each exclusive resource have max active writer 1 |
| safe concurrency | distinct terminals and proved-disjoint filesets overlap in wall time without semantic mismatch |
| fence freshness | stale/revoked/expired/random fence rejected before mutation |
| holder-authorized action | lease holder's signed `AUTHORIZE_ACTUATION` exactly binds action/focus/scope/batch vector; missing, sibling-signed, stale, reused or mismatched authorization cannot obtain a broker reservation |
| replay safety | exact `commandId` replay returns the original receipt across restart; divergent bytes quarantine; duplicate idempotency key produces no second offer/ACTIVE lease/effect |
| fairness/liveness | aged normal request reaches a terminal under bounded critical arrivals; hard deadline closes queue occupancy |
| Owner-input abort | physical input stops GUI emission and triggers readback/quarantine as required; it does not reassign the fence |
| independent readback | configured non-holder signs SUBMIT_READBACK over current epoch, exact intent/expected poststate, typed outcome, full resource/integer-fence vector and evidence; self, stale, mismatched, expired/restarted or reused precommit cannot close/reconcile/handoff |
| focus safety | wrong app/window/display/session blocks action |
| actuator crash seam | signed Mach-O and successful command receipts are sealed in `SECTOR10_ACTUATOR_BUILD_ARTIFACT` before either fixed path; retry reuses and lipo-rechecks those exact bytes rather than rebuilding |
| clipboard safety | source proves no v1 live clipboard primitive; mutation requests reject; future overwrite/change-count logic passes simulation only |
| journal recovery | restart at each append boundary reconstructs one valid state or parks with typed corruption |
| durable-state bound | event carries only the exact checkpoint reference; sidecar canonical digest/length/private-file checks pass; oversize writes are atomic failures; 75% reserve rejects new growth while readback/closure/reconciliation stay reachable |
| recovery/handoff authority | signed RECONCILE actor equals the recovery root/endpoint and consumes an exact independent readback while binding current AEN recovery evidence; successor/predecessor/readback envelopes bind each other and expire safely; signatures prove configured-key possession, while distinct office identity still requires authenticated AEN evidence because same-UID PEM access is only cooperatively scoped |
| cutover derivation | compile/materialize reproduce identical ACTIVE bytes from exact shadow config, manifest, procedural Owner key and authorization; key ID plus canonical SPKI fingerprint match an independent Owner/AEN-source readback; the cited AEN receipt is independently verified; materialization writes only a private staged plist; after C0/A0 review a distinct fresh G0-signed start admission (<=5 minutes) binds the exact materialization receipt/proof; only proven drain plus atomic canonical-plist replacement can produce the start permit and ACTIVE readback |
| cutover unknown | every post-bootout failure emits the closed unknown-cutover recovery receipt and forbids blind retry until Owner/AEN reconciliation; recovery-publication or lock-cleanup-publication failure preserves its distinct typed stop and retained state |
| external ambiguity | simulated timeout after commit never retries and preserves quarantine |
| bypass resistance | A0 tests every direct path claimed as mediated; count must be zero |
| privacy | fixtures and receipts contain no secret, keystroke transcript, clipboard payload or raw screen by default |
| fallback | broker outage preserves AEN truth and parks mediated mutation; it never fails open |

## Enforcement cutover criteria

### `SECTOR10_SHADOW_GREEN`

- immutable package verified by all three roots;
- exact host and Agentastic bindings current;
- shadow service healthy and restart proof passes;
- shadow decisions compared against representative actual workflows with no
  unexplained conflict/classification mismatch; and
- no workflow behavior changed.

### `SECTOR10_COOPERATIVE_FENCED_GREEN`

- shadow green;
- all participating clients check signed broker commands, ACTIVE leases and fences;
- candidate exact-registration semantics, Owner-signed compiled FILESET
  semantics, rejection of ambient ACTIVE registration, and whole-worktree
  fallback proven;
- concurrency, serialization, queue, replay and recovery tests pass; and
- documents state that same-UID/direct bypasses remain.

### Resource-specific mediated status

- cooperative green;
- each named resource has an explicit mediation boundary and call-site list;
- stable actuator/minimum TCC proofs pass where GUI is included;
- A0 independently records zero direct bypasses for that boundary;
- the exact W6 case catalog matches expected terminals; every applicable
  live/host recovery row is either separately proved under fresh W7 authority
  or explicitly parked with that resource below `MEDIATED`;
- C0/A0/G0 receipts bind identical package/runtime/config/journal/catalog/
  test digests and exact AEN head; and
- the Owner issues a fresh cutover naming the resources and enforcement level.

The package's signature check establishes possession of the exact supplied
procedural Owner key because the authorization binds both its key ID and
canonical SPKI fingerprint. It does not by itself prove that the supplied key
is the AEN Owner key, nor does equality of `aenApprovalReceiptSha256` prove the
receipt's contents. A0 must source-verify both before any cutover terminal.

`MEDIATED` is never a global terminal. The signed authorization, ACTIVE
configuration and root receipts list each resource and its level. Only a
resource with A0 evidence and `bypassCount=0` may be labeled `MEDIATED`; a
cooperatively fenced resource can be active in the same runtime without being
promoted. An unlisted resource remains under prior controls.

The W7 process terminal is
`SECTOR10_ACTIVE_RUNTIME_STARTED_LOCAL_CUSTODY_ONLY`. A joined three-root
result may report the exact `enforcementByResource` matrix, but must not
collapse mixed assurance into a global mediated-green terminal.

## Efficiency acceptance

The pre-W7 executable acceptance input is exactly the closed 43-case
non-effectful W6 receipt, not a prose list of extra drills. It measures the
engine/journal/broker model and disposable local state while its fixed effect
boundary reports zero GUI, TCC, Agentastic, clipboard, network, provider,
production and external actions. Any native/live host row absent from that
catalog remains `LIVE_HOST_RECOVERY_ROWS_PARKED`.

Sector 10 must improve correctness without materially slowing the eight
existing critical sectors. W6 supplies the pre-cutover local measurements.
After W7, a separately admitted non-destructive fixture may add one exact GUI
path to the evidence set; it does not retroactively prove every host recovery
row. Compare the evidence actually obtained against baseline:

- semantic mismatch and unauthorized execution: exactly zero;
- duplicate mutation: exactly zero;
- unresolved lease/resource leak after closed cases: exactly zero;
- broker decision p95 for local claims: target <= 25 ms on the host, reported
  as a target rather than falsified if host load prevents it;
- extra peer payload: bounded machine records/digests, no repeated full prompt;
- safe disjoint concurrency: not lower than baseline;
- conflicting mutation serialization: 100%; and
- CPU/memory/disk growth: measured and included for Owner decision.

Failure of a performance target does not weaken safety. It produces an
implementation-required or safe-route result and preserves the prior workflow.

## Result package

Each root publishes one immutable verification package containing:

1. package, runtime and configuration digests;
2. current AEN/Agentastic/host binding without secrets;
3. install and TCC capability receipts;
4. resource catalog and enforcement-level matrix;
5. claim/conflict/concurrency/fairness evidence;
6. GUI and clipboard-nonuse/future-simulation evidence, plus either exact
   Owner-input-abort evidence for the named resource or an explicit
   `LIVE_HOST_RECOVERY_ROWS_PARKED` row keeping it below `MEDIATED`;
7. journal and restart proof;
8. recovery drill table;
9. bypass and security findings;
10. unresolved/unavailable/quarantined rows;
11. benchmark evidence; and
12. exact next Owner decision.

The package must state:

```text
sealedPackageStatus=CANDIDATE_NOT_ACTIVE
installedRuntimeMode=CANDIDATE|ACTIVE
externalEffectsAuthorizedBySector10=false
ownerE4EstablishedBySector10=false
custodyTransferredByTransport=false
enforcementByResource=<explicit matrix>
```

No root self-verifies its own complete lane. A0's audit is a distinct
configured/AEN office but, under one macOS UID, its key and process are not
hostile-isolated from sibling code. Its procedural independence does not
replace C0 source proof or G0 operational proof, and any same-UID bypass keeps
the affected resource below `MEDIATED`.
