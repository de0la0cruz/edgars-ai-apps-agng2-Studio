# Record schemas

Every JSON record is UTF-8 canonicalized before hashing/signing. Runtime
parsers reject unknown fields, duplicate keys, invalid formats and examples
used as executable authority. JSON Schemas document shape; cryptographic,
filesystem, AEN and poststate predicates remain semantic validation steps.

## Package configuration

- `schemas/host-configuration.schema.json`: exact candidate/active loader
  contract. Packaged value is candidate and cannot activate.
- `schemas/policy.schema.json`: constitutional host policy.

## Runtime records

- `schemas/resource-registration.schema.json`: exact dynamic instance derived
  from a static typed template.
- `schemas/broker-command.schema.json`: exact signed command envelope accepted
  by the broker; CLAIM, registration, CLOSE, RECONCILE, SUBMIT_READBACK,
  AUTHORIZE_ACTUATION, PREPARE_HANDOFF_SUCCESSOR and ATOMIC_HANDOFF payloads
  resolve to their executable schemas.
- `schemas/independent-readback-command.schema.json`: exact
  verifier-signed `SUBMIT_READBACK` payload binding lease/current epoch,
  intent, expected poststate, typed outcome, full resource/integer-fence vector,
  observation/independence/AEN evidence and a maximum-five-minute window. The
  verifier must be a configured root distinct from the holder.
- `schemas/readback-receipt.schema.json`: current-boot one-shot broker
  precommit, including the verifier authorization-envelope digest and exact
  receipt digest. It is not release and must be consumed by CLOSE, RECONCILE,
  or ATOMIC_HANDOFF before expiry/restart.
- `schemas/close-command.schema.json`: holder-signed ordinary closure bound to
  the exact independent readback ID and receipt digest.
- `schemas/reconcile-command.schema.json`: recovery-only payload with exact
  signed recovery actor, AEN recovery binding, and exact unconsumed independent
  readback ID/receipt digest.
- `schemas/actuation-authorization.schema.json`: exact ACTIVE-holder-signed
  post-ACCEPT authorization that binds the full lease-bearing action vector and
  bounded batch count before the native actuator can receive an ALLOW.
- `schemas/focus-probe.schema.json`: privacy-minimized, read-only native
  `--probe-focus` result used only to construct a short-lived W3 DRY_RUN
  fixture. Raw title, screenshot, events, broker, clipboard, and TCC mutation
  are forbidden; an unavailable probe is a typed non-success, not a fixture.
- `schemas/handoff-successor-intent.schema.json`: successor-signed
  `PREPARE_HANDOFF_SUCCESSOR` payload binding the predecessor lease and the
  successor's complete claim before transfer.
- `schemas/atomic-handoff.schema.json`: predecessor-signed WRITE_FORWARD
  commit binding the unexpired successor precommit/claim/authorization digests
  plus predecessor checkpoint and a separately signed independent readback ID/
  receipt digest.
- `schemas/actuation-request.schema.json`: exact native actuator-validation
  request. `operationIntentSha256` must equal the lease's admitted,
  lease-independent intent; `actionEnvelopeSha256` separately binds the exact
  lease/fence-bearing action envelope; `actionAuthorizationId` must identify
  the holder-signed durable authorization for the same bytes.
- `schemas/actuation-validation-response.schema.json`: exact broker ALLOW/DENY
  callback. It echoes the scope, intent, full envelope, action payload, focus,
  action type, requested mode and batch vector. `reservationId` is non-null
  only for ALLOW; its receipt digest excludes only itself.
- `schemas/actuation-report-request.schema.json`: exact post-batch actuator
  report. It binds the one-shot reservation and validation receipt and
  distinguishes every-event POSTED from PARTIAL_OR_UNKNOWN.
- `schemas/actuation-report-response.schema.json`: exact durable broker report
  result. Its digest excludes only `reportReceiptSha256`; a conflicting second
  report for one reservation quarantines the lease.
- `schemas/actuation-report-receipt.schema.json`: the actuator's compact local
  reference to one broker report result.
- `schemas/computer-use-action.schema.json`: exact closed Swift actuator action
  envelope. It carries a recomputable `operationIntentSha256`; its example is
  deliberately expired and nonauthoritative, and live actions must be freshly
  generated from an admitted operation.
- `schemas/computer-use-actuation-receipt.schema.json`: exact Swift terminal
  receipt containing validation/report references, TCC/focus observations and
  posted-event count. Its fixed `semanticOutcomeEstablished=false` and
  `custodyTransferred=false` prevent a post receipt from becoming readback.
- `schemas/actuation-receipt-encoding-failure.schema.json`: distinct minimal
  emergency record emitted only if the native actuator cannot encode its
  normal terminal receipt. It establishes no actuation outcome and directs
  recovery to the broker's durable reservation/report state.
- `schemas/public-status-request.schema.json`: the only unsigned broker request.
- `schemas/operation-intent.schema.json`: semantic-to-executable operation,
  including precondition, poststate, readback, recovery and effect boundary.
- `schemas/custody-claim.schema.json`: complete atomic claim signed by one
  authenticated root.
- `schemas/custody-lease.schema.json`: broker lease projection. An `OFFERED`
  projection contains transactionally assigned actual fences but is not
  mutation authority; only a separately signed `ACCEPT` transitions it to
  `ACTIVE`. Ordinary actuation closure is `CLOSED` only for the complete
  posted batch vector; recovery uses distinct `RECONCILED_CLOSED` and cannot
  claim `LOCAL_POSTSTATE_ESTABLISHED`. An unused authorization drains as
  `CANCELLED_KNOWN_NONCOMMIT`. No example lease is executable.
- `schemas/custody-event.schema.json`: one append-only WRITE_FORWARD journal
  event with sequence and previous hash. `STATE_TRANSITION_COMMITTED` contains
  a bounded checkpoint reference rather than inline engine state.
- `schemas/engine-state-checkpoint-ref.schema.json`: exact
  `SECTOR10_ENGINE_STATE_CHECKPOINT_REF` binding canonical engine-state digest,
  derived `.state.json` filename and byte length (maximum 16 MiB). Runtime also
  verifies private regular-file metadata and retains the newest two references.
- `schemas/recovery-receipt.schema.json`: reconciliation or drill result.
- `schemas/audit-receipt.schema.json`: root verification package summary.
- `schemas/install-receipt.schema.json`: cross-root audit summary over installed
  runtime and service evidence. It is not an installer wire receipt.
- `schemas/shadow-install-receipt.schema.json`: exact durable
  `SECTOR10_SHADOW_INSTALL_RECEIPT` written before the shadow service starts.
  Its unsigned same-UID admission is explicitly labeled
  `CLAIMED_AEN_CONTEXT_OWNER_PROMPT_BOUND_NOT_CRYPTOGRAPHICALLY_VERIFIED`;
  execution also requires the identical authenticated Owner prompt and an
  independent live AEN task/custody readback.
- `schemas/shadow-start-readback.schema.json`: exact redacted launchctl result
  after the shadow service is loaded, including the effective completion time;
  it still fixes executable leases and external effects to false.
- `schemas/active-materialization-receipt.schema.json`: exact durable
  `SECTOR10_ACTIVE_MATERIALIZATION_RECEIPT`; it binds the shadow candidate,
  Owner key, authorization, signed materialization admission, active bytes,
  every state-owned provenance/proof path, the one canonical LaunchAgent
  destination and its private staged ACTIVE bytes while still proving no
  executable lease was issued and no canonical plist was replaced or loaded.
- `schemas/active-start-admission-intent.schema.json`: closed unsigned input
  for the distinct post-verification `sector10-g0-active-start` task. It names
  only `CUTOVER_ACTIVE_RUNTIME` and carries fresh claimed AEN status/custody,
  fence and a bounded issue/expiry window.
- `schemas/active-start-admission.schema.json`: the prepared start record
  signed by the configured G0 Ed25519 key after C0 and A0 verify
  materialization. It binds the exact materialization receipt/proof, Owner
  authorization, compiled ACTIVE bytes, task/endpoint/epoch and live claimed
  AEN context. Materialization custody is never reused as start custody.
- `schemas/active-start-admission-proof-pointer.schema.json`: durable private
  pointer written after proven predecessor drain. It binds the exact
  content-addressed start-admission bytes to the active config and reviewed
  materialization receipt.
- `schemas/active-start-permit.schema.json`: post-drain durable permission to
  start the exact ACTIVE successor. It binds both G0 admissions, the
  start-admission proof, exact shadow and socket drain readbacks and the
  canonical-plist replacement digest. It can only be written after those
  facts are proved and is the restart basis if the fresh start admission
  expires after that irreversible seam.
- `schemas/active-runtime-proof-pointer.schema.json`: closed materialization
  or cutover pointer binding an exact active config to a content-addressed
  receipt; it is lineage evidence, not a new authority grant.
- `schemas/active-runtime-derivation-proof.schema.json`: ACTIVE startup proof
  emitted only after package/config/authorization/four-key/materialization and
  start admissions, materialization, start-admission proof, start permit and
  available prior-cutover lineage are reverified before journal mutation. It
  states whether the short-lived start admission is still current and whether
  startup rests on the durable post-drain permit or a prior successful cutover.
- `schemas/active-cutover-lock.schema.json`: private no-clobber singleton for
  one exact ACTIVE cutover. A live duplicate stops before predecessor readback;
  a dead owner leaves a stale-lock reconciliation terminal and is never
  auto-removed.
- `schemas/active-cutover-lock-cleanup-receipt.schema.json`: success receipt
  exists and ACTIVE outcome is established, but the unchanged singleton could
  not be removed. It forbids repeating cutover and parks only exact lock
  reconciliation behind fresh Owner/AEN direction.
- `schemas/active-cutover-receipt.schema.json`: exact durable
  `SECTOR10_ACTIVE_CUTOVER_RECEIPT` with redacted launchctl digests and active
  broker readback. It also binds the fresh start admission, pre-bootout proof
  that the predecessor was the exact quiescent CANDIDATE shadow, and the
  atomic replacement/readback digest for the sole canonical plist at
  `/Users/edgardelacruz/Library/LaunchAgents/local.agng.sector10.custodyd.plist`.
  The CLI may additionally print a content-addressed
  `receiptPath`; that projection is not part of receipt bytes or their digest.
- `schemas/active-cutover-recovery-receipt.schema.json`: exact durable
  post-bootout unknown-cutover record. It binds every attempted phase/readback,
  including the nullable fresh start-admission and canonical-plist replacement
  digests and any committed post-drain start permit, fixes
  `outcomeEstablished=false`, `blindRetryAuthorized=false`, and requires fresh
  Owner/AEN reconciliation before any retry.
- `schemas/host-agent-install-admission.schema.json`: current G0 AEN task and
  custody gate required by shadow materialization/start.
- `schemas/shadow-install-admission-intent.schema.json`: closed unsigned
  claimed-AEN input to `prepare-shadow-install-admission`. The builder derives
  all identity/package fields but does not authenticate the supplied AEN
  digests; live root readback remains required.
- `schemas/actuator-materialization-admission.schema.json`: distinct fresh W3
  G0 task/custody gate binding the exact package and recomputed actuator source
  inventory; its only admitted operation is `MATERIALIZE_ACTUATOR`.
- `schemas/actuator-materialization-admission-intent.schema.json`: closed
  unsigned claimed-AEN input to the actuator admission builder. Source computes
  package/source/task fields; it does not turn the context digest into AEN
  cryptographic authority.
- `schemas/actuator-materialization-receipt.schema.json`: exact durable W3
  `SECTOR10_ACTUATOR_MATERIALIZATION_RECEIPT`. It binds the verified package,
  canonical config, source inventory, Apple toolchain, fresh-attempt build
  commands, ad-hoc code-sign readback, and `lipo` architecture readback (the
  host `uname -m` architecture must occur in the installed binary), plus
  content-addressed and stable no-clobber executable paths, the prior durable
  build-artifact record/path/digest, and the claimed admission capsule. The
  package does not
  cryptographically establish that capsule's AEN claims; the identical Owner
  prompt and independent live AEN readback are conjunctive prerequisites. Its terminal is only
  `SECTOR10_ACTUATOR_MATERIALIZED_NOT_ACTIVATED`; execution, TCC, live events
  and external effects remain explicitly false.
- `schemas/actuator-build-artifact.schema.json`: private durable W3 crash seam.
  It seals the exact signed Mach-O bytes, build/source identities,
  architectures and successful Swift/codesign/lipo command receipts before
  either fixed executable path is written. Exact retries reuse this artifact;
  they never rebuild after the seal and silently substitute different bytes.
- `schemas/active-cutover-admission.schema.json`: distinct fresh W7 G0 task and
  custody gate for materializing the exact signed ACTIVE config and staging
  its successor plist. It does not substitute for the separately claimed and
  signed post-verification start admission.
  It includes issue/expiry, the same AEN approval receipt as the compiled
  activation, and a G0 Ed25519 signature; runtime enforces a five-minute
  maximum window.
- `schemas/active-cutover-admission-intent.schema.json`: closed unsigned input
  to `prepare-active-cutover-admission`; it binds fresh AEN/custody digests,
  positive fence, two-operation maximum and five-minute ceremony window, but
  is non-executable until the prepared admission is signed by the ratified G0
  Ed25519 key.
- `schemas/w6-host-proof-receipt.schema.json`: exact closed non-effectful host
  proof result. The sealed v1 catalog has 42 substantive cases plus the
  `temporary_state_removed` case (43 total). Green requires all 43 pass,
  temporary state removal, and the fixed zero GUI/TCC/network/provider/
  clipboard/external-effect boundary. The one private receipt write and
  creation/removal of disposable temporary files are declared local effects.
- `schemas/owner-authorization.schema.json`: draft-only, null-signed,
  non-executable package illustration. It is not consumed as authority and has
  no sealed successor state. W0-W6 authority is the exact identical prompt
  delivered through the authenticated Owner channel conjoined with live AEN
  approval/custody for the exact work package. W7 uses the distinct active
  authorization ceremony below.
- `schemas/root-key-attestation.schema.json`: one root's public Ed25519 key,
  exact configured endpoint, source evidence and self-signature. The signature
  proves configured-key possession; same-UID office identity and exclusive
  private-key custody remain procedural/AEN facts rather than OS isolation.
- `schemas/root-key-generation-receipt.schema.json`: private local key/
  self-attestation generation result; it discloses no private value and
  establishes no Owner or external-effect authority.
- `schemas/root-key-attestation-set.schema.json`: exact A0/C0/G0 public
  attestation set bound to one candidate digest/epoch and requiring distinct
  root keys.
- `schemas/owner-activation-key-generation-receipt.schema.json`: Owner-only
  procedural key generation result bound to the candidate digest. It fixes
  `canonicalAenOwnerKeyEstablished=false`; independent Owner/AEN-source
  fingerprint evidence remains required.
- `schemas/active-runtime-authorization-intent.schema.json`: closed Owner W7
  intent over exact static/dynamic FILESET resources and per-resource
  enforcement rows. It is unsigned input, never executable authority.
- `schemas/active-runtime-authorization.schema.json`: Owner-signed active
  successor compiler input with a procedural Owner key ID and canonical SPKI
  fingerprint, three root self-attested public keys, exact static authorized
  resources, a closed (possibly empty) set of exact canonical FILESET entries
  bound to root/endpoint/work-order/task/current-epoch/AEN evidence, and a
  one-to-one per-resource enforcement/bypass-evidence matrix covering both
  sets. PROCESS_GROUP and EXTERNAL_EFFECT are not active v1 entries.

An ACTIVE config's `activation.aenApprovalReceiptSha256` equals the Owner
authorization value, and `activation.activatedAtUtc` equals that record's
`issuedAtUtc`. `activation.ownerKeyId` and
`activation.ownerPublicKeySpkiSha256` bind the supplied procedural public key;
`authorizationStrength` is
`PROCEDURAL_OWNER_KEY_SIGNATURE_OPAQUE_AEN_RECEIPT_DIGEST`. Sector 10 does not
authenticate that key as the canonical AEN Owner key and does not dereference
the opaque AEN receipt digest. A0/Owner/AEN-source readback must establish those
facts independently before cutover. Compiler verification also records each
root's canonical SPKI fingerprint and rejects duplicate key IDs or key bytes.
Both materialization and start reconstruct the ACTIVE bytes from the exact
shadow candidate and compare them before acting.

## Authority versus evidence

Fields such as root ID, endpoint, AEN task, epoch/fence, Owner decision, TCC
state, process identity and readback digest are assertions until verified
against their authoritative surfaces. A schema-valid record can still be
stale, unauthorized, factually false, replayed, or incompatible.

`custody-lease` is emitted only by `custodyd` after a committed journal event.
Clients cannot submit a lease or select its fence. The broker stores consumed
command/idempotency IDs. `commandId` is journal-durable: exact canonical replay
returns the original receipt after restart; divergent bytes under the same ID
are quarantined before execution.

## Digests and signatures

Use lowercase 64-hex SHA-256 for content identity. A command signature covers
the exact canonical envelope excluding `signatureBase64Url`: protocol,
operation, command ID, root/endpoint, issue/expiry, payload and payload digest.
Operation-specific closed payloads separately carry the required AEN binding,
epoch, lease/fence, recovery actor or idempotency fields; do not infer one that
is absent. Public-key membership comes only from the compiled ACTIVE registry.
Runtime private keys are absent from this package and all examples.

Journal `eventHash` binds canonical event content plus `previousEventHash`. The
first event uses the protocol-defined all-zero genesis previous hash. When C0/
G0 actually offer a head to AEN and A0 independently closes the matching
receipt, later same-user rewriting becomes externally detectable; local files
alone are not immutable.

## Time

UTC timestamps use RFC 3339 with `Z`. Duration policy is enforced with a
monotonic elapsed-time guard only after the implementation and W6 clock-step
tests prove it. UTC wall time remains the durable evidence/display coordinate.
If the installed runtime relies only on a changeable wall clock, clock rollback
is an activation blocker because it can extend an apparent lease or hard
deadline. Restart must reconstruct expiry conservatively and never extend a
hard deadline merely because wall time moved backward.

## Examples

Files under `examples/` use conspicuous nonauthority IDs, zero/example digests,
and `executable=false` where applicable. They demonstrate validation only and
must never be copied into the runtime registry or AEN ledger as factual
receipts.
