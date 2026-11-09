import { DatabaseSync } from "node:sqlite";
import { createPrivateKey, createPublicKey, randomBytes, sign, verify } from "node:crypto";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { canonicalJson, sha256 } from "./canonical.mjs";
import { EFFECT_BINDINGS, EXTERNAL_EFFECT_CLASSES, PROTOCOL_VERSION } from "./constants.mjs";
import { assertExactKeys, isIsoUtc, parseStrictJson } from "./security.mjs";

const ZERO_HASH = "0".repeat(64);
const REQUIRED_GATES = Object.freeze([
  "E1_TRIAD_CURRENT", "E2_LINEAGE_INTACT", "E3_VALIDATORS_INDEPENDENT",
  "E5_SECRETS_PREFLIGHTED", "E6_TARGET_PREFLIGHTED", "E7_ROLLBACK_REHEARSED",
]);

export class AenExecutiveLedger {
  constructor(configuration, options = {}) {
    this.configuration = configuration;
    this.databasePath = resolve(options.databasePath || configuration.trust?.aenDatabasePath || configuration.host.aen.databaseAbsPath);
    this.ownerKeyDir = resolve(options.ownerKeyDir || configuration.trust?.aenOwnerKeyDir || "/Users/edgardelacruz/.aen-mesh/owner");
    this.db = options.database || new DatabaseSync(this.databasePath, { open: true, readOnly: false, allowExtension: false, timeout: 5000 });
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  }

  close() { this.db.close(); }

  delegationStatus(delegationId = this.configuration.trust.mobileDelegationId, atUtc = new Date().toISOString()) {
    const row = this.requireActiveDelegation(delegationId, atUtc);
    return {
      terminal: "OWNER_MOBILE_DELEGATION_ACTIVE",
      delegationId: row.delegation_id,
      validFromUtc: row.valid_from_utc,
      expiresAtUtc: row.expires_at_utc,
      effectRegistrySha256: row.effect_registry_sha256,
      perEffectDesktopApprovalRequired: false,
      mobileApproveAutomaticallyDispatches: true,
    };
  }

  applyMigration(sql = null) {
    const bytes = sql ?? readMigrationSync(this.configuration);
    this.db.exec(bytes);
    return { terminal: "AEN_MOBILE_EXECUTIVE_MIGRATION_APPLIED", migrationSha256: sha256(Buffer.from(bytes)) };
  }

  ratifyDelegation(record, { privateKeyPem, publicKeyPem } = {}) {
    validateDelegationCandidate(record, this.configuration);
    const privatePem = privateKeyPem || readTextSync(resolve(this.ownerKeyDir, "owner-private.pem"));
    const derivedPublic = createPublicKey(createPrivateKey(privatePem)).export({ type: "spki", format: "pem" }).toString();
    if (publicKeyPem && canonicalPem(publicKeyPem) !== canonicalPem(derivedPublic)) throw new Error("OWNER_KEYPAIR_MISMATCH");
    const metaPublic = this.row("SELECT value FROM protocol_meta WHERE key = 'owner_public_key_pem'")?.value;
    if (metaPublic && canonicalPem(metaPublic) !== canonicalPem(derivedPublic)) throw new Error("AEN_OWNER_PUBLIC_KEY_MISMATCH");
    const ownerKeyId = sha256(Buffer.from(derivedPublic));
    const authorization = {
      action: "OWNER_MOBILE_EXECUTIVE_DELEGATION_RATIFIED",
      delegation: record,
      ratifiedAtUtc: new Date().toISOString(),
    };
    const authorizationBytes = canonicalJson(authorization);
    const signatureB64 = sign(null, Buffer.from(authorizationBytes), createPrivateKey(privatePem)).toString("base64");
    return this.transaction(() => {
      const existing = this.row("SELECT * FROM owner_mobile_delegations WHERE delegation_id = ?", record.delegationId);
      if (existing) {
        if (delegationRowMatches(existing, record)) {
          verifyDelegationOwnerSeal(existing, this.db);
          if (existing.state !== "ACTIVE") throw new Error(`OWNER_MOBILE_DELEGATION_NOT_ACTIVE:${existing.state}`);
          return { terminal: "OWNER_MOBILE_DELEGATION_ALREADY_ACTIVE", delegationId: record.delegationId };
        }
        throw new Error("OWNER_MOBILE_DELEGATION_ID_CONFLICT");
      }
      this.db.prepare("UPDATE owner_mobile_delegations SET state = 'SUPERSEDED' WHERE state = 'ACTIVE'").run();
      this.db.prepare(`INSERT INTO owner_mobile_delegations(
        delegation_id, protocol, decision_public_key_pem, decision_public_key_sha256, policy_sha256,
        effect_registry_sha256, root_trust_sha256, allowed_effect_classes_json, max_permit_ttl_seconds,
        state, valid_from_utc, expires_at_utc, owner_authorization_payload_json, owner_signature_b64,
        owner_key_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)`)
        .run(record.delegationId, PROTOCOL_VERSION, record.decisionPublicKeyPem, record.decisionPublicKeySha256,
          record.policySha256, record.effectRegistrySha256, record.rootTrustSha256,
          canonicalJson(record.allowedEffectClasses), record.maxPermitTtlSeconds, record.validFromUtc,
          record.expiresAtUtc, authorizationBytes, signatureB64, ownerKeyId, authorization.ratifiedAtUtc);
      const event = this.appendEvent({
        actor: "OWNER", eventType: "OWNER_MOBILE_EXECUTIVE_DELEGATION_RATIFIED",
        subjectType: "owner_mobile_delegation", subjectId: record.delegationId,
        payload: { delegation_id: record.delegationId, policy_sha256: record.policySha256, effect_registry_sha256: record.effectRegistrySha256, owner_key_id: ownerKeyId },
      });
      return { terminal: "OWNER_MOBILE_DELEGATION_ACTIVE", delegationId: record.delegationId, ownerKeyId, evidenceEvent: event };
    });
  }

  revokeDelegation(delegationId, reason, { privateKeyPem, publicKeyPem } = {}) {
    if (!/^omd_[0-9a-f]{32}$/.test(delegationId) || typeof reason !== "string" || reason.length < 1 || Buffer.byteLength(reason, "utf8") > 240 || /[\0\r\n]/.test(reason)) throw new Error("OWNER_MOBILE_DELEGATION_REVOCATION_INPUT_INVALID");
    const privatePem = privateKeyPem || readTextSync(resolve(this.ownerKeyDir, "owner-private.pem"));
    const derivedPublic = createPublicKey(createPrivateKey(privatePem)).export({ type: "spki", format: "pem" }).toString();
    if (publicKeyPem && canonicalPem(publicKeyPem) !== canonicalPem(derivedPublic)) throw new Error("OWNER_KEYPAIR_MISMATCH");
    const metaPublic = this.row("SELECT value FROM protocol_meta WHERE key = 'owner_public_key_pem'")?.value;
    const metaKeyId = this.row("SELECT value FROM protocol_meta WHERE key = 'owner_key_id'")?.value;
    const ownerKeyId = sha256(Buffer.from(derivedPublic));
    if (!metaPublic || !metaKeyId || canonicalPem(metaPublic) !== canonicalPem(derivedPublic) || metaKeyId !== ownerKeyId) throw new Error("AEN_OWNER_PUBLIC_KEY_MISMATCH");
    return this.transaction(() => {
      const row = this.row("SELECT * FROM owner_mobile_delegations WHERE delegation_id = ?", delegationId);
      if (!row) throw new Error("OWNER_MOBILE_DELEGATION_UNAVAILABLE");
      verifyDelegationOwnerSeal(row, this.db);
      const existing = this.row("SELECT * FROM owner_mobile_delegation_revocations WHERE delegation_id = ?", delegationId);
      if (existing) {
        verifyRevocationOwnerSeal(existing, this.db, delegationId);
        if (row.state !== "REVOKED") throw new Error("OWNER_MOBILE_DELEGATION_REVOCATION_STATE_MISMATCH");
        return { terminal: "OWNER_MOBILE_DELEGATION_ALREADY_REVOKED", delegationId, revocationId: existing.revocation_id };
      }
      if (row.state !== "ACTIVE") throw new Error(`OWNER_MOBILE_DELEGATION_NOT_REVOCABLE:${row.state}`);
      const revokedAtUtc = new Date().toISOString();
      const payload = {
        schemaVersion: "2.0",
        documentClass: "OWNER_MOBILE_EXECUTIVE_DELEGATION_REVOCATION",
        action: "REVOKE_OWNER_MOBILE_EXECUTIVE_DELEGATION",
        delegationId,
        reason,
        revokedAtUtc,
      };
      const payloadJson = canonicalJson(payload);
      const signatureB64 = sign(null, Buffer.from(payloadJson), createPrivateKey(privatePem)).toString("base64");
      const revocationId = `omdr_${randomBytes(16).toString("hex")}`;
      this.db.prepare(`INSERT INTO owner_mobile_delegation_revocations(
        revocation_id, delegation_id, owner_authorization_payload_json, authorization_digest,
        owner_signature_b64, owner_key_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(revocationId, delegationId, payloadJson, sha256(Buffer.from(payloadJson)), signatureB64, ownerKeyId, revokedAtUtc);
      const changed = this.db.prepare("UPDATE owner_mobile_delegations SET state = 'REVOKED' WHERE delegation_id = ? AND state = 'ACTIVE'").run(delegationId);
      if (Number(changed.changes) !== 1) throw new Error("OWNER_MOBILE_DELEGATION_REVOCATION_CAS_FAILED");
      const event = this.appendEvent({
        actor: "OWNER", eventType: "OWNER_MOBILE_EXECUTIVE_DELEGATION_REVOKED",
        subjectType: "owner_mobile_delegation", subjectId: delegationId,
        payload: { delegation_id: delegationId, revocation_id: revocationId, authorization_digest: sha256(Buffer.from(payloadJson)), owner_key_id: ownerKeyId },
      });
      return { terminal: "OWNER_MOBILE_DELEGATION_REVOKED", delegationId, revocationId, evidenceEvent: event };
    });
  }

  establishExactPermit(trustedDecision) {
    const { payload, digest: decisionSha256, decision } = trustedDecision;
    const request = payload.requestSnapshot;
    if (payload.testOnly || payload.status !== "APPROVED" || payload.executingPredicate !== true || payload.e4Established !== true || payload.oneShotExecutionAuthorized !== true || payload.externalEffectAuthorized !== true || !EXTERNAL_EFFECT_CLASSES.has(request.effectClass)) throw new Error("SIGNED_DECISION_IS_NOT_AN_EXECUTIVE_APPROVAL");
    return this.transaction(() => {
      const delegation = this.requireActiveDelegation(payload.ownerMobileDelegationId, payload.serverCommittedAtUtc);
      this.requireActiveDelegation(payload.ownerMobileDelegationId, new Date().toISOString());
      if (Date.parse(payload.serverDeadlineUtc) - Date.parse(payload.serverCommittedAtUtc) > Number(delegation.max_permit_ttl_seconds) * 1000) throw new Error("MOBILE_DECISION_EXCEEDS_DELEGATED_PERMIT_TTL");
      verifyDecisionAgainstDelegation(decision, decisionSha256, delegation, this.configuration);
      const existing = this.row("SELECT * FROM owner_mobile_effect_permits WHERE request_id = ?", request.aenRequestId);
      if (existing) {
        if (existing.signed_decision_sha256 === decisionSha256) return permitProjection(existing, "OWNER_MOBILE_ONE_SHOT_E4_ALREADY_AUTHORIZED");
        throw new Error("AEN_OWNER_REQUEST_ALREADY_BOUND_TO_DIFFERENT_MOBILE_DECISION");
      }
      const current = this.assertCurrentExecutionPreconditions(request);
      const ownerRequest = this.row("SELECT * FROM owner_requests WHERE request_id = ?", request.aenRequestId);
      if (!ownerRequest || ownerRequest.status !== "PENDING" || ownerRequest.request_type !== "EXTERNAL_ACTION") throw new Error("AEN_EXTERNAL_OWNER_REQUEST_NOT_PENDING");
      assertAenOwnerRequestBinding(ownerRequest, request);
      const permitId = `mep_${randomBytes(16).toString("hex")}`;
      const authorizedAt = payload.serverCommittedAtUtc;
      // owner_authorizations must remain independently signature-verifiable.
      // Store the exact gateway-signed delegated decision payload, not a new
      // broker-authored wrapper carrying an unrelated signature.
      const authorizationJson = canonicalJson(decision.payload);
      const authorizationSignatureB64 = Buffer.from(decision.signatureBase64url, "base64url").toString("base64");
      const authorizationId = `authm_${randomBytes(16).toString("hex")}`;
      this.db.prepare(`INSERT INTO owner_authorizations(
        authorization_id, request_id, decision, scope, reason, authorization_digest,
        authorization_payload_json, signature_b64, key_id, created_at, expires_at
      ) VALUES (?, ?, 'APPROVE', 'owner_mobile_exact_one_shot_effect', ?, ?, ?, ?, ?, ?, ?)`)
        .run(authorizationId, request.aenRequestId, "Authenticated Owner mobile execution permit", sha256(Buffer.from(authorizationJson)), authorizationJson,
          authorizationSignatureB64, decision.signerPublicKeySha256, authorizedAt, payload.serverDeadlineUtc);
      const ownerRequestUpdate = this.db.prepare("UPDATE owner_requests SET status = 'APPROVED', decided_at = ? WHERE request_id = ? AND status = 'PENDING'").run(authorizedAt, request.aenRequestId);
      if (Number(ownerRequestUpdate.changes) !== 1) throw new Error("AEN_EXTERNAL_OWNER_REQUEST_APPROVAL_CAS_FAILED");
      this.db.prepare(`INSERT INTO owner_mobile_effect_permits(
        permit_id, request_id, delegation_id, task_id, executor_root, effect_class, surface, operation,
        environment, subject_sha256, target_scope_sha256, gate_bundle_sha256, execution_plan_sha256,
        idempotency_key, resource_revision, custody_resource, epoch_id, epoch_fence, authorized_ledger_head_seq,
        authorized_ledger_head_hash, signed_decision_json, signed_decision_sha256, state, authorized_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AUTHORIZED', ?)`)
        .run(permitId, request.aenRequestId, delegation.delegation_id, request.executionPlan.taskId, request.executionPlan.executorRoot,
          request.effectClass, request.targetScope.surface, request.targetScope.operation, request.targetScope.environment,
          request.subjectSha256, request.targetScopeSha256, request.gateBundleSha256, request.executionPlanSha256,
          request.targetScope.idempotencyKey, request.targetScope.resourceRevision, request.targetScope.custodyResource, current.epoch.epoch_id, Number(current.epoch.fence),
          current.ledger.head_seq, current.ledger.head_hash, canonicalJson(decision), decisionSha256, authorizedAt);
      const event = this.appendEvent({
        actor: "OWNER_MOBILE_DELEGATE", eventType: "OWNER_MOBILE_EXACT_E4_AUTHORIZED",
        subjectType: "external_effect_permit", subjectId: permitId,
        payload: { permit_id: permitId, request_id: request.aenRequestId, effect_class: request.effectClass, surface: request.targetScope.surface, operation: request.targetScope.operation, target_scope_sha256: request.targetScopeSha256, execution_plan_sha256: request.executionPlanSha256, delegation_id: delegation.delegation_id },
      });
      return { terminal: "OWNER_MOBILE_ONE_SHOT_E4_AUTHORIZED", permitId, aenRequestId: request.aenRequestId, executionAllowed: true, custodyTransferred: false, evidenceEvent: event };
    });
  }

  claimPermit(permitId, expectedDecisionSha256) {
    return this.transaction(() => {
      const permit = this.row("SELECT * FROM owner_mobile_effect_permits WHERE permit_id = ?", permitId);
      if (!permit) throw new Error("UNKNOWN_OWNER_MOBILE_EXECUTION_PERMIT");
      if (permit.signed_decision_sha256 !== expectedDecisionSha256) throw new Error("PERMIT_DECISION_DIGEST_MISMATCH");
      if (permit.state !== "AUTHORIZED") {
        if (["CLAIMED", "DISPATCHED", "COMMITTED", "KNOWN_NONCOMMIT", "UNKNOWN_QUARANTINED"].includes(permit.state)) return permitProjection(permit, `OWNER_MOBILE_PERMIT_${permit.state}`);
        throw new Error(`OWNER_MOBILE_PERMIT_NOT_CLAIMABLE:${permit.state}`);
      }
      const decision = parseStrictJson(permit.signed_decision_json, "Stored signed mobile decision");
      this.requireActiveDelegation(permit.delegation_id, new Date().toISOString());
      this.assertCurrentExecutionPreconditions(decision.payload.requestSnapshot);
      const claimNonce = randomBytes(16).toString("hex");
      const claimedAt = new Date().toISOString();
      const changed = this.db.prepare("UPDATE owner_mobile_effect_permits SET state = 'CLAIMED', claim_nonce = ?, claimed_at = ? WHERE permit_id = ? AND state = 'AUTHORIZED'").run(claimNonce, claimedAt, permitId);
      if (Number(changed.changes) !== 1) throw new Error("OWNER_MOBILE_PERMIT_CLAIM_CAS_FAILED");
      const event = this.appendEvent({ actor: "OWNER_MOBILE_EXECUTIVE_BROKER", eventType: "OWNER_MOBILE_EFFECT_PERMIT_CLAIMED", subjectType: "external_effect_permit", subjectId: permitId, payload: { claim_nonce_sha256: sha256(Buffer.from(claimNonce)), signed_decision_sha256: expectedDecisionSha256 } });
      return { terminal: "OWNER_MOBILE_EXECUTION_PERMIT_CLAIMED", permitId, claimNonce, state: "CLAIMED", evidenceEvent: event };
    });
  }

  markDispatched(permitId, claimNonce) {
    return this.transaction(() => {
      const at = new Date().toISOString();
      const changed = this.db.prepare("UPDATE owner_mobile_effect_permits SET state = 'DISPATCHED', dispatched_at = ? WHERE permit_id = ? AND state = 'CLAIMED' AND claim_nonce = ?").run(at, permitId, claimNonce);
      if (Number(changed.changes) !== 1) throw new Error("OWNER_MOBILE_PERMIT_DISPATCH_CAS_FAILED");
      const event = this.appendEvent({ actor: "OWNER_MOBILE_EXECUTIVE_BROKER", eventType: "OWNER_MOBILE_EFFECT_DISPATCHED", subjectType: "external_effect_permit", subjectId: permitId, payload: { dispatched_at: at } });
      return { terminal: "OWNER_MOBILE_EFFECT_DISPATCHED", permitId, evidenceEvent: event };
    });
  }

  closePermit(permitId, claimNonce, receipt) {
    if (!new Set(["COMMITTED", "KNOWN_NONCOMMIT", "UNKNOWN_QUARANTINED"]).has(receipt.terminal)) throw new Error("INVALID_EFFECT_RECEIPT_TERMINAL");
    const receiptJson = canonicalJson(receipt);
    const receiptSha256 = sha256(Buffer.from(receiptJson));
    return this.transaction(() => {
      const permit = this.row("SELECT * FROM owner_mobile_effect_permits WHERE permit_id = ?", permitId);
      if (!permit || permit.claim_nonce !== claimNonce) throw new Error("EFFECT_RECEIPT_CLAIM_BINDING_MISMATCH");
      if (["COMMITTED", "KNOWN_NONCOMMIT", "UNKNOWN_QUARANTINED"].includes(permit.state)) {
        if (permit.effect_receipt_sha256 === receiptSha256) return { terminal: permit.state, permitId, receiptSha256, idempotentReplay: true };
        throw new Error("EFFECT_RECEIPT_TERMINAL_CONFLICT");
      }
      if (permit.state !== "DISPATCHED") throw new Error(`EFFECT_RECEIPT_REQUIRES_DISPATCHED:${permit.state}`);
      const receiptId = `mer_${randomBytes(16).toString("hex")}`;
      const now = new Date().toISOString();
      this.db.prepare(`INSERT INTO owner_mobile_effect_receipts(
        receipt_id, permit_id, terminal, execution_exit_code, execution_stdout_sha256, execution_stderr_sha256,
        readback_json, readback_sha256, observed_poststate_sha256, receipt_json, receipt_sha256, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(receiptId, permitId, receipt.terminal, receipt.executionExitCode ?? null, receipt.executionStdoutSha256 ?? null,
          receipt.executionStderrSha256 ?? null, receipt.readback ? canonicalJson(receipt.readback) : null,
          receipt.readbackSha256 ?? null, receipt.observedPoststateSha256 ?? null, receiptJson, receiptSha256, now);
      this.db.prepare("UPDATE owner_mobile_effect_permits SET state = ?, effect_receipt_sha256 = ?, closed_at = ? WHERE permit_id = ?").run(receipt.terminal, receiptSha256, now, permitId);
      const event = this.appendEvent({ actor: "OWNER_MOBILE_EXECUTIVE_BROKER", eventType: `OWNER_MOBILE_EFFECT_${receipt.terminal}`, subjectType: "external_effect_permit", subjectId: permitId, payload: { receipt_id: receiptId, receipt_sha256: receiptSha256, unknown_quarantine: receipt.terminal === "UNKNOWN_QUARANTINED" } });
      return { terminal: receipt.terminal, permitId, receiptId, receiptSha256, retryAllowed: false, evidenceEvent: event };
    });
  }

  assertCurrentExecutionPreconditions(request) {
    const ledger = this.verifyLedgerChain();
    if (!ledger.valid) throw new Error("AEN_LEDGER_LINEAGE_INVALID");
    const capturedHead = this.row("SELECT seq, event_hash FROM ledger_events WHERE seq = ?", request.gateBundle.ledgerHeadSeq);
    if (!capturedHead || capturedHead.event_hash !== request.gateBundle.ledgerHeadHash || request.gateBundle.ledgerHeadSeq > ledger.head_seq) throw new Error("AEN_GATE_BUNDLE_LEDGER_HEAD_NOT_IN_CURRENT_LINEAGE");
    const epoch = this.row("SELECT * FROM epochs WHERE status = 'CURRENT' LIMIT 1");
    if (!epoch || epoch.epoch_id !== request.gateBundle.epochId || Number(epoch.fence) !== request.gateBundle.epochFence) throw new Error("AEN_EXECUTION_EPOCH_STALE");
    const now = Date.now();
    const roots = this.rows("SELECT root_id, status, current_epoch_id, last_attested_at FROM roots ORDER BY root_id");
    if (roots.length !== 3 || roots.some((root) => root.status !== "ATTESTED" || root.current_epoch_id !== epoch.epoch_id || !root.last_attested_at || now - Date.parse(root.last_attested_at) > 3600000)) throw new Error("AEN_TRIAD_NOT_CURRENT");
    const pairs = this.rows("SELECT pair_key FROM handshakes WHERE epoch_id = ? AND state = 'SEALED'", epoch.epoch_id);
    if (!new Set(pairs.map((row) => row.pair_key)).has("A0-C0") || !new Set(pairs.map((row) => row.pair_key)).has("A0-G0") || !new Set(pairs.map((row) => row.pair_key)).has("C0-G0")) throw new Error("AEN_PAIR_SEALS_INCOMPLETE");
    const readiness = this.rows("SELECT gate, root_id FROM readiness_evidence WHERE epoch_id = ? AND state = 'VALID'", epoch.epoch_id);
    for (const gate of ["W5_RECOVERY_RESTART", "W6_CUSTODY_ACCEPTANCE", "W7_LINEAGE_READBACK", "W8_VALIDATOR_INDEPENDENCE"]) for (const root of ["A0", "C0", "G0"]) if (!readiness.some((row) => row.gate === gate && row.root_id === root)) throw new Error("AEN_W5_W8_INCOMPLETE");
    const surface = request.targetScope.surface === "MODEL_PROVIDER" ? "OTHER" : request.targetScope.surface;
    const gates = this.rows("SELECT gate, state, evidence_digest FROM external_gates WHERE surface = ?", surface);
    for (const gateName of REQUIRED_GATES) {
      const current = gates.find((gate) => gate.gate === gateName);
      const captured = request.gateBundle.gates.find((gate) => gate.gate === gateName);
      if (!current || current.state !== "GREEN" || !current.evidence_digest || current.evidence_digest !== captured?.evidenceSha256) throw new Error(`AEN_EXTERNAL_GATE_NOT_CURRENT:${gateName}`);
    }
    const task = this.row("SELECT * FROM tasks WHERE task_id = ?", request.executionPlan.taskId);
    if (!task || task.status !== "RUNNING" || task.owner_hold !== 0 || task.preferred_root !== request.executionPlan.executorRoot) throw new Error("AEN_EXECUTOR_TASK_NOT_RUNNING");
    const custody = this.rows("SELECT * FROM custody_tokens WHERE task_id = ? AND holder_root = ? AND state = 'ACCEPTED'", task.task_id, request.executionPlan.executorRoot);
    const exactCustody = custody.find((token) => token.resource === request.executionPlan.custodyResource && ["EXECUTE", "CONTROL"].includes(token.mode) && token.epoch_id === epoch.epoch_id && Number(token.fence) > 0 && (!token.expires_at || Date.parse(token.expires_at) > now));
    if (!exactCustody) throw new Error("AEN_EXECUTOR_EXACT_CUSTODY_NOT_CURRENT");
    return { ledger, epoch, task, custody: [exactCustody] };
  }

  requireActiveDelegation(delegationId, atUtc) {
    const row = this.row("SELECT * FROM owner_mobile_delegations WHERE delegation_id = ? AND state = 'ACTIVE'", delegationId);
    if (!row || row.protocol !== PROTOCOL_VERSION || row.decision_public_key_sha256 !== this.configuration.trust.decisionPublicKeySha256 || row.policy_sha256 !== this.configuration.trust.policySha256 || row.effect_registry_sha256 !== this.configuration.trust.effectRegistrySha256 || row.root_trust_sha256 !== this.configuration.trust.sha256 || Date.parse(atUtc) < Date.parse(row.valid_from_utc) || Date.parse(atUtc) >= Date.parse(row.expires_at_utc)) throw new Error("OWNER_MOBILE_DELEGATION_NOT_ACTIVE_FOR_DECISION");
    const allowed = parseStrictJson(row.allowed_effect_classes_json, "Delegated effect classes");
    if (!Array.isArray(allowed)) throw new Error("OWNER_MOBILE_DELEGATION_CLASS_LIST_INVALID");
    row.allowedEffectClasses = allowed;
    verifyDelegationOwnerSeal(row, this.db);
    return row;
  }

  verifyLedgerChain() {
    const events = this.rows("SELECT * FROM ledger_events ORDER BY seq ASC");
    let previous = ZERO_HASH;
    let expectedSeq = 1;
    for (const event of events) {
      if (Number(event.seq) !== expectedSeq || event.previous_hash !== previous || sha256(Buffer.from(event.payload_json)) !== event.payload_digest) return { valid: false, seq: event.seq };
      const calculated = sha256(Buffer.from(canonicalJson({ seq: Number(event.seq), event_id: event.event_id, previous_hash: event.previous_hash, occurred_at: event.occurred_at, actor: event.actor, event_type: event.event_type, subject_type: event.subject_type, subject_id: event.subject_id, payload_digest: event.payload_digest })));
      if (calculated !== event.event_hash) return { valid: false, seq: event.seq };
      previous = event.event_hash; expectedSeq += 1;
    }
    return { valid: true, head_seq: events.length ? Number(events.at(-1).seq) : 0, head_hash: previous };
  }

  appendEvent({ actor, eventType, subjectType, subjectId, payload }) {
    const previous = this.row("SELECT seq, event_hash FROM ledger_events ORDER BY seq DESC LIMIT 1") || { seq: 0, event_hash: ZERO_HASH };
    const seq = Number(previous.seq) + 1;
    const occurredAt = new Date().toISOString();
    const payloadJson = canonicalJson(payload || {});
    const payloadDigest = sha256(Buffer.from(payloadJson));
    const eventId = `evt_${randomBytes(16).toString("hex")}`;
    const eventHash = sha256(Buffer.from(canonicalJson({ seq, event_id: eventId, previous_hash: previous.event_hash, occurred_at: occurredAt, actor, event_type: eventType, subject_type: subjectType, subject_id: subjectId, payload_digest: payloadDigest })));
    this.db.prepare(`INSERT INTO ledger_events(seq, event_id, previous_hash, event_hash, occurred_at, actor, event_type, subject_type, subject_id, payload_json, payload_digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(seq, eventId, previous.event_hash, eventHash, occurredAt, actor, eventType, subjectType, subjectId, payloadJson, payloadDigest);
    return { seq, event_id: eventId, event_hash: eventHash, previous_hash: previous.event_hash };
  }

  transaction(callback) {
    this.db.exec("BEGIN IMMEDIATE");
    try { const result = callback(); this.db.exec("COMMIT"); return result; }
    catch (error) { try { this.db.exec("ROLLBACK"); } catch { /* preserve original */ } throw error; }
  }
  row(sql, ...params) { return this.db.prepare(sql).get(...params); }
  rows(sql, ...params) { return this.db.prepare(sql).all(...params); }
}

export function buildDelegationRecord(configuration, options = {}) {
  const now = options.now || new Date();
  const expires = options.expiresAtUtc || new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString();
  return {
    schemaVersion: "2.0", documentClass: "OWNER_MOBILE_EXECUTIVE_DELEGATION",
    delegationId: configuration.trust.mobileDelegationId,
    decisionPublicKeyPem: configuration.trust.decisionPublicKeyPem,
    decisionPublicKeySha256: configuration.trust.decisionPublicKeySha256,
    policySha256: configuration.trust.policySha256,
    effectRegistrySha256: configuration.trust.effectRegistrySha256,
    rootTrustSha256: configuration.trust.sha256,
    allowedEffectClasses: [...EXTERNAL_EFFECT_CLASSES],
    maxPermitTtlSeconds: 3600,
    validFromUtc: now.toISOString(), expiresAtUtc: expires,
    perEffectDesktopApprovalRequired: false,
    mobileApproveAutomaticallyDispatches: true,
    custodyTransferred: false,
  };
}

function validateDelegationCandidate(record, configuration) {
  if (record.schemaVersion !== "2.0" || record.documentClass !== "OWNER_MOBILE_EXECUTIVE_DELEGATION" || record.delegationId !== configuration.trust.mobileDelegationId || record.decisionPublicKeySha256 !== configuration.trust.decisionPublicKeySha256 || sha256(Buffer.from(record.decisionPublicKeyPem)) !== record.decisionPublicKeySha256 || record.policySha256 !== configuration.trust.policySha256 || record.effectRegistrySha256 !== configuration.trust.effectRegistrySha256 || record.rootTrustSha256 !== configuration.trust.sha256 || !Array.isArray(record.allowedEffectClasses) || record.allowedEffectClasses.some((value) => !EXTERNAL_EFFECT_CLASSES.has(value)) || !Number.isInteger(record.maxPermitTtlSeconds) || record.maxPermitTtlSeconds < 60 || record.maxPermitTtlSeconds > 3600 || !isIsoUtc(record.validFromUtc) || !isIsoUtc(record.expiresAtUtc) || Date.parse(record.expiresAtUtc) <= Date.parse(record.validFromUtc) || record.perEffectDesktopApprovalRequired !== false || record.mobileApproveAutomaticallyDispatches !== true || record.custodyTransferred !== false) throw new Error("OWNER_MOBILE_DELEGATION_CANDIDATE_INVALID");
}

function verifyDelegationOwnerSeal(row, db) {
  const publicPem = db.prepare("SELECT value FROM protocol_meta WHERE key = 'owner_public_key_pem'").get()?.value;
  const keyId = db.prepare("SELECT value FROM protocol_meta WHERE key = 'owner_key_id'").get()?.value;
  if (!publicPem || !keyId || keyId !== row.owner_key_id || sha256(Buffer.from(publicPem)) !== keyId || !verify(null, Buffer.from(row.owner_authorization_payload_json), createPublicKey(publicPem), Buffer.from(row.owner_signature_b64, "base64"))) throw new Error("OWNER_MOBILE_DELEGATION_OWNER_SEAL_INVALID");
  const authorization = parseStrictJson(row.owner_authorization_payload_json, "Owner mobile delegation authorization");
  assertExactKeys(authorization, ["action", "delegation", "ratifiedAtUtc"], [], "Owner mobile delegation authorization");
  const record = authorization.delegation;
  assertExactKeys(record, [
    "schemaVersion", "documentClass", "delegationId", "decisionPublicKeyPem", "decisionPublicKeySha256",
    "policySha256", "effectRegistrySha256", "rootTrustSha256", "allowedEffectClasses", "maxPermitTtlSeconds",
    "validFromUtc", "expiresAtUtc", "perEffectDesktopApprovalRequired", "mobileApproveAutomaticallyDispatches", "custodyTransferred",
  ], [], "Signed Owner mobile delegation");
  const signedRecordMatches = authorization.action === "OWNER_MOBILE_EXECUTIVE_DELEGATION_RATIFIED" &&
    isIsoUtc(authorization.ratifiedAtUtc) && authorization.ratifiedAtUtc === row.created_at &&
    record.schemaVersion === "2.0" && record.documentClass === "OWNER_MOBILE_EXECUTIVE_DELEGATION" &&
    record.delegationId === row.delegation_id && record.decisionPublicKeyPem === row.decision_public_key_pem &&
    record.decisionPublicKeySha256 === row.decision_public_key_sha256 && record.policySha256 === row.policy_sha256 &&
    record.effectRegistrySha256 === row.effect_registry_sha256 && record.rootTrustSha256 === row.root_trust_sha256 &&
    canonicalJson(record.allowedEffectClasses) === row.allowed_effect_classes_json &&
    record.maxPermitTtlSeconds === Number(row.max_permit_ttl_seconds) && record.validFromUtc === row.valid_from_utc &&
    record.expiresAtUtc === row.expires_at_utc && record.perEffectDesktopApprovalRequired === false &&
    record.mobileApproveAutomaticallyDispatches === true && record.custodyTransferred === false;
  if (!signedRecordMatches) throw new Error("OWNER_MOBILE_DELEGATION_SIGNED_RECORD_MISMATCH");
}

function verifyRevocationOwnerSeal(row, db, expectedDelegationId) {
  const publicPem = db.prepare("SELECT value FROM protocol_meta WHERE key = 'owner_public_key_pem'").get()?.value;
  const keyId = db.prepare("SELECT value FROM protocol_meta WHERE key = 'owner_key_id'").get()?.value;
  const payload = parseStrictJson(row.owner_authorization_payload_json, "Owner mobile delegation revocation");
  assertExactKeys(payload, ["schemaVersion", "documentClass", "action", "delegationId", "reason", "revokedAtUtc"], [], "Owner mobile delegation revocation");
  if (!publicPem || !keyId || row.delegation_id !== expectedDelegationId || payload.schemaVersion !== "2.0" || payload.documentClass !== "OWNER_MOBILE_EXECUTIVE_DELEGATION_REVOCATION" || payload.action !== "REVOKE_OWNER_MOBILE_EXECUTIVE_DELEGATION" || payload.delegationId !== expectedDelegationId || payload.revokedAtUtc !== row.created_at || !isIsoUtc(payload.revokedAtUtc) || sha256(Buffer.from(row.owner_authorization_payload_json)) !== row.authorization_digest || row.owner_key_id !== keyId || sha256(Buffer.from(publicPem)) !== keyId || !verify(null, Buffer.from(row.owner_authorization_payload_json), createPublicKey(publicPem), Buffer.from(row.owner_signature_b64, "base64"))) throw new Error("OWNER_MOBILE_DELEGATION_REVOCATION_SEAL_INVALID");
  return payload;
}

function verifyDecisionAgainstDelegation(decision, digest, delegation, configuration) {
  if (sha256(Buffer.from(canonicalJson(decision))) !== digest || decision.signerPublicKeySha256 !== delegation.decision_public_key_sha256 || decision.payload.policySha256 !== delegation.policy_sha256 || !delegation.allowedEffectClasses.includes(decision.payload.requestSnapshot.effectClass)) throw new Error("MOBILE_DECISION_DELEGATION_BINDING_INVALID");
  const signature = Buffer.from(decision.signatureBase64url, "base64url");
  if (signature.length !== 64 || !verify(null, Buffer.from(canonicalJson(decision.payload)), createPublicKey(delegation.decision_public_key_pem), signature)) throw new Error("MOBILE_DECISION_DELEGATED_SIGNATURE_INVALID");
  if (configuration.trust.decisionPublicKeySha256 !== delegation.decision_public_key_sha256) throw new Error("MOBILE_DECISION_ROOT_TRUST_KEY_MISMATCH");
}

function assertAenOwnerRequestBinding(ownerRequest, request) {
  const payload = parseStrictJson(ownerRequest.payload_json, "AEN external owner request payload");
  const expectedSubject = request.targetScope.surface === "MODEL_PROVIDER" ? "OTHER" : request.targetScope.surface;
  if (ownerRequest.subject_type !== "surface" || ownerRequest.subject_id !== expectedSubject || payload.surface !== expectedSubject || sha256(Buffer.from(ownerRequest.payload_json)) !== ownerRequest.payload_digest) throw new Error("AEN_EXTERNAL_OWNER_REQUEST_SURFACE_BINDING_MISMATCH");
  const binding = {
    subjectSha256: request.subjectSha256, targetScopeSha256: request.targetScopeSha256,
    gateBundleSha256: request.gateBundleSha256, executionPlanSha256: request.executionPlanSha256,
    taskId: request.executionPlan.taskId, idempotencyKey: request.targetScope.idempotencyKey,
    resourceRevision: request.targetScope.resourceRevision, custodyResource: request.targetScope.custodyResource,
  };
  if (payload.evidence?.owner_mobile_binding_sha256 !== sha256(Buffer.from(canonicalJson(binding)))) throw new Error("AEN_EXTERNAL_OWNER_REQUEST_EXACT_BINDING_MISMATCH");
}

function permitProjection(row, terminal) {
  return { terminal, permitId: row.permit_id, aenRequestId: row.request_id, state: row.state, executionAllowed: ["AUTHORIZED", "CLAIMED"].includes(row.state), custodyTransferred: false };
}

function delegationRowMatches(row, record) {
  return row.decision_public_key_pem === record.decisionPublicKeyPem && row.decision_public_key_sha256 === record.decisionPublicKeySha256 &&
    row.policy_sha256 === record.policySha256 && row.effect_registry_sha256 === record.effectRegistrySha256 &&
    row.root_trust_sha256 === record.rootTrustSha256 && row.allowed_effect_classes_json === canonicalJson(record.allowedEffectClasses) &&
    Number(row.max_permit_ttl_seconds) === record.maxPermitTtlSeconds && row.valid_from_utc === record.validFromUtc &&
    row.expires_at_utc === record.expiresAtUtc;
}

function canonicalPem(value) { return String(value).replace(/\r\n/g, "\n").trim(); }
function readTextSync(path) { if (!existsSync(path)) throw new Error(`REQUIRED_FILE_UNAVAILABLE:${path}`); return readFileSync(path, "utf8"); }
function readMigrationSync(configuration) {
  const path = resolve(configuration.paths.packageRoot, configuration.host.aen.executiveMigration);
  if (!existsSync(path)) throw new Error("AEN_MOBILE_EXECUTIVE_MIGRATION_UNAVAILABLE");
  // This synchronous read is deliberately isolated to the schema bootstrap path.
  return readFileSync(path, "utf8");
}
