import { randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";

import { assertExactKeys, canonicalize, cloneJson, isSha256, sha256Bytes, sha256Json } from "./canonical.mjs";
import { invariant } from "./errors.mjs";
import { MODES, PRIORITIES, ROOT_IDS } from "./config.mjs";

const ACTIVE_STATES = new Set(["OFFERED", "ACTIVE", "DRAINING", "READING_BACK", "EXPIRED_PENDING_RECONCILIATION", "UNKNOWN_QUARANTINED", "RECOVERY_REQUIRED"]);
const MUTATING_MODES = new Set(["EXCLUSIVE_WRITE", "EXCLUSIVE"]);
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,191}$/u;
const PRIORITY_WEIGHT = Object.freeze({ BACKGROUND: 100, NORMAL: 200, CRITICAL_PATH: 300, RECOVERY: 400, OWNER_EMERGENCY: 500 });
const QUEUE_AGING_SCORE_STEP = 100;
const MAX_FENCE_INCREMENT = 1_000_000;
const MAX_FILESET_PATH_BYTES = 4_096;
const ACTUATION_BROKER_PROTOCOL = "AGNG-SECTOR10-CUSTODY/1";

function asciiCaseFold(path) {
  return path.replace(/[A-Z]/gu, (character) => String.fromCharCode(character.charCodeAt(0) + 32));
}

function iso(value, code = "INVALID_TIME") {
  invariant(typeof value === "string" && !Number.isNaN(Date.parse(value)), code, "Expected an ISO-8601 timestamp.");
  return Date.parse(value);
}

function boundedString(value, name, pattern = SAFE_ID) {
  invariant(typeof value === "string" && pattern.test(value), "INVALID_COMMAND", `${name} has an invalid form.`, { name });
  return value;
}

function exactResourceVector(resources, maximum) {
  invariant(Array.isArray(resources) && resources.length > 0 && resources.length <= maximum, "INVALID_RESOURCE_VECTOR", "Claim requires a bounded non-empty resource vector.");
  const normalized = resources.map((item) => {
    invariant(item && typeof item === "object" && !Array.isArray(item), "INVALID_RESOURCE_VECTOR", "Each resource request must be an object.");
    assertExactKeys(item, ["resourceId", "mode", "units"], "resource request");
    boundedString(item.resourceId, "resourceId", /^[A-Za-z0-9][A-Za-z0-9:._/@+-]{0,255}$/u);
    invariant(MODES.includes(item.mode), "INVALID_MODE", "Unknown custody mode.", { mode: item.mode });
    const units = item.units ?? 1;
    invariant(Number.isSafeInteger(units) && units > 0 && units <= 10_000, "INVALID_UNITS", "Resource units must be positive.");
    return { resourceId: item.resourceId, mode: item.mode, units };
  }).sort((a, b) => a.resourceId.localeCompare(b.resourceId));
  invariant(new Set(normalized.map(({ resourceId }) => resourceId)).size === normalized.length, "DUPLICATE_RESOURCE", "A claim may name a resource only once.");
  return normalized;
}

function compatible(left, right, capacity) {
  if (left.mode === "SNAPSHOT_READ" || right.mode === "SNAPSHOT_READ") return true;
  if (left.mode === "SHARED_READ" && right.mode === "SHARED_READ") return true;
  if (left.mode === "COUNTED" && right.mode === "COUNTED") return left.units + right.units <= capacity;
  return false;
}

function nowIso(clock) { return clock().toISOString(); }
function after(nowMs, durationMs) { return new Date(nowMs + durationMs).toISOString(); }
function token(prefix) { return `${prefix}_${randomBytes(16).toString("hex")}`; }

function nextFence(current) {
  invariant(Number.isSafeInteger(current) && current >= 0 && current < Number.MAX_SAFE_INTEGER, "FENCE_SPACE_EXHAUSTED", "Resource fence cannot advance within the JSON safe-integer domain.");
  const bound = Math.min(MAX_FENCE_INCREMENT, Number.MAX_SAFE_INTEGER - current);
  const sampleDomain = 0x1_0000_0000;
  const rejectionLimit = Math.floor(sampleDomain / bound) * bound;
  let sample;
  do { sample = randomBytes(4).readUInt32BE(0); } while (sample >= rejectionLimit);
  return current + (sample % bound) + 1;
}

export class CustodyEngine {
  constructor(config, { clock = () => new Date(), monotonicClock = () => performance.now(), bootId = token("boot"), eventSink = null } = {}) {
    this.config = cloneJson(config);
    this.clock = clock;
    this.monotonicClock = monotonicClock;
    this.bootId = bootId;
    this.eventSink = eventSink;
    this.sequence = 0;
    this.resources = new Map();
    this.leases = new Map();
    this.queue = [];
    this.idempotency = new Map();
    this.events = [];
    this.leaseMonotonicDeadlines = new Map();
    this.handoffAcceptances = new Map();
    this.handoffAcceptanceMonotonicDeadlines = new Map();
    this.readbackAttestations = new Map();
    this.readbackAttestationMonotonicDeadlines = new Map();
    for (const resource of config.resourceCatalog) {
      if (resource.kind === "DYNAMIC_TEMPLATE") continue;
      this.resources.set(resource.resourceId, {
        ...cloneJson(resource),
        fence: 0,
        revision: 0,
        quarantine: null,
        registrationDigest: resource.registrationDigest ?? sha256Json(resource),
        metadata: cloneJson(resource.metadata ?? null)
      });
    }
    this.templates = new Map(config.resourceCatalog.filter(({ kind }) => kind === "DYNAMIC_TEMPLATE").map((entry) => [entry.resourceId, cloneJson(entry)]));
  }

  _emit(eventClass, payload) {
    const event = {
      sequence: ++this.sequence,
      eventClass,
      bootId: this.bootId,
      observedAtUtc: nowIso(this.clock),
      payload: cloneJson(payload)
    };
    this.events.push(event);
    if (this.eventSink) this.eventSink(eventClass, cloneJson(payload));
    return event;
  }

  _templateFor(resourceId) {
    if (/^FILESET:[0-9a-f]{64}$/u.test(resourceId)) return this.templates.get("FILESET:*");
    if (/^PROCESS_GROUP:[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(resourceId)) return this.templates.get("PROCESS_GROUP:*");
    if (/^EXTERNAL_EFFECT:[A-Z][A-Z0-9_]{1,63}:req_[0-9a-f]{32}$/u.test(resourceId)) return this.templates.get("EXTERNAL_EFFECT:*");
    return undefined;
  }

  registerResourceInstance(command) {
    assertExactKeys(command, ["resourceId", "templateId", "capacity", "allowedModes", "metadata", "registrationEvidenceSha256"], "resource registration");
    const { resourceId, templateId, capacity, allowedModes, metadata, registrationEvidenceSha256 } = command;
    boundedString(resourceId, "resourceId", /^[A-Za-z0-9][A-Za-z0-9:._/@+-]{0,255}$/u);
    invariant(!this.resources.has(resourceId), "RESOURCE_ALREADY_REGISTERED", "Resource instance is already registered.", { resourceId });
    const template = this.templates.get(templateId);
    invariant(template && this._templateFor(resourceId)?.resourceId === templateId, "RESOURCE_TEMPLATE_MISMATCH", "Resource instance does not match its built-in template.");
    invariant(isSha256(registrationEvidenceSha256), "REGISTRATION_EVIDENCE_INVALID", "Resource registration requires evidence digest.");
    invariant(Number.isSafeInteger(capacity) && capacity > 0 && capacity <= template.capacity, "RESOURCE_CAPACITY_INVALID", "Dynamic capacity exceeds template.");
    invariant(Array.isArray(allowedModes) && allowedModes.length > 0 && allowedModes.every((mode) => template.allowedModes.includes(mode)), "RESOURCE_MODE_INVALID", "Dynamic resource mode is outside its template.");
    if (templateId === "FILESET:*") {
      invariant(metadata && Array.isArray(metadata.paths) && metadata.paths.length > 0, "FILESET_PATHS_REQUIRED", "FILESET registration requires exact relative paths.");
      assertExactKeys(metadata, ["paths", "renameBoundary", "caseSensitive", "worktreeRealpathSha256"], "FILESET metadata");
      invariant(typeof metadata.caseSensitive === "boolean", "FILESET_CASE_POLICY_REQUIRED", "FILESET registration must bind the observed volume case-sensitivity policy.");
      invariant(metadata.worktreeRealpathSha256 === sha256Bytes(Buffer.from(this.config.worktreeAbsPath.normalize("NFC"), "utf8")), "FILESET_WORKTREE_BINDING_MISMATCH", "FILESET metadata does not bind the configured canonical worktree.");
      const normalizePath = (path) => {
        invariant(typeof path === "string" && path === path.normalize("NFC") && path.length > 0 && !path.startsWith("/") && !path.endsWith("/") && !path.includes("\\") && !/[\u0000-\u001f\u007f]/u.test(path), "FILESET_PATHS_INVALID", "FILESET path must be NFC, slash-delimited, safe, and worktree-relative.");
        invariant(Buffer.byteLength(path, "utf8") <= MAX_FILESET_PATH_BYTES, "FILESET_PATHS_INVALID", "FILESET path exceeds the bounded UTF-8 path limit.");
        const segments = path.split("/");
        invariant(segments.every((segment) => segment.length > 0 && segment !== "." && segment !== ".."), "FILESET_PATHS_INVALID", "FILESET path contains a dot or empty segment.");
        if (!metadata.caseSensitive) {
          invariant(/^[\x20-\x7e]+$/u.test(path), "FILESET_CASEFOLD_PROOF_UNAVAILABLE", "Case-insensitive FILESET disjointness is admitted only for bounded ASCII path bytes; use whole-worktree custody or an independently proved exact-inode resource for Unicode paths.");
          return asciiCaseFold(path);
        }
        return path;
      };
      const paths = metadata.paths.map(normalizePath).sort();
      invariant(new Set(paths).size === paths.length, "FILESET_PATHS_INVALID", "FILESET paths must be unique.");
      const renameBoundary = metadata.renameBoundary === null ? null : normalizePath(metadata.renameBoundary);
      if (renameBoundary !== null) invariant(paths.every((path) => path === renameBoundary || path.startsWith(`${renameBoundary}/`)), "FILESET_RENAME_BOUNDARY_INVALID", "Every FILESET path must fall within its declared rename boundary.");
      const canonicalMetadata = { paths, renameBoundary, caseSensitive: metadata.caseSensitive, worktreeRealpathSha256: metadata.worktreeRealpathSha256 };
      invariant(resourceId === `FILESET:${sha256Json(canonicalMetadata)}`, "FILESET_DIGEST_MISMATCH", "FILESET identifier does not bind canonical path/case/worktree metadata.");
      command.metadata = canonicalMetadata;
    } else if (templateId === "PROCESS_GROUP:*") {
      assertExactKeys(metadata, ["pid", "processGroupId", "sessionId", "launchEvidenceSha256"], "PROCESS_GROUP metadata");
      for (const key of ["pid", "processGroupId", "sessionId"]) invariant(Number.isSafeInteger(metadata[key]) && metadata[key] > 0, "PROCESS_GROUP_METADATA_INVALID", `${key} must be a positive process identifier.`);
      invariant(isSha256(metadata.launchEvidenceSha256), "PROCESS_GROUP_METADATA_INVALID", "PROCESS_GROUP metadata requires launch evidence.");
    } else if (templateId === "EXTERNAL_EFFECT:*") {
      assertExactKeys(metadata, ["surface", "requestId", "targetSha256", "idempotencyKeySha256", "aenPermitSha256"], "EXTERNAL_EFFECT metadata");
      invariant(typeof metadata.surface === "string" && /^[A-Z][A-Z0-9_]{1,63}$/u.test(metadata.surface), "EXTERNAL_EFFECT_METADATA_INVALID", "External surface is invalid.");
      invariant(typeof metadata.requestId === "string" && /^req_[0-9a-f]{32}$/u.test(metadata.requestId), "EXTERNAL_EFFECT_METADATA_INVALID", "External request ID is invalid.");
      for (const key of ["targetSha256", "idempotencyKeySha256", "aenPermitSha256"]) invariant(isSha256(metadata[key]), "EXTERNAL_EFFECT_METADATA_INVALID", `${key} must be SHA-256.`);
      invariant(resourceId === `EXTERNAL_EFFECT:${metadata.surface}:${metadata.requestId}`, "EXTERNAL_EFFECT_IDENTITY_MISMATCH", "External effect resource does not match its surface/request metadata.");
    }
    this.resources.set(resourceId, {
      resourceId,
      kind: templateId.slice(0, -2),
      capacity,
      allowedModes: [...allowedModes],
      fence: 0,
      revision: 0,
      quarantine: null,
      registrationDigest: registrationEvidenceSha256,
      metadata: cloneJson(command.metadata ?? metadata ?? null)
    });
    this._emit("RESOURCE_INSTANCE_REGISTERED", { resourceId, templateId, capacity, allowedModes, registrationEvidenceSha256 });
    return { terminal: "RESOURCE_INSTANCE_REGISTERED", resourceId };
  }

  _filesetOverlap(a, b) {
    if (a.kind !== "FILESET" || b.kind !== "FILESET") return false;
    invariant(a.metadata?.caseSensitive === b.metadata?.caseSensitive, "FILESET_CASE_POLICY_MISMATCH", "Cannot prove fileset disjointness across different case-sensitivity observations.");
    const pathsA = [...(a.metadata?.paths ?? []), ...(a.metadata?.renameBoundary ? [a.metadata.renameBoundary] : [])];
    const pathsB = [...(b.metadata?.paths ?? []), ...(b.metadata?.renameBoundary ? [b.metadata.renameBoundary] : [])];
    return pathsA.some((left) => pathsB.some((right) => left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`)));
  }

  _normalizeClaim(command) {
    assertExactKeys(command, [
      "requestId", "idempotencyKey", "payloadSha256", "rootId", "endpointId", "workOrderId", "taskId", "protocolEpoch", "aenBindingSha256",
      "operationClass", "operationIntentSha256", "expectedPoststateSha256", "readbackClass", "priorityClass", "leaseTtlMs", "hardTtlMs", "resources"
    ], "custody claim");
    const { payloadSha256, ...claimBody } = command;
    invariant(payloadSha256 === sha256Json(claimBody), "CLAIM_PAYLOAD_DIGEST_MISMATCH", "Claim payloadSha256 must bind every other canonical claim field.");
    for (const key of ["requestId", "idempotencyKey", "rootId", "endpointId", "workOrderId", "taskId", "protocolEpoch", "aenBindingSha256", "operationClass", "operationIntentSha256", "expectedPoststateSha256", "readbackClass", "payloadSha256"]) {
      if (key.endsWith("Sha256")) invariant(isSha256(command[key]), "INVALID_COMMAND", `${key} must be SHA-256.`);
      else boundedString(command[key], key, key === "endpointId" ? /^[A-Za-z][A-Za-z0-9:/.?&=_+-]{1,1023}$/u : SAFE_ID);
    }
    invariant(ROOT_IDS.includes(command.rootId), "INVALID_ROOT", "Only A0/C0/G0 may claim Sector 10 resources.");
    const configured = this.config.roots.find(({ rootId }) => rootId === command.rootId);
    invariant(configured?.endpointId === command.endpointId, "ENDPOINT_MISMATCH", "Claim endpoint does not match configured root.");
    invariant(command.protocolEpoch === this.config.epochId, "STALE_PROTOCOL_EPOCH", "Claim epoch is not current for this runtime.");
    invariant(PRIORITIES.includes(command.priorityClass), "INVALID_PRIORITY", "Claim priority is unknown.");
    const leaseTtlMs = command.leaseTtlMs ?? this.config.policy.defaultLeaseTtlMs;
    const hardTtlMs = command.hardTtlMs ?? this.config.policy.maxHardTtlMs;
    invariant(Number.isSafeInteger(leaseTtlMs) && leaseTtlMs > 0 && leaseTtlMs <= this.config.policy.maxLeaseTtlMs, "LEASE_TTL_INVALID", "Lease TTL exceeds policy.");
    invariant(Number.isSafeInteger(hardTtlMs) && hardTtlMs > leaseTtlMs && hardTtlMs <= this.config.policy.maxHardTtlMs, "HARD_DEADLINE_INVALID", "Hard deadline exceeds policy.");
    const resources = exactResourceVector(command.resources, this.config.policy.maxResourcesPerClaim);
    for (const requested of resources) {
      const resource = this.resources.get(requested.resourceId);
      invariant(resource, "RESOURCE_NOT_REGISTERED", "Every exact resource must be registered before claim.", { resourceId: requested.resourceId });
      invariant(resource.allowedModes.includes(requested.mode), "RESOURCE_MODE_NOT_ALLOWED", "Requested mode is not allowed for resource.", requested);
      invariant(requested.units <= resource.capacity, "RESOURCE_CAPACITY_EXCEEDED", "Requested units exceed resource capacity.", requested);
      invariant(resource.quarantine === null, "RESOURCE_QUARANTINED", "Resource remains quarantined.", { resourceId: requested.resourceId, quarantine: resource.quarantine });
    }
    return cloneJson({ ...command, leaseTtlMs, hardTtlMs, resources });
  }

  _activeReservations(excludeLeaseId = null) {
    return [...this.leases.values()].filter((lease) => ACTIVE_STATES.has(lease.state) && lease.leaseId !== excludeLeaseId);
  }

  _conflicts(claim, excludeLeaseId = null) {
    const blockers = [];
    const reservations = this._activeReservations(excludeLeaseId);
    for (const requested of claim.resources.filter(({ mode }) => mode === "COUNTED")) {
      const resource = this.resources.get(requested.resourceId);
      const heldUnits = reservations.flatMap(({ resources }) => resources).filter(({ resourceId, mode }) => resourceId === requested.resourceId && mode === "COUNTED").reduce((sum, { units }) => sum + units, 0);
      if (heldUnits + requested.units > resource.capacity) blockers.push({ leaseId: null, resourceId: requested.resourceId, heldResourceId: requested.resourceId, aggregateUnits: heldUnits, requestedUnits: requested.units, capacity: resource.capacity });
    }
    for (const lease of reservations) {
      for (const requested of claim.resources) {
        const resource = this.resources.get(requested.resourceId);
        for (const held of lease.resources) {
          const heldResource = this.resources.get(held.resourceId);
          const same = held.resourceId === requested.resourceId;
          const overlappingFilesets = this._filesetOverlap(resource, heldResource);
          const worktreeVsFileset = (resource.kind === "WORKTREE" && heldResource.kind === "FILESET") || (resource.kind === "FILESET" && heldResource.kind === "WORKTREE");
          if ((same && !compatible(requested, held, resource.capacity)) || ((overlappingFilesets || worktreeVsFileset) && (MUTATING_MODES.has(requested.mode) || MUTATING_MODES.has(held.mode)))) {
            blockers.push({ leaseId: lease.leaseId, resourceId: requested.resourceId, heldResourceId: held.resourceId });
          }
        }
      }
    }
    return blockers;
  }

  _writerWaitingAhead(claim) {
    const now = this.monotonicClock();
    return this.queue.some((queued) => {
      if (!queued.claim.resources.some(({ mode }) => MUTATING_MODES.has(mode))) return false;
      if (!this._claimsShareConflictDomain(queued.claim, claim)) return false;
      const queuedScore = this._effectiveQueueScore(queued, now);
      const incomingScore = PRIORITY_WEIGHT[claim.priorityClass];
      return queuedScore >= incomingScore;
    });
  }

  _bindingsShareConflictDomain(left, right) {
    if (left.resourceId === right.resourceId) return true;
    const leftResource = this.resources.get(left.resourceId);
    const rightResource = this.resources.get(right.resourceId);
    return this._filesetOverlap(leftResource, rightResource)
      || (leftResource.kind === "WORKTREE" && rightResource.kind === "FILESET")
      || (leftResource.kind === "FILESET" && rightResource.kind === "WORKTREE");
  }

  _claimsShareConflictDomain(left, right) {
    return left.resources.some((leftBinding) => right.resources.some((rightBinding) => this._bindingsShareConflictDomain(leftBinding, rightBinding)));
  }

  _effectiveQueueScore(queued, now = this.monotonicClock()) {
    const elapsed = Math.max(0, now - queued.queuedAtMonotonicMs);
    return PRIORITY_WEIGHT[queued.claim.priorityClass]
      + Math.floor(elapsed / this.config.policy.queueAgingMs) * QUEUE_AGING_SCORE_STEP;
  }

  _createOffer(claim) {
    const now = this.clock().getTime();
    const monotonicNow = this.monotonicClock();
    const leaseId = token("lease");
    const resources = claim.resources.map((requested) => {
      const resource = this.resources.get(requested.resourceId);
      if (MUTATING_MODES.has(requested.mode) || requested.mode === "EXCLUSIVE" || requested.mode === "COUNTED") resource.fence = nextFence(resource.fence);
      return { ...requested, fence: resource.fence, snapshotRevision: resource.revision };
    });
    const lease = {
      leaseId,
      requestId: claim.requestId,
      idempotencyKey: claim.idempotencyKey,
      payloadSha256: claim.payloadSha256,
      rootId: claim.rootId,
      endpointId: claim.endpointId,
      workOrderId: claim.workOrderId,
      taskId: claim.taskId,
      protocolEpoch: claim.protocolEpoch,
      aenBindingSha256: claim.aenBindingSha256,
      operationClass: claim.operationClass,
      operationIntentSha256: claim.operationIntentSha256,
      expectedPoststateSha256: claim.expectedPoststateSha256,
      readbackClass: claim.readbackClass,
      priorityClass: claim.priorityClass,
      resources,
      scopeDigestSha256: sha256Json(resources),
      state: "OFFERED",
      bootId: this.bootId,
      issuedSequence: this.sequence + 1,
      offeredAtUtc: new Date(now).toISOString(),
      acceptByUtc: after(now, Math.min(15_000, claim.leaseTtlMs)),
      renewDeadlineUtc: after(now, claim.leaseTtlMs),
      hardDeadlineUtc: after(now, claim.hardTtlMs),
      leaseTtlMs: claim.leaseTtlMs,
      heartbeatSequence: 0,
      checkpointSha256: null,
      readbackSha256: null,
      actuationAuthorization: null,
      actuation: null,
      terminal: null
    };
    this.leases.set(leaseId, lease);
    this.leaseMonotonicDeadlines.set(leaseId, {
      acceptByMs: monotonicNow + Math.min(15_000, claim.leaseTtlMs),
      renewDeadlineMs: monotonicNow + claim.leaseTtlMs,
      hardDeadlineMs: monotonicNow + claim.hardTtlMs
    });
    this._emit("CUSTODY_OFFERED", { leaseId, requestId: claim.requestId, rootId: claim.rootId, resources, acceptByUtc: lease.acceptByUtc, hardDeadlineUtc: lease.hardDeadlineUtc });
    return cloneJson(lease);
  }

  claim(command) {
    const claim = this._normalizeClaim(command);
    const prior = this.idempotency.get(claim.idempotencyKey);
    if (prior) {
      invariant(prior.payloadSha256 === claim.payloadSha256, "IDEMPOTENCY_DIGEST_CONFLICT_QUARANTINED", "Idempotency key was reused with different bytes.", { idempotencyKey: claim.idempotencyKey });
      const lease = prior.leaseId ? this.leases.get(prior.leaseId) : null;
      return lease ? cloneJson(lease) : cloneJson(prior.result);
    }
    const blockers = this._conflicts(claim);
    if (blockers.length > 0 || this._writerWaitingAhead(claim)) {
      invariant(this.queue.length < this.config.policy.maxQueuedRequests, "QUEUE_CAPACITY_EXCEEDED", "Custody queue is full.");
      const queuedAtMs = this.clock().getTime();
      const queuedAtMonotonicMs = this.monotonicClock();
      const queued = { claim, queuedAtMs, queuedAtMonotonicMs, queueDeadlineMonotonicMs: queuedAtMonotonicMs + claim.hardTtlMs, queueDeadlineUtc: new Date(queuedAtMs + claim.hardTtlMs).toISOString(), ticket: ++this.sequence, blockers };
      this.queue.push(queued);
      const result = { terminal: "CUSTODY_QUEUED", requestId: claim.requestId, ticket: queued.ticket, queueDeadlineUtc: queued.queueDeadlineUtc, blockers, resourcesAllocated: 0 };
      this.idempotency.set(claim.idempotencyKey, { payloadSha256: claim.payloadSha256, result });
      this._emit("CUSTODY_QUEUED", result);
      return cloneJson(result);
    }
    const offer = this._createOffer(claim);
    this.idempotency.set(claim.idempotencyKey, { payloadSha256: claim.payloadSha256, leaseId: offer.leaseId });
    return offer;
  }

  previewClaim(command) {
    const claim = this._normalizeClaim(command);
    const blockers = this._conflicts(claim);
    const writerWaitingAhead = this._writerWaitingAhead(claim);
    const wouldQueue = blockers.length > 0 || writerWaitingAhead;
    return cloneJson({
      terminal: wouldQueue ? "SHADOW_WOULD_QUEUE_NONEXECUTABLE" : "SHADOW_WOULD_OFFER_NONEXECUTABLE",
      requestId: claim.requestId,
      rootId: claim.rootId,
      resources: claim.resources,
      blockers,
      writerWaitingAhead,
      wouldAllocateAtomically: !wouldQueue,
      resourcesAllocated: 0,
      leaseId: null,
      fenceIssued: false,
      idempotencyConsumed: false
    });
  }

  accept(command) {
    assertExactKeys(command, ["leaseId", "rootId", "endpointId", "offerScopeDigestSha256"], "accept command");
    const { leaseId, rootId, endpointId, offerScopeDigestSha256 } = command;
    const lease = this._lease(leaseId);
    invariant(lease.state === "OFFERED", "LEASE_NOT_OFFERED", "Only an offered lease may be accepted.");
    this._holder(lease, rootId, endpointId);
    invariant(lease.scopeDigestSha256 === offerScopeDigestSha256, "OFFER_SCOPE_MISMATCH", "Accepted scope must match exact offered resources.");
    const deadlines = this.leaseMonotonicDeadlines.get(leaseId);
    invariant(deadlines && this.monotonicClock() <= deadlines.acceptByMs, "OFFER_EXPIRED", "Custody offer expired before acceptance under the in-process monotonic clock.");
    lease.state = "ACTIVE";
    lease.acceptedAtUtc = nowIso(this.clock);
    this._emit("CUSTODY_ACTIVATED", { leaseId, rootId, resources: lease.resources, scopeDigestSha256: lease.scopeDigestSha256 });
    return cloneJson(lease);
  }

  heartbeat(command) {
    assertExactKeys(command, ["leaseId", "rootId", "endpointId", "previousHeartbeatSequence", "checkpointSha256"], "heartbeat command");
    const { leaseId, rootId, endpointId, previousHeartbeatSequence, checkpointSha256 } = command;
    const lease = this._lease(leaseId);
    invariant(lease.state === "ACTIVE", "LEASE_NOT_ACTIVE", "Heartbeat requires ACTIVE custody.");
    this._holder(lease, rootId, endpointId);
    invariant(previousHeartbeatSequence === lease.heartbeatSequence, "HEARTBEAT_CAS_MISMATCH", "Heartbeat sequence is stale.");
    invariant(isSha256(checkpointSha256), "CHECKPOINT_DIGEST_INVALID", "Heartbeat requires current checkpoint digest.");
    const now = this.clock().getTime();
    const monotonicNow = this.monotonicClock();
    const deadlines = this.leaseMonotonicDeadlines.get(leaseId);
    invariant(deadlines && monotonicNow <= deadlines.renewDeadlineMs + this.config.policy.heartbeatGraceMs && monotonicNow < deadlines.hardDeadlineMs, "LEASE_EXPIRED", "Lease cannot be renewed after its monotonic deadline.");
    lease.heartbeatSequence += 1;
    lease.checkpointSha256 = checkpointSha256;
    lease.renewDeadlineUtc = new Date(Math.min(now + lease.leaseTtlMs, iso(lease.hardDeadlineUtc))).toISOString();
    deadlines.renewDeadlineMs = Math.min(monotonicNow + lease.leaseTtlMs, deadlines.hardDeadlineMs);
    this._emit("CUSTODY_HEARTBEAT", { leaseId, heartbeatSequence: lease.heartbeatSequence, checkpointSha256, renewDeadlineUtc: lease.renewDeadlineUtc });
    return cloneJson(lease);
  }

  validateMutation(command) {
    assertExactKeys(command, ["leaseId", "rootId", "endpointId", "protocolEpoch", "resourceId", "fence", "operationDigestSha256"], "mutation validation");
    const { leaseId, rootId, endpointId, protocolEpoch, resourceId, fence, operationDigestSha256 } = command;
    const lease = this._lease(leaseId);
    invariant(lease.state === "ACTIVE", "STALE_OR_INACTIVE_LEASE", "Mutation requires ACTIVE custody.");
    this._holder(lease, rootId, endpointId);
    invariant(protocolEpoch === this.config.epochId && lease.protocolEpoch === protocolEpoch, "STALE_PROTOCOL_EPOCH", "Mutation epoch is stale.");
    invariant(lease.bootId === this.bootId, "STALE_BOOT_FENCE", "Mutation lease belongs to a prior broker boot.");
    invariant(isSha256(operationDigestSha256) && operationDigestSha256 === lease.operationIntentSha256, "OPERATION_DIGEST_MISMATCH", "Mutation bytes do not match the exact operation intent admitted with this lease.");
    const binding = lease.resources.find((entry) => entry.resourceId === resourceId);
    invariant(binding && MUTATING_MODES.has(binding.mode), "RESOURCE_NOT_MUTABLE_IN_LEASE", "Lease does not hold a mutable mode for this resource.");
    invariant(binding.fence === fence && this.resources.get(resourceId).fence === fence, "STALE_RESOURCE_FENCE", "Resource fence is stale.");
    const monotonicNow = this.monotonicClock();
    const deadlines = this.leaseMonotonicDeadlines.get(leaseId);
    invariant(deadlines && monotonicNow <= deadlines.renewDeadlineMs && monotonicNow < deadlines.hardDeadlineMs, "LEASE_EXPIRED", "Mutation lease has expired under the in-process monotonic clock.");
    const receipt = { decision: "ALLOW", leaseId, resourceId, fence, operationDigestSha256, validUntilUtc: new Date(Math.min(iso(lease.renewDeadlineUtc), this.clock().getTime() + 10_000)).toISOString() };
    receipt.validationReceiptSha256 = sha256Json(receipt);
    return receipt;
  }

  authorizeActuation(command, { authorizationEnvelopeSha256 } = {}) {
    assertExactKeys(command, [
      "authorizationId", "leaseId", "rootId", "endpointId", "protocolEpoch", "resourceId", "fence",
      "actionId", "scopeDigestSha256", "operationIntentSha256", "actionEnvelopeSha256",
      "actionPayloadDigestSha256", "expectedFocusDigestSha256", "actionType", "requestedMode", "batchCount"
    ], "actuation authorization");
    const {
      authorizationId, leaseId, rootId, endpointId, protocolEpoch, resourceId, fence,
      actionId, scopeDigestSha256, operationIntentSha256, actionEnvelopeSha256,
      actionPayloadDigestSha256, expectedFocusDigestSha256, actionType, requestedMode, batchCount
    } = command;
    invariant(typeof authorizationId === "string" && /^actauth_[0-9a-f]{32}$/u.test(authorizationId), "ACTUATION_AUTHORIZATION_ID_INVALID", "Actuation authorization ID is invalid.");
    invariant(isSha256(authorizationEnvelopeSha256), "ACTUATION_AUTHORIZATION_ENVELOPE_INVALID", "Actuation authorization must bind the exact holder-signed broker envelope.");
    invariant(![...this.leases.values()].some((entry) => entry.actuationAuthorization?.authorizationId === authorizationId), "ACTUATION_AUTHORIZATION_ID_REUSED", "Actuation authorization ID is already bound.");
    const lease = this._lease(leaseId);
    this._holder(lease, rootId, endpointId);
    const validation = this.validateMutation({ leaseId, rootId, endpointId, protocolEpoch, resourceId, fence, operationDigestSha256: operationIntentSha256 });
    invariant(lease.scopeDigestSha256 === scopeDigestSha256, "ACTUATION_AUTHORIZATION_SCOPE_MISMATCH", "Actuation authorization scope does not match the accepted lease.");
    invariant(lease.actuationAuthorization === null && lease.actuation === null, "ACTUATION_AUTHORIZATION_ALREADY_ESTABLISHED", "Lease already has an actuation authorization or started action.");
    invariant(typeof actionId === "string" && /^act_[0-9a-f]{32}$/u.test(actionId), "ACTUATION_ID_INVALID", "Action ID is invalid.");
    for (const [name, value] of Object.entries({ scopeDigestSha256, operationIntentSha256, actionEnvelopeSha256, actionPayloadDigestSha256, expectedFocusDigestSha256 })) invariant(isSha256(value), "ACTUATION_DIGEST_INVALID", `${name} must be SHA-256.`);
    boundedString(actionType, "actionType", /^(?:KEY_CHORD|TEXT_ENTRY_WITHOUT_CLIPBOARD|POINTER_CLICK)$/u);
    invariant(requestedMode === "LIVE", "ACTUATION_MODE_DENIED", "Only explicit LIVE action may be authorized.");
    invariant(Number.isSafeInteger(batchCount) && batchCount > 0 && batchCount <= 64, "ACTUATION_BATCH_INVALID", "Actuation authorization batch count is invalid.");
    lease.actuationAuthorization = {
      authorizationId,
      state: "AUTHORIZED_NOT_STARTED",
      authorizationEnvelopeSha256,
      resourceId,
      fence,
      actionId,
      scopeDigestSha256,
      operationIntentSha256,
      actionEnvelopeSha256,
      actionPayloadDigestSha256,
      expectedFocusDigestSha256,
      actionType,
      requestedMode,
      batchCount,
      authorizedAtUtc: nowIso(this.clock)
    };
    this._emit("ACTUATION_HOLDER_AUTHORIZATION_COMMITTED", cloneJson(lease.actuationAuthorization));
    return cloneJson(lease.actuationAuthorization);
  }

  reserveActuationBatch({
    actionAuthorizationId, leaseId, protocolEpoch, resourceId, fence, actionId, operationIntentSha256,
    actionEnvelopeSha256, actionPayloadDigestSha256, expectedFocusDigestSha256,
    actionType, batchIndex, batchCount, eventCount, challengeNonce
  }) {
    const lease = this._lease(leaseId);
    const validation = this.validateMutation({
      leaseId,
      rootId: lease.rootId,
      endpointId: lease.endpointId,
      protocolEpoch,
      resourceId,
      fence,
      operationDigestSha256: operationIntentSha256
    });
    invariant(typeof actionId === "string" && /^act_[0-9a-f]{32}$/u.test(actionId), "ACTUATION_ID_INVALID", "Action ID is invalid.");
    for (const [name, value] of Object.entries({ operationIntentSha256, actionEnvelopeSha256, actionPayloadDigestSha256, expectedFocusDigestSha256 })) {
      invariant(isSha256(value), "ACTUATION_DIGEST_INVALID", `${name} must be SHA-256.`);
    }
    boundedString(actionType, "actionType", /^[A-Z][A-Z0-9_]{1,63}$/u);
    invariant(Number.isSafeInteger(batchIndex) && batchIndex >= 0 && Number.isSafeInteger(batchCount) && batchCount > batchIndex && batchCount <= 64, "ACTUATION_BATCH_INVALID", "Actuation batch index/count is invalid.");
    invariant(Number.isSafeInteger(eventCount) && eventCount > 0 && eventCount <= 1024, "ACTUATION_EVENT_COUNT_INVALID", "Actuation event count is invalid.");
    invariant(typeof challengeNonce === "string" && /^[0-9a-f]{32}$/u.test(challengeNonce), "ACTUATION_CHALLENGE_INVALID", "Actuation challenge is invalid.");

    const authorization = lease.actuationAuthorization;
    invariant(authorization && authorization.authorizationId === actionAuthorizationId, "ACTUATION_HOLDER_AUTHORIZATION_REQUIRED", "Actuation requires the exact durable holder-signed authorization.");
    const authorizationBindings = {
      resourceId, fence, actionId, scopeDigestSha256: lease.scopeDigestSha256,
      operationIntentSha256, actionEnvelopeSha256, actionPayloadDigestSha256,
      expectedFocusDigestSha256, actionType, requestedMode: "LIVE", batchCount
    };
    for (const [name, value] of Object.entries(authorizationBindings)) invariant(authorization[name] === value, "ACTUATION_AUTHORIZATION_BINDING_MISMATCH", "Actuation request does not match the exact holder-signed authorization.", { field: name });
    invariant(["AUTHORIZED_NOT_STARTED", "IN_PROGRESS"].includes(authorization.state), "ACTUATION_AUTHORIZATION_CONSUMED", "Actuation authorization is no longer usable.");

    const identity = {
      actionAuthorizationId,
      authorizationEnvelopeSha256: authorization.authorizationEnvelopeSha256,
      actionId,
      operationIntentSha256,
      actionEnvelopeSha256,
      actionPayloadDigestSha256,
      expectedFocusDigestSha256,
      actionType,
      batchCount
    };
    if (lease.actuation === null) {
      authorization.state = "IN_PROGRESS";
      lease.actuation = {
        ...identity,
        status: "IN_PROGRESS",
        nextBatchIndex: 0,
        batches: []
      };
    } else {
      for (const [name, value] of Object.entries(identity)) {
        invariant(lease.actuation[name] === value, "ACTUATION_IDENTITY_MISMATCH", "Every batch must bind the exact same admitted action.", { field: name });
      }
      invariant(lease.actuation.status === "IN_PROGRESS", "ACTUATION_NOT_IN_PROGRESS", "No new batch may open after actuation enters readback or quarantine.");
    }
    invariant(batchIndex === lease.actuation.nextBatchIndex, batchIndex < lease.actuation.nextBatchIndex ? "ACTUATION_VALIDATION_REPLAY_DENIED" : "ACTUATION_BATCH_OUT_OF_ORDER", "A batch may be reserved exactly once and only in monotonic order.", { batchIndex, nextBatchIndex: lease.actuation.nextBatchIndex });
    invariant(!lease.actuation.batches.some((batch) => batch.batchIndex === batchIndex), "ACTUATION_VALIDATION_REPLAY_DENIED", "A reserved batch can never receive a second execution allowance.");

    const reservation = {
      reservationId: token("actres"),
      batchIndex,
      eventCount,
      challengeNonce,
      state: "RESERVED_UNKNOWN_UNTIL_REPORT",
      reservedAtUtc: nowIso(this.clock),
      validUntilUtc: validation.validUntilUtc,
      validationReceiptSha256: null,
      reportRequestSha256: null,
      reportResponse: null,
      reportResponseSha256: null
    };
    lease.actuation.batches.push(reservation);
    this._emit("ACTUATION_BATCH_RESERVED", {
      leaseId,
      actionId,
      operationIntentSha256,
      actionEnvelopeSha256,
      expectedFocusDigestSha256,
      resourceId,
      fence,
      reservationId: reservation.reservationId,
      batchIndex,
      batchCount,
      eventCount,
      challengeNonce,
      validUntilUtc: validation.validUntilUtc
    });
    return cloneJson(reservation);
  }

  bindActuationValidationReceipt({ leaseId, reservationId, validationReceiptSha256 }) {
    const lease = this._lease(leaseId);
    const batch = lease.actuation?.batches.find((entry) => entry.reservationId === reservationId);
    invariant(batch && batch.state === "RESERVED_UNKNOWN_UNTIL_REPORT" && batch.validationReceiptSha256 === null, "ACTUATION_RESERVATION_NOT_BINDABLE", "Actuation reservation is not awaiting its validation receipt.");
    invariant(isSha256(validationReceiptSha256), "ACTUATION_VALIDATION_RECEIPT_INVALID", "Validation receipt digest is invalid.");
    batch.validationReceiptSha256 = validationReceiptSha256;
    return cloneJson(batch);
  }

  priorActuationReport({ leaseId, reservationId }) {
    const lease = this._lease(leaseId);
    const batch = lease.actuation?.batches.find((entry) => entry.reservationId === reservationId);
    invariant(batch, "ACTUATION_RESERVATION_NOT_FOUND", "Actuation report does not name a current reservation.");
    return batch.reportRequestSha256 === null ? null : {
      reportRequestSha256: batch.reportRequestSha256,
      response: cloneJson(batch.reportResponse)
    };
  }

  quarantineActuationReportConflict({ leaseId, reservationId, conflictingReportRequestSha256 }) {
    const lease = this._lease(leaseId);
    const batch = lease.actuation?.batches.find((entry) => entry.reservationId === reservationId);
    invariant(batch && batch.reportRequestSha256 !== null, "ACTUATION_REPORT_CONFLICT_TARGET_INVALID", "A conflicting report must name a reservation with an established durable report.");
    invariant(isSha256(conflictingReportRequestSha256), "ACTUATION_REPORT_DIGEST_INVALID", "Conflicting report request digest is invalid.");
    if (batch.conflictingReportRequestSha256 !== undefined) {
      invariant(batch.conflictingReportRequestSha256 === conflictingReportRequestSha256, "ACTUATION_REPORT_REUSE_CONFLICT_QUARANTINED", "A different conflicting report was already quarantined for this reservation.");
      return { terminal: "ACTUATION_REPORT_REUSE_CONFLICT_QUARANTINED", leaseState: lease.state };
    }
    invariant(["ACTIVE", "READING_BACK"].includes(lease.state), "ACTUATION_REPORT_REUSE_CONFLICT_QUARANTINED", "The reported reservation is no longer in an actuatable state.");
    batch.conflictingReportRequestSha256 = conflictingReportRequestSha256;
    lease.actuation.status = "UNKNOWN_QUARANTINED";
    lease.actuationAuthorization.state = "CONSUMED_UNKNOWN";
    lease.state = "UNKNOWN_QUARANTINED";
    lease.terminal = "UNKNOWN";
    for (const binding of lease.resources) {
      this.resources.get(binding.resourceId).quarantine = {
        leaseId,
        reason: "ACTUATION_REPORT_REUSE_CONFLICT",
        evidenceSha256: conflictingReportRequestSha256
      };
    }
    this._emit("ACTUATION_REPORT_REUSE_CONFLICT_QUARANTINED", {
      leaseId,
      reservationId,
      establishedReportRequestSha256: batch.reportRequestSha256,
      conflictingReportRequestSha256
    });
    return { terminal: "ACTUATION_REPORT_REUSE_CONFLICT_QUARANTINED", leaseState: lease.state };
  }

  reportActuationBatch({
    leaseId, reservationId, validationReceiptSha256, actionAuthorizationId, actionId,
    operationIntentSha256, actionEnvelopeSha256, expectedFocusDigestSha256,
    protocolEpoch, fence, batchIndex, batchCount, eventCount,
    challengeNonce, result, eventsPosted, failureCode
  }) {
    const lease = this._lease(leaseId);
    invariant(lease.actuation !== null, "ACTUATION_NOT_RESERVED", "Actuation report has no reserved action.");
    const actuation = lease.actuation;
    const bindings = { actionAuthorizationId, actionId, operationIntentSha256, actionEnvelopeSha256, expectedFocusDigestSha256, batchCount };
    for (const [name, value] of Object.entries(bindings)) invariant(actuation[name] === value, "ACTUATION_REPORT_BINDING_MISMATCH", "Actuation report does not bind the reserved action.", { field: name });
    invariant(protocolEpoch === lease.protocolEpoch && protocolEpoch === this.config.epochId, "STALE_PROTOCOL_EPOCH", "Actuation report epoch is stale.");
    const gui = lease.resources.find(({ resourceId, mode }) => resourceId.startsWith("GUI_SESSION:") && mode === "EXCLUSIVE");
    invariant(gui && gui.fence === fence && this.resources.get(gui.resourceId)?.fence === fence, "STALE_RESOURCE_FENCE", "Actuation report fence is stale.");
    const batch = actuation.batches.find((entry) => entry.reservationId === reservationId);
    invariant(batch && batch.batchIndex === batchIndex && batch.eventCount === eventCount && batch.challengeNonce === challengeNonce, "ACTUATION_REPORT_RESERVATION_MISMATCH", "Actuation report does not bind the exact reserved batch.");
    invariant(batch.state === "RESERVED_UNKNOWN_UNTIL_REPORT" && batch.reportRequestSha256 === null, "ACTUATION_REPORT_ALREADY_RECORDED", "Actuation batch already has a terminal report.");
    invariant(batch.validationReceiptSha256 === validationReceiptSha256 && isSha256(validationReceiptSha256), "ACTUATION_VALIDATION_RECEIPT_MISMATCH", "Actuation report does not bind the durable validation receipt.");
    invariant(["POSTED_AWAITING_READBACK", "PARTIAL_OR_UNKNOWN"].includes(result), "ACTUATION_REPORT_RESULT_INVALID", "Actuation report result is invalid.");
    invariant(Number.isSafeInteger(eventsPosted) && eventsPosted >= 0 && eventsPosted <= eventCount, "ACTUATION_REPORT_EVENT_COUNT_INVALID", "Reported event count is invalid.");
    boundedString(failureCode, "failureCode", /^(?:NONE|[A-Z][A-Z0-9_]{1,127})$/u);
    if (result === "POSTED_AWAITING_READBACK") {
      invariant(eventsPosted === eventCount && failureCode === "NONE", "ACTUATION_POSTED_REPORT_INVALID", "A posted report must establish every event post call and no failure code.");
      batch.state = "POSTED_AWAITING_READBACK";
      batch.eventsPosted = eventsPosted;
      actuation.nextBatchIndex += 1;
      if (actuation.nextBatchIndex === actuation.batchCount) {
        actuation.status = "READING_BACK";
        lease.state = "READING_BACK";
        lease.actuationAuthorization.state = "CONSUMED_AWAITING_READBACK";
      }
    } else {
      invariant(failureCode !== "NONE", "ACTUATION_UNKNOWN_REASON_REQUIRED", "Partial or unknown actuation requires a typed failure code.");
      batch.state = "PARTIAL_OR_UNKNOWN";
      batch.eventsPosted = eventsPosted;
      batch.failureCode = failureCode;
      actuation.status = "UNKNOWN_QUARANTINED";
      lease.state = "UNKNOWN_QUARANTINED";
      lease.terminal = "UNKNOWN";
      lease.actuationAuthorization.state = "CONSUMED_UNKNOWN";
      for (const binding of lease.resources) {
        this.resources.get(binding.resourceId).quarantine = {
          leaseId,
          reason: "ACTUATION_PARTIAL_OR_UNKNOWN",
          evidenceSha256: validationReceiptSha256
        };
      }
    }
    this._emit(result === "POSTED_AWAITING_READBACK" ? "ACTUATION_BATCH_POSTED_AWAITING_READBACK" : "ACTUATION_PARTIAL_OR_UNKNOWN_QUARANTINED", {
      leaseId,
      actionAuthorizationId,
      actionId,
      reservationId,
      validationReceiptSha256,
      batchIndex,
      batchCount,
      eventCount,
      eventsPosted,
      result,
      failureCode,
      leaseState: lease.state
    });
    return { terminal: result === "POSTED_AWAITING_READBACK" ? "ACTUATION_BATCH_POSTED_AWAITING_READBACK" : "ACTUATION_PARTIAL_OR_UNKNOWN_QUARANTINED", leaseState: lease.state, nextBatchIndex: actuation.nextBatchIndex };
  }

  bindActuationReportReceipt({ leaseId, reservationId, reportRequestSha256, reportResponse }) {
    const lease = this._lease(leaseId);
    const batch = lease.actuation?.batches.find((entry) => entry.reservationId === reservationId);
    invariant(batch && batch.reportRequestSha256 === null && batch.reportResponse === null, "ACTUATION_REPORT_NOT_BINDABLE", "Actuation report receipt cannot be bound twice.");
    invariant(isSha256(reportRequestSha256), "ACTUATION_REPORT_DIGEST_INVALID", "Actuation report request digest is invalid.");
    batch.reportRequestSha256 = reportRequestSha256;
    batch.reportResponse = cloneJson(reportResponse);
    batch.reportResponseSha256 = sha256Json(reportResponse);
    return cloneJson(batch);
  }

  beginDrain(command) {
    assertExactKeys(command, ["leaseId", "rootId", "endpointId", "checkpointSha256"], "begin-drain command");
    const { leaseId, rootId, endpointId, checkpointSha256 } = command;
    const lease = this._lease(leaseId);
    invariant(lease.state === "ACTIVE", "LEASE_NOT_ACTIVE", "Only ACTIVE custody may drain.");
    this._holder(lease, rootId, endpointId);
    invariant(lease.actuation === null, "ACTUATION_MUST_REACH_READBACK_OR_QUARANTINE", "A reserved GUI actuation cannot drain or hand off before typed readback/quarantine.");
    if (lease.actuationAuthorization !== null) lease.actuationAuthorization.state = "CANCELLED_KNOWN_NONCOMMIT";
    invariant(isSha256(checkpointSha256), "CHECKPOINT_DIGEST_INVALID", "Drain requires checkpoint digest.");
    lease.state = "DRAINING";
    lease.checkpointSha256 = checkpointSha256;
    this._emit("CUSTODY_DRAINING", { leaseId, checkpointSha256 });
    return cloneJson(lease);
  }

  submitReadback(command, { verifierAuthorizationEnvelopeSha256 } = {}) {
    assertExactKeys(command, [
      "readbackId", "leaseId", "verifierRootId", "verifierEndpointId", "protocolEpoch", "outcome",
      "operationIntentSha256", "expectedPoststateSha256", "resources", "readbackSha256",
      "independenceEvidenceSha256", "aenBindingSha256", "observedAtUtc", "expiresAtUtc"
    ], "independent readback attestation");
    const lease = this._lease(command.leaseId);
    invariant(["ACTIVE", "DRAINING", "READING_BACK", "UNKNOWN_QUARANTINED", "EXPIRED_PENDING_RECONCILIATION", "RECOVERY_REQUIRED"].includes(lease.state), "READBACK_LEASE_STATE_INVALID", "Independent readback requires a current closable or recovery lease state.");
    invariant(typeof command.readbackId === "string" && /^readback_[0-9a-f]{32}$/u.test(command.readbackId) && !this.readbackAttestations.has(command.readbackId), "READBACK_ID_INVALID", "Independent readback ID must be unique and canonical.");
    invariant(ROOT_IDS.includes(command.verifierRootId) && this.config.roots.find(({ rootId }) => rootId === command.verifierRootId)?.endpointId === command.verifierEndpointId, "READBACK_VERIFIER_INVALID", "Readback verifier must be an exact configured root endpoint.");
    invariant(command.verifierRootId !== lease.rootId || command.verifierEndpointId !== lease.endpointId, "READBACK_SELF_VERIFICATION_FORBIDDEN", "Lease holder cannot independently verify its own effect.");
    invariant(command.protocolEpoch === this.config.epochId && command.protocolEpoch === lease.protocolEpoch, "STALE_PROTOCOL_EPOCH", "Readback epoch is stale.");
    invariant(["LOCAL_POSTSTATE_ESTABLISHED", "KNOWN_NONCOMMIT", "COMMITTED"].includes(command.outcome), "READBACK_OUTCOME_INVALID", "Independent readback outcome is not a typed close/recovery outcome.");
    invariant(command.operationIntentSha256 === lease.operationIntentSha256 && command.expectedPoststateSha256 === lease.expectedPoststateSha256, "READBACK_OPERATION_BINDING_MISMATCH", "Readback does not bind the lease's exact operation intent and expected poststate.");
    for (const key of ["operationIntentSha256", "expectedPoststateSha256", "readbackSha256", "independenceEvidenceSha256", "aenBindingSha256"]) invariant(isSha256(command[key]), "READBACK_DIGEST_INVALID", `${key} must be SHA-256.`);
    invariant(isSha256(verifierAuthorizationEnvelopeSha256), "READBACK_DIGEST_INVALID", "verifierAuthorizationEnvelopeSha256 must be SHA-256.");
    const expectedResources = lease.resources.map(({ resourceId, fence }) => ({ resourceId, fence })).sort((a, b) => a.resourceId.localeCompare(b.resourceId));
    invariant(Array.isArray(command.resources) && command.resources.every((entry) => entry && typeof entry === "object" && !Array.isArray(entry)), "READBACK_RESOURCE_VECTOR_INVALID", "Readback requires an exact resource/fence vector.");
    for (const entry of command.resources) {
      assertExactKeys(entry, ["resourceId", "fence"], "readback resource binding");
      invariant(typeof entry.resourceId === "string" && Number.isSafeInteger(entry.fence) && entry.fence >= 0, "READBACK_RESOURCE_VECTOR_INVALID", "Readback resource fences must be non-negative safe integers.");
    }
    const resources = cloneJson(command.resources).sort((a, b) => a.resourceId.localeCompare(b.resourceId));
    invariant(canonicalize(resources) === canonicalize(expectedResources), "READBACK_RESOURCE_VECTOR_MISMATCH", "Readback resource/fence vector does not match the exact lease.");
    const now = this.clock().getTime();
    const observed = Date.parse(command.observedAtUtc);
    const expires = Date.parse(command.expiresAtUtc);
    invariant(Number.isFinite(observed) && Number.isFinite(expires) && observed <= now + 30_000 && expires > now && expires > observed && expires - observed <= 300_000, "READBACK_TIME_INVALID", "Independent readback time window is invalid or stale.");
    const receiptCore = {
      readbackId: command.readbackId,
      leaseId: lease.leaseId,
      verifierRootId: command.verifierRootId,
      verifierEndpointId: command.verifierEndpointId,
      protocolEpoch: command.protocolEpoch,
      outcome: command.outcome,
      operationIntentSha256: command.operationIntentSha256,
      expectedPoststateSha256: command.expectedPoststateSha256,
      resources,
      readbackSha256: command.readbackSha256,
      independenceEvidenceSha256: command.independenceEvidenceSha256,
      aenBindingSha256: command.aenBindingSha256,
      observedAtUtc: command.observedAtUtc,
      expiresAtUtc: command.expiresAtUtc,
      verifierAuthorizationEnvelopeSha256
    };
    const attestation = {
      ...receiptCore,
      readbackReceiptSha256: sha256Json(receiptCore),
      state: "PRECOMMITTED",
      bootId: this.bootId,
      consumedBy: null,
      consumedAtUtc: null
    };
    this.readbackAttestations.set(attestation.readbackId, attestation);
    this.readbackAttestationMonotonicDeadlines.set(attestation.readbackId, this.monotonicClock() + Math.max(1, expires - now));
    this._emit("INDEPENDENT_READBACK_PRECOMMITTED", { readbackId: attestation.readbackId, leaseId: lease.leaseId, verifierRootId: attestation.verifierRootId, outcome: attestation.outcome, readbackReceiptSha256: attestation.readbackReceiptSha256, expiresAtUtc: attestation.expiresAtUtc });
    return cloneJson(attestation);
  }

  _consumeReadback({ lease, outcome, readbackId, readbackReceiptSha256, consumerClass }) {
    const attestation = this.readbackAttestations.get(readbackId);
    invariant(attestation && attestation.state === "PRECOMMITTED" && attestation.bootId === this.bootId, "INDEPENDENT_READBACK_REQUIRED", "Transition requires one current unconsumed independent readback precommit.");
    invariant(attestation.leaseId === lease.leaseId && attestation.outcome === outcome && attestation.readbackReceiptSha256 === readbackReceiptSha256 && isSha256(readbackReceiptSha256), "READBACK_CONSUMPTION_BINDING_MISMATCH", "Transition does not bind the exact independent readback receipt.");
    const deadline = this.readbackAttestationMonotonicDeadlines.get(readbackId);
    invariant(deadline !== undefined && this.monotonicClock() < deadline, "READBACK_PRECOMMIT_EXPIRED", "Independent readback expired before consumption.");
    attestation.state = "CONSUMED";
    attestation.consumedBy = consumerClass;
    attestation.consumedAtUtc = nowIso(this.clock);
    return attestation;
  }

  prepareHandoffSuccessor(command, { successorAuthorizationEnvelopeSha256 } = {}) {
    assertExactKeys(command, ["predecessorLeaseId", "successorClaim"], "handoff successor intent");
    const { predecessorLeaseId, successorClaim } = command;
    invariant(isSha256(successorAuthorizationEnvelopeSha256), "HANDOFF_SUCCESSOR_AUTHORIZATION_INVALID", "Successor precommit must bind its exact signed broker envelope.");
    const predecessor = this._lease(predecessorLeaseId);
    invariant(["ACTIVE", "DRAINING"].includes(predecessor.state) && predecessor.bootId === this.bootId, "PREDECESSOR_NOT_CURRENT", "Successor may precommit only against a current active or draining predecessor.");
    const claim = this._normalizeClaim(successorClaim);
    invariant(claim.rootId !== predecessor.rootId || claim.endpointId !== predecessor.endpointId, "HANDOFF_SUCCESSOR_NOT_DISTINCT", "Handoff successor must be a distinct root or endpoint.");
    invariant(JSON.stringify(claim.resources.map(({ resourceId, mode, units }) => ({ resourceId, mode, units }))) === JSON.stringify(predecessor.resources.map(({ resourceId, mode, units }) => ({ resourceId, mode, units }))), "HANDOFF_RESOURCE_MISMATCH", "Successor precommit requires the exact predecessor resource vector.");
    const otherBlockers = this._conflicts(claim, predecessorLeaseId);
    invariant(otherBlockers.length === 0, "HANDOFF_BLOCKED", "Another lease blocks the successor precommit.", { blockers: otherBlockers });
    invariant(!this.idempotency.has(claim.idempotencyKey), "HANDOFF_IDEMPOTENCY_ALREADY_USED", "Successor idempotency key was already consumed.");
    invariant(![...this.handoffAcceptances.values()].some((acceptance) => acceptance.state === "PRECOMMITTED" && acceptance.successorClaim.idempotencyKey === claim.idempotencyKey), "HANDOFF_SUCCESSOR_ALREADY_PRECOMMITTED", "Successor idempotency key already has an unconsumed handoff precommit.");
    const acceptanceId = token("handoff");
    const now = this.clock().getTime();
    const monotonicNow = this.monotonicClock();
    const predecessorDeadline = this.leaseMonotonicDeadlines.get(predecessorLeaseId);
    invariant(predecessorDeadline && monotonicNow < predecessorDeadline.hardDeadlineMs, "PREDECESSOR_LEASE_EXPIRED", "Predecessor hard deadline elapsed before successor precommit.");
    const expiresAfterMs = Math.min(claim.hardTtlMs, predecessorDeadline.hardDeadlineMs - monotonicNow);
    const acceptance = {
      acceptanceId,
      state: "PRECOMMITTED",
      terminal: null,
      bootId: this.bootId,
      predecessorLeaseId,
      successorRootId: claim.rootId,
      successorEndpointId: claim.endpointId,
      successorClaim: claim,
      successorClaimSha256: sha256Json(claim),
      successorAuthorizationEnvelopeSha256,
      precommittedAtUtc: new Date(now).toISOString(),
      expiresAtUtc: new Date(now + expiresAfterMs).toISOString(),
      committedSuccessorLeaseId: null,
      predecessorAuthorizationEnvelopeSha256: null
    };
    this.handoffAcceptances.set(acceptanceId, acceptance);
    this.handoffAcceptanceMonotonicDeadlines.set(acceptanceId, monotonicNow + expiresAfterMs);
    this._emit("HANDOFF_SUCCESSOR_INTENT_PRECOMMITTED", {
      acceptanceId,
      predecessorLeaseId,
      successorRootId: claim.rootId,
      successorEndpointId: claim.endpointId,
      successorClaimSha256: acceptance.successorClaimSha256,
      successorAuthorizationEnvelopeSha256,
      expiresAtUtc: acceptance.expiresAtUtc
    });
    return cloneJson(acceptance);
  }

  close(command) {
    assertExactKeys(command, ["leaseId", "rootId", "endpointId", "outcome", "readbackId", "readbackReceiptSha256"], "close command");
    const { leaseId, rootId, endpointId, outcome, readbackId, readbackReceiptSha256 } = command;
    const lease = this._lease(leaseId);
    invariant(["ACTIVE", "DRAINING", "READING_BACK"].includes(lease.state), "LEASE_NOT_CLOSABLE", "Lease state cannot close normally.");
    this._holder(lease, rootId, endpointId);
    if (lease.actuation !== null) invariant(lease.state === "READING_BACK" && lease.actuation.status === "READING_BACK", "ACTUATION_NOT_READY_TO_CLOSE", "Actuation may close only after every one-shot batch is reported and the lease is READING_BACK.");
    invariant(["LOCAL_POSTSTATE_ESTABLISHED", "KNOWN_NONCOMMIT", "COMMITTED"].includes(outcome), "INVALID_CLOSE_OUTCOME", "Close requires a typed established outcome.");
    const readback = this._consumeReadback({ lease, outcome, readbackId, readbackReceiptSha256, consumerClass: "CLOSE" });
    if (lease.actuation === null && lease.actuationAuthorization !== null) lease.actuationAuthorization.state = "CANCELLED_KNOWN_NONCOMMIT";
    else if (lease.actuation !== null) {
      lease.actuation.status = "CLOSED";
      lease.actuationAuthorization.state = "CONSUMED_CLOSED";
    }
    lease.state = "RELEASED";
    lease.terminal = outcome;
    lease.readbackSha256 = readback.readbackSha256;
    lease.readbackReceiptSha256 = readback.readbackReceiptSha256;
    lease.closedAtUtc = nowIso(this.clock);
    for (const binding of lease.resources) this.resources.get(binding.resourceId).revision += 1;
    this._emit("CUSTODY_RELEASED", { leaseId, outcome, readbackId, readbackReceiptSha256, resources: lease.resources });
    const awakened = this._drainQueue();
    return { ...cloneJson(lease), awakened };
  }

  markUnknown(command) {
    assertExactKeys(command, ["leaseId", "rootId", "endpointId", "evidenceSha256", "reason"], "mark-unknown command");
    const { leaseId, rootId, endpointId, evidenceSha256, reason } = command;
    const lease = this._lease(leaseId);
    invariant(["ACTIVE", "DRAINING", "READING_BACK", "EXPIRED_PENDING_RECONCILIATION"].includes(lease.state), "LEASE_NOT_QUARANTINABLE", "Lease cannot enter unknown quarantine.");
    this._holder(lease, rootId, endpointId);
    invariant(isSha256(evidenceSha256), "EVIDENCE_DIGEST_INVALID", "Unknown outcome requires evidence digest.");
    boundedString(reason, "reason", /^[A-Z][A-Z0-9_]{2,95}$/u);
    lease.state = "UNKNOWN_QUARANTINED";
    lease.terminal = "UNKNOWN";
    lease.readbackSha256 = evidenceSha256;
    if (lease.actuation !== null) {
      lease.actuation.status = "UNKNOWN_QUARANTINED";
      lease.actuationAuthorization.state = "CONSUMED_UNKNOWN";
    }
    else if (lease.actuationAuthorization !== null) lease.actuationAuthorization.state = "CANCELLED_KNOWN_NONCOMMIT";
    for (const binding of lease.resources) this.resources.get(binding.resourceId).quarantine = { leaseId, reason, evidenceSha256 };
    this._emit("UNKNOWN_EFFECT_QUARANTINED", { leaseId, reason, evidenceSha256, resources: lease.resources.map(({ resourceId }) => resourceId) });
    return cloneJson(lease);
  }

  reconcile(command) {
    assertExactKeys(command, ["leaseId", "outcome", "readbackId", "readbackReceiptSha256", "recoveryIssuerSha256", "recoveryRootId", "recoveryEndpointId", "aenRecoveryBindingSha256"], "reconcile command");
    const { leaseId, outcome, readbackId, readbackReceiptSha256, recoveryIssuerSha256, recoveryRootId, recoveryEndpointId, aenRecoveryBindingSha256 } = command;
    const lease = this._lease(leaseId);
    invariant(["UNKNOWN_QUARANTINED", "EXPIRED_PENDING_RECONCILIATION", "RECOVERY_REQUIRED"].includes(lease.state), "RECONCILIATION_NOT_REQUIRED", "Lease is not in recovery.");
    invariant(["KNOWN_NONCOMMIT", "COMMITTED"].includes(outcome), "INVALID_RECONCILIATION_OUTCOME", "Recovery must establish known noncommit or committed.");
    invariant(isSha256(recoveryIssuerSha256) && isSha256(aenRecoveryBindingSha256), "RECONCILIATION_EVIDENCE_INVALID", "Recovery requires issuer and current AEN recovery-binding digests.");
    invariant(ROOT_IDS.includes(recoveryRootId) && this.config.roots.find(({ rootId }) => rootId === recoveryRootId)?.endpointId === recoveryEndpointId, "RECONCILIATION_ISSUER_INVALID", "Recovery issuer must be an exact configured root endpoint.");
    const readback = this._consumeReadback({ lease, outcome, readbackId, readbackReceiptSha256, consumerClass: "RECONCILE" });
    if (lease.actuation !== null) {
      // A reconciled unknown/partial actuation is intentionally distinct from
      // a normal close after every batch was posted.  Keeping the two terminal
      // states separate prevents a recovery receipt from being reinterpreted
      // on restart as proof that the complete action was posted.
      lease.actuation.status = "RECONCILED_CLOSED";
      lease.actuationAuthorization.state = "CONSUMED_CLOSED";
    }
    lease.state = "RELEASED";
    lease.terminal = outcome;
    lease.readbackSha256 = readback.readbackSha256;
    lease.readbackReceiptSha256 = readback.readbackReceiptSha256;
    lease.closedAtUtc = nowIso(this.clock);
    for (const binding of lease.resources) {
      const resource = this.resources.get(binding.resourceId);
      resource.quarantine = null;
      resource.revision += 1;
    }
    this._emit("CUSTODY_RECONCILED", { leaseId, outcome, readbackId, readbackReceiptSha256, recoveryIssuerSha256, recoveryRootId, recoveryEndpointId, aenRecoveryBindingSha256 });
    const awakened = this._drainQueue();
    return { ...cloneJson(lease), awakened };
  }

  expire() {
    const now = this.monotonicClock();
    const changed = [];
    for (const lease of this.leases.values()) {
      const deadlines = this.leaseMonotonicDeadlines.get(lease.leaseId);
      if (lease.state === "OFFERED" && (!deadlines || now > deadlines.acceptByMs)) {
        lease.state = "EXPIRED_SAFE";
        lease.terminal = "KNOWN_NONCOMMIT";
        changed.push(lease.leaseId);
        this._emit("UNACCEPTED_OFFER_EXPIRED", { leaseId: lease.leaseId });
      } else if (["ACTIVE", "DRAINING", "READING_BACK"].includes(lease.state) && (!deadlines || now > deadlines.renewDeadlineMs + this.config.policy.heartbeatGraceMs || now >= deadlines.hardDeadlineMs)) {
        lease.state = "EXPIRED_PENDING_RECONCILIATION";
        lease.terminal = "UNKNOWN";
        if (lease.actuation !== null) {
          lease.actuation.status = "UNKNOWN_QUARANTINED";
          lease.actuationAuthorization.state = "CONSUMED_UNKNOWN";
        }
        else if (lease.actuationAuthorization !== null) lease.actuationAuthorization.state = "CANCELLED_KNOWN_NONCOMMIT";
        for (const binding of lease.resources) this.resources.get(binding.resourceId).quarantine = { leaseId: lease.leaseId, reason: "LEASE_EXPIRED_EFFECT_UNKNOWN", evidenceSha256: null };
        changed.push(lease.leaseId);
        this._emit("LEASE_EXPIRED_PENDING_RECONCILIATION", { leaseId: lease.leaseId });
      }
    }
    for (const acceptance of this.handoffAcceptances.values()) {
      const deadline = this.handoffAcceptanceMonotonicDeadlines.get(acceptance.acceptanceId);
      if (acceptance.state === "PRECOMMITTED" && (deadline === undefined || now >= deadline)) {
        acceptance.state = "EXPIRED_SAFE";
        acceptance.terminal = "KNOWN_NONCOMMIT";
        changed.push(acceptance.acceptanceId);
        this._emit("HANDOFF_SUCCESSOR_PRECOMMIT_EXPIRED_KNOWN_NONCOMMIT", { acceptanceId: acceptance.acceptanceId, predecessorLeaseId: acceptance.predecessorLeaseId });
      }
    }
    for (const attestation of this.readbackAttestations.values()) {
      const deadline = this.readbackAttestationMonotonicDeadlines.get(attestation.readbackId);
      if (attestation.state === "PRECOMMITTED" && (deadline === undefined || now >= deadline)) {
        attestation.state = "EXPIRED_SAFE";
        attestation.terminal = "KNOWN_NONCOMMIT";
        changed.push(attestation.readbackId);
        this._emit("INDEPENDENT_READBACK_PRECOMMIT_EXPIRED_KNOWN_NONCOMMIT", { readbackId: attestation.readbackId, leaseId: attestation.leaseId });
      }
    }
    this._drainQueue();
    return changed;
  }

  atomicHandoff(command, { predecessorAuthorizationEnvelopeSha256 } = {}) {
    assertExactKeys(command, [
      "predecessorLeaseId", "successorAcceptanceId", "successorClaimSha256", "successorAuthorizationEnvelopeSha256",
      "predecessorCheckpointSha256", "predecessorReadbackId", "predecessorReadbackReceiptSha256"
    ], "atomic handoff");
    const {
      predecessorLeaseId, successorAcceptanceId, successorClaimSha256, successorAuthorizationEnvelopeSha256,
      predecessorCheckpointSha256, predecessorReadbackId, predecessorReadbackReceiptSha256
    } = command;
    invariant(isSha256(predecessorAuthorizationEnvelopeSha256), "HANDOFF_PREDECESSOR_AUTHORIZATION_INVALID", "Atomic handoff must bind its exact predecessor-signed broker envelope.");
    const predecessor = this._lease(predecessorLeaseId);
    invariant(predecessor.state === "DRAINING", "PREDECESSOR_NOT_DRAINING", "WRITE_FORWARD requires predecessor DRAINING state.");
    invariant(isSha256(predecessorCheckpointSha256) && predecessor.checkpointSha256 === predecessorCheckpointSha256, "HANDOFF_CHECKPOINT_MISMATCH", "Handoff checkpoint does not match predecessor.");
    const acceptance = this.handoffAcceptances.get(successorAcceptanceId);
    invariant(acceptance && acceptance.state === "PRECOMMITTED" && acceptance.bootId === this.bootId && acceptance.predecessorLeaseId === predecessorLeaseId, "HANDOFF_SUCCESSOR_PRECOMMIT_REQUIRED", "Atomic handoff requires an unconsumed successor-signed precommit for this predecessor.");
    invariant(acceptance.successorClaimSha256 === successorClaimSha256 && isSha256(successorClaimSha256), "HANDOFF_SUCCESSOR_CLAIM_MISMATCH", "Atomic handoff does not bind the exact successor-precommitted claim.");
    invariant(acceptance.successorAuthorizationEnvelopeSha256 === successorAuthorizationEnvelopeSha256 && isSha256(successorAuthorizationEnvelopeSha256), "HANDOFF_SUCCESSOR_AUTHORIZATION_MISMATCH", "Atomic handoff does not bind the exact successor-signed authorization envelope.");
    const deadline = this.handoffAcceptanceMonotonicDeadlines.get(successorAcceptanceId);
    invariant(deadline !== undefined && this.monotonicClock() < deadline, "HANDOFF_SUCCESSOR_PRECOMMIT_EXPIRED", "Successor precommit expired before atomic handoff.");
    const claim = acceptance.successorClaim;
    const otherBlockers = this._conflicts(claim, predecessorLeaseId);
    invariant(otherBlockers.length === 0, "HANDOFF_BLOCKED", "Another lease blocks the successor.", { blockers: otherBlockers });
    const prior = this.idempotency.get(claim.idempotencyKey);
    invariant(!prior, "HANDOFF_IDEMPOTENCY_ALREADY_USED", "Successor idempotency key was already consumed.");
    const readback = this._consumeReadback({ lease: predecessor, outcome: "LOCAL_POSTSTATE_ESTABLISHED", readbackId: predecessorReadbackId, readbackReceiptSha256: predecessorReadbackReceiptSha256, consumerClass: "ATOMIC_HANDOFF" });
    // WRITE_FORWARD establishes the predecessor's local poststate just as a
    // normal close does. Advance every held resource revision exactly once
    // before creating the successor offer so its snapshot cannot omit the
    // predecessor's established write.
    for (const resourceId of new Set(predecessor.resources.map(({ resourceId }) => resourceId))) {
      this.resources.get(resourceId).revision += 1;
    }
    predecessor.state = "RELEASED";
    predecessor.terminal = "LOCAL_POSTSTATE_ESTABLISHED";
    predecessor.readbackSha256 = readback.readbackSha256;
    predecessor.readbackReceiptSha256 = readback.readbackReceiptSha256;
    predecessor.closedAtUtc = nowIso(this.clock);
    const successor = this._createOffer(claim);
    const stored = this.leases.get(successor.leaseId);
    stored.state = "ACTIVE";
    stored.acceptedAtUtc = nowIso(this.clock);
    stored.predecessorReceiptSha256 = sha256Json({ predecessorLeaseId, predecessorCheckpointSha256, predecessorReadbackId, predecessorReadbackReceiptSha256, successorAcceptanceId, successorClaimSha256, successorAuthorizationEnvelopeSha256, predecessorAuthorizationEnvelopeSha256 });
    stored.handoffDualConsent = {
      successorAcceptanceId,
      successorClaimSha256,
      successorAuthorizationEnvelopeSha256,
      predecessorAuthorizationEnvelopeSha256
    };
    acceptance.state = "CONSUMED";
    acceptance.terminal = "HANDOFF_SUCCESSOR_INTENT_CONSUMED";
    acceptance.committedSuccessorLeaseId = stored.leaseId;
    acceptance.predecessorAuthorizationEnvelopeSha256 = predecessorAuthorizationEnvelopeSha256;
    this.idempotency.set(claim.idempotencyKey, { payloadSha256: claim.payloadSha256, leaseId: stored.leaseId });
    this._emit("WRITE_FORWARD_HANDOFF_COMMITTED", { predecessorLeaseId, successorLeaseId: stored.leaseId, predecessorReceiptSha256: stored.predecessorReceiptSha256, successorAcceptanceId, successorClaimSha256, successorAuthorizationEnvelopeSha256, predecessorAuthorizationEnvelopeSha256, resources: stored.resources });
    return { predecessor: cloneJson(predecessor), successor: cloneJson(stored) };
  }

  restart(newBootId = token("boot")) {
    invariant(newBootId !== this.bootId && SAFE_ID.test(newBootId), "BOOT_ID_INVALID", "Restart requires a fresh safe boot identifier.");
    const oldBootId = this.bootId;
    this.bootId = newBootId;
    const invalidated = [];
    const knownNoncommit = [];
    for (const lease of this.leases.values()) {
      if (lease.state === "OFFERED") {
        lease.state = "EXPIRED_SAFE";
        lease.terminal = "KNOWN_NONCOMMIT";
        knownNoncommit.push(lease.leaseId);
        this._emit("UNACCEPTED_OFFER_RESTART_KNOWN_NONCOMMIT", { leaseId: lease.leaseId });
      } else if (["ACTIVE", "DRAINING", "READING_BACK"].includes(lease.state)) {
        lease.state = "RECOVERY_REQUIRED";
        lease.terminal = "UNKNOWN";
        if (lease.actuation !== null) {
          lease.actuation.status = "UNKNOWN_QUARANTINED";
          lease.actuationAuthorization.state = "CONSUMED_UNKNOWN";
        }
        else if (lease.actuationAuthorization !== null) lease.actuationAuthorization.state = "CANCELLED_KNOWN_NONCOMMIT";
        for (const binding of lease.resources) {
          const resource = this.resources.get(binding.resourceId);
          resource.fence = nextFence(resource.fence);
          resource.quarantine = { leaseId: lease.leaseId, reason: "BROKER_RESTART", evidenceSha256: null };
        }
        invalidated.push(lease.leaseId);
      }
    }
    for (const queued of this.queue) {
      const result = { terminal: "CUSTODY_QUEUE_RESTARTED_KNOWN_NONCOMMIT", requestId: queued.claim.requestId, ticket: queued.ticket, resourcesAllocated: 0 };
      this.idempotency.set(queued.claim.idempotencyKey, { payloadSha256: queued.claim.payloadSha256, result });
      this._emit("CUSTODY_QUEUE_RESTARTED_KNOWN_NONCOMMIT", result);
    }
    const queuedKnownNoncommit = this.queue.map(({ claim }) => claim.requestId);
    const handoffKnownNoncommit = [];
    for (const acceptance of this.handoffAcceptances.values()) {
      if (acceptance.state !== "PRECOMMITTED") continue;
      acceptance.state = "EXPIRED_SAFE";
      acceptance.terminal = "KNOWN_NONCOMMIT";
      handoffKnownNoncommit.push(acceptance.acceptanceId);
      this._emit("HANDOFF_SUCCESSOR_PRECOMMIT_RESTART_KNOWN_NONCOMMIT", { acceptanceId: acceptance.acceptanceId, predecessorLeaseId: acceptance.predecessorLeaseId });
    }
    const readbackKnownNoncommit = [];
    for (const attestation of this.readbackAttestations.values()) {
      if (attestation.state !== "PRECOMMITTED") continue;
      attestation.state = "EXPIRED_SAFE";
      attestation.terminal = "KNOWN_NONCOMMIT";
      readbackKnownNoncommit.push(attestation.readbackId);
      this._emit("INDEPENDENT_READBACK_PRECOMMIT_RESTART_KNOWN_NONCOMMIT", { readbackId: attestation.readbackId, leaseId: attestation.leaseId });
    }
    this.queue = [];
    this.leaseMonotonicDeadlines.clear();
    this.handoffAcceptanceMonotonicDeadlines.clear();
    this.readbackAttestationMonotonicDeadlines.clear();
    this._emit("BROKER_BOOT_SUCCESSOR", { oldBootId, newBootId, invalidated, knownNoncommit, queuedKnownNoncommit, handoffKnownNoncommit, readbackKnownNoncommit });
    return invalidated;
  }

  _drainQueue() {
    const now = this.monotonicClock();
    const retained = [];
    for (const queued of this.queue) {
      if (now >= queued.queueDeadlineMonotonicMs) {
        const result = { terminal: "CUSTODY_QUEUE_EXPIRED_KNOWN_NONCOMMIT", requestId: queued.claim.requestId, ticket: queued.ticket, resourcesAllocated: 0 };
        this.idempotency.set(queued.claim.idempotencyKey, { payloadSha256: queued.claim.payloadSha256, result });
        this._emit("CUSTODY_QUEUE_EXPIRED", result);
      } else retained.push(queued);
    }
    this.queue = retained;
    this.queue.sort((a, b) => {
      const scoreA = this._effectiveQueueScore(a, now);
      const scoreB = this._effectiveQueueScore(b, now);
      return scoreB - scoreA || a.ticket - b.ticket;
    });
    const awakened = [];
    // An unresolved writer is a barrier for every later claim in the same
    // conflict domain. Without this, a writer blocked on one member of an
    // atomic multi-resource vector can be bypassed indefinitely by readers
    // of another member. Disjoint domains remain independently drainable.
    const unresolvedWriters = [];
    for (let index = 0; index < this.queue.length;) {
      const queued = this.queue[index];
      const writerBarrier = unresolvedWriters.some(({ claim }) => this._claimsShareConflictDomain(claim, queued.claim));
      if (!writerBarrier && this._conflicts(queued.claim).length === 0) {
        const offer = this._createOffer(queued.claim);
        this.idempotency.set(queued.claim.idempotencyKey, { payloadSha256: queued.claim.payloadSha256, leaseId: offer.leaseId });
        awakened.push(offer.leaseId);
        this.queue.splice(index, 1);
      } else {
        if (queued.claim.resources.some(({ mode }) => MUTATING_MODES.has(mode))) unresolvedWriters.push(queued);
        index += 1;
      }
    }
    return awakened;
  }

  _lease(leaseId) {
    boundedString(leaseId, "leaseId");
    const lease = this.leases.get(leaseId);
    invariant(lease, "LEASE_NOT_FOUND", "Unknown custody lease.", { leaseId });
    return lease;
  }

  _holder(lease, rootId, endpointId) {
    invariant(lease.rootId === rootId && lease.endpointId === endpointId, "LEASE_HOLDER_MISMATCH", "Lease holder identity does not match.");
  }

  status() {
    return cloneJson({
      protocol: this.config.protocol,
      bootId: this.bootId,
      epochId: this.config.epochId,
      enforcementByResource: this.config.runtimeMode === "ACTIVE" ? this.config.activation.enforcementByResource : [],
      weakestEnforcementLevel: this.config.runtimeMode === "ACTIVE" ? this.config.activation.weakestEnforcementLevel : "OBSERVED_ONLY",
      sequence: this.sequence,
      resources: [...this.resources.values()],
      leases: [...this.leases.values()],
      handoffAcceptances: [...this.handoffAcceptances.values()],
      readbackAttestations: [...this.readbackAttestations.values()],
      queue: this.queue.map(({ claim, queuedAtMs, queueDeadlineUtc, ticket, blockers }) => ({ requestId: claim.requestId, rootId: claim.rootId, resources: claim.resources, priorityClass: claim.priorityClass, queuedAtUtc: new Date(queuedAtMs).toISOString(), queueDeadlineUtc, ticket, blockers }))
    });
  }

  transactionSnapshot() {
    return cloneJson({
      engineState: this.exportState(),
      events: this.events,
      leaseMonotonicDeadlines: [...this.leaseMonotonicDeadlines.entries()],
      handoffAcceptanceMonotonicDeadlines: [...this.handoffAcceptanceMonotonicDeadlines.entries()],
      readbackAttestationMonotonicDeadlines: [...this.readbackAttestationMonotonicDeadlines.entries()]
    });
  }

  restoreTransactionSnapshot(snapshot) {
    invariant(snapshot && typeof snapshot === "object", "ENGINE_TRANSACTION_SNAPSHOT_INVALID", "Engine transaction snapshot is invalid.");
    this.restoreState(snapshot.engineState);
    this.events = cloneJson(snapshot.events);
    this.leaseMonotonicDeadlines = new Map(cloneJson(snapshot.leaseMonotonicDeadlines));
    this.handoffAcceptanceMonotonicDeadlines = new Map(cloneJson(snapshot.handoffAcceptanceMonotonicDeadlines));
    this.readbackAttestationMonotonicDeadlines = new Map(cloneJson(snapshot.readbackAttestationMonotonicDeadlines));
    return this.status();
  }

  exportState() {
    return cloneJson({
      schemaVersion: "1.0",
      documentClass: "SECTOR10_ENGINE_STATE",
      configCanonicalSha256: sha256Json(this.config),
      bootId: this.bootId,
      sequence: this.sequence,
      resources: [...this.resources.entries()],
      leases: [...this.leases.entries()],
      handoffAcceptances: [...this.handoffAcceptances.entries()],
      readbackAttestations: [...this.readbackAttestations.entries()],
      queue: this.queue,
      idempotency: [...this.idempotency.entries()]
    });
  }

  restoreState(state) {
    assertExactKeys(state, ["schemaVersion", "documentClass", "configCanonicalSha256", "bootId", "sequence", "resources", "leases", "handoffAcceptances", "readbackAttestations", "queue", "idempotency"], "durable engine state");
    invariant(Object.keys(state).length === 11, "ENGINE_STATE_INVALID", "Durable engine state is missing closed fields.");
    invariant(state?.schemaVersion === "1.0" && state?.documentClass === "SECTOR10_ENGINE_STATE", "ENGINE_STATE_INVALID", "Engine state identity is invalid.");
    invariant(state.configCanonicalSha256 === sha256Json(this.config), "ENGINE_STATE_CONFIG_MISMATCH", "Journaled engine state belongs to a different exact configuration and cannot be restored or reinterpreted under this runtime.", { expectedConfigCanonicalSha256: sha256Json(this.config), actualConfigCanonicalSha256: state.configCanonicalSha256 ?? null });
    invariant(typeof state.bootId === "string" && SAFE_ID.test(state.bootId), "ENGINE_STATE_INVALID", "Engine state boot ID is invalid.");
    invariant(Number.isSafeInteger(state.sequence) && state.sequence >= 0, "ENGINE_STATE_INVALID", "Engine state sequence is invalid.");
    for (const key of ["resources", "leases", "handoffAcceptances", "readbackAttestations", "queue", "idempotency"]) invariant(Array.isArray(state[key]), "ENGINE_STATE_INVALID", `Engine state ${key} must be an array.`);
    const validatePairs = (entries, context) => {
      const keys = new Set();
      for (const entry of entries) {
        invariant(Array.isArray(entry) && entry.length === 2 && typeof entry[0] === "string" && !keys.has(entry[0]) && entry[1] && typeof entry[1] === "object" && !Array.isArray(entry[1]), "ENGINE_STATE_INVALID", `${context} must contain unique [string, object] pairs.`);
        keys.add(entry[0]);
      }
      return new Map(cloneJson(entries));
    };
    const resources = validatePairs(state.resources, "Engine resources");
    const configuredResources = new Map(this.resources);
    invariant([...configuredResources.keys()].every((resourceId) => resources.has(resourceId)), "ENGINE_STATE_RESOURCE_SET_MISMATCH", "Restored resources must contain every exact concrete resource authorized by the current configuration.");
    for (const [resourceId, resource] of resources) {
      let configured = configuredResources.get(resourceId);
      if (!configured) {
        invariant(this.config.runtimeMode === "CANDIDATE", "ENGINE_STATE_RESOURCE_UNAUTHORIZED", "ACTIVE restore cannot acquire a resource absent from its exact Owner-authorized concrete catalog.", { resourceId });
        const template = this._templateFor(resourceId);
        invariant(template, "ENGINE_STATE_RESOURCE_UNAUTHORIZED", "Candidate restore contains a dynamic resource outside a built-in template family.", { resourceId });
        assertExactKeys(resource, ["resourceId", "kind", "capacity", "allowedModes", "fence", "revision", "quarantine", "registrationDigest", "metadata"], `restored dynamic resource ${resourceId}`);
        const verifier = new CustodyEngine(this.config, { clock: this.clock, monotonicClock: this.monotonicClock, bootId: `${this.bootId}_dynamic_verify` });
        verifier.registerResourceInstance({ resourceId, templateId: template.resourceId, capacity: resource.capacity, allowedModes: resource.allowedModes, metadata: cloneJson(resource.metadata), registrationEvidenceSha256: resource.registrationDigest });
        configured = verifier.resources.get(resourceId);
      } else assertExactKeys(resource, [...new Set([...Object.keys(configured), "fence", "revision", "quarantine"])], `restored resource ${resourceId}`);
      invariant(resource.resourceId === resourceId && Number.isSafeInteger(resource.fence) && resource.fence >= 0 && Number.isSafeInteger(resource.revision) && resource.revision >= 0 && Number.isSafeInteger(resource.capacity) && resource.capacity > 0 && Array.isArray(resource.allowedModes) && resource.allowedModes.length > 0 && resource.allowedModes.every((mode) => MODES.includes(mode)) && (resource.quarantine === null || (resource.quarantine && typeof resource.quarantine === "object" && !Array.isArray(resource.quarantine))), "ENGINE_STATE_RESOURCE_INVALID", "Restored resource identity, fence, revision, capacity, mode set, or quarantine is invalid.", { resourceId });
      const restoredAuthority = Object.fromEntries(Object.keys(configured).filter((key) => !["fence", "revision", "quarantine"].includes(key)).map((key) => [key, resource[key]]));
      const configuredAuthority = Object.fromEntries(Object.keys(configured).filter((key) => !["fence", "revision", "quarantine"].includes(key)).map((key) => [key, configured[key]]));
      invariant(configured && canonicalize(restoredAuthority) === canonicalize(configuredAuthority), "ENGINE_STATE_RESOURCE_AUTHORITY_MISMATCH", "Restored resource authority fields do not match the exact configured concrete resource definition.", { resourceId });
      if (resource.quarantine !== null) {
        assertExactKeys(resource.quarantine, ["leaseId", "reason", "evidenceSha256"], `restored resource ${resourceId} quarantine`);
        invariant(typeof resource.quarantine.leaseId === "string" && /^lease_[0-9a-f]{32}$/u.test(resource.quarantine.leaseId) && typeof resource.quarantine.reason === "string" && /^[A-Z][A-Z0-9_]{1,127}$/u.test(resource.quarantine.reason) && (resource.quarantine.evidenceSha256 === null || isSha256(resource.quarantine.evidenceSha256)), "ENGINE_STATE_RESOURCE_QUARANTINE_INVALID", "Restored resource quarantine is not one closed typed reservation.", { resourceId });
      }
    }
    const leases = validatePairs(state.leases, "Engine leases");
    const allLeaseStates = new Set([...ACTIVE_STATES, "RELEASED", "EXPIRED_SAFE"]);
    const leaseBaseKeys = [
      "leaseId", "requestId", "idempotencyKey", "payloadSha256", "rootId", "endpointId", "workOrderId", "taskId", "protocolEpoch", "aenBindingSha256",
      "operationClass", "operationIntentSha256", "expectedPoststateSha256", "readbackClass", "priorityClass", "resources", "scopeDigestSha256", "state", "bootId",
      "issuedSequence", "offeredAtUtc", "acceptByUtc", "renewDeadlineUtc", "hardDeadlineUtc", "leaseTtlMs", "heartbeatSequence", "checkpointSha256", "readbackSha256",
      "actuationAuthorization", "actuation", "terminal"
    ];
    const leaseOptionalKeys = ["acceptedAtUtc", "readbackReceiptSha256", "closedAtUtc", "predecessorReceiptSha256", "handoffDualConsent"];
    for (const [leaseId, lease] of leases) {
      assertExactKeys(lease, [...leaseBaseKeys, ...leaseOptionalKeys], `restored lease ${leaseId}`);
      invariant(leaseBaseKeys.every((key) => Object.hasOwn(lease, key)), "ENGINE_STATE_LEASE_INVALID", "Restored lease is missing a closed base field.", { leaseId });
      invariant(lease.leaseId === leaseId && /^lease_[0-9a-f]{32}$/u.test(leaseId) && allLeaseStates.has(lease.state) && lease.protocolEpoch === this.config.epochId && this.config.roots.some(({ rootId, endpointId }) => rootId === lease.rootId && endpointId === lease.endpointId) && Array.isArray(lease.resources) && lease.resources.length > 0, "ENGINE_STATE_LEASE_INVALID", "Restored lease identity, holder, epoch, state, or resource vector is invalid.", { leaseId });
      invariant(["requestId", "idempotencyKey", "workOrderId", "taskId", "operationClass", "readbackClass"].every((key) => typeof lease[key] === "string" && SAFE_ID.test(lease[key])) && ["payloadSha256", "aenBindingSha256", "operationIntentSha256", "expectedPoststateSha256", "scopeDigestSha256"].every((key) => isSha256(lease[key])) && PRIORITIES.includes(lease.priorityClass), "ENGINE_STATE_LEASE_INVALID", "Restored lease claim bindings are invalid.", { leaseId });
      invariant(Number.isSafeInteger(lease.issuedSequence) && lease.issuedSequence > 0 && Number.isSafeInteger(lease.leaseTtlMs) && lease.leaseTtlMs > 0 && lease.leaseTtlMs <= this.config.policy.maxLeaseTtlMs && Number.isSafeInteger(lease.heartbeatSequence) && lease.heartbeatSequence >= 0 && ["offeredAtUtc", "acceptByUtc", "renewDeadlineUtc", "hardDeadlineUtc"].every((key) => Number.isFinite(Date.parse(lease[key]))) && (lease.checkpointSha256 === null || isSha256(lease.checkpointSha256)) && (lease.readbackSha256 === null || isSha256(lease.readbackSha256)), "ENGINE_STATE_LEASE_INVALID", "Restored lease time, counter, or digest fields are invalid.", { leaseId });
      const hasAcceptedAt = Object.hasOwn(lease, "acceptedAtUtc");
      const hasReadbackReceipt = Object.hasOwn(lease, "readbackReceiptSha256");
      const hasClosedAt = Object.hasOwn(lease, "closedAtUtc");
      const hasPredecessorReceipt = Object.hasOwn(lease, "predecessorReceiptSha256");
      const hasHandoffConsent = Object.hasOwn(lease, "handoffDualConsent");
      invariant(!hasAcceptedAt || Number.isFinite(Date.parse(lease.acceptedAtUtc)), "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH", "Restored lease acceptedAtUtc is invalid.", { leaseId });
      invariant(!hasReadbackReceipt || isSha256(lease.readbackReceiptSha256), "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH", "Restored lease readback receipt is invalid.", { leaseId });
      invariant(!hasClosedAt || Number.isFinite(Date.parse(lease.closedAtUtc)), "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH", "Restored lease closedAtUtc is invalid.", { leaseId });
      invariant(!hasPredecessorReceipt || isSha256(lease.predecessorReceiptSha256), "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH", "Restored predecessor receipt is invalid.", { leaseId });
      invariant(hasPredecessorReceipt === hasHandoffConsent, "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH", "Restored successor handoff receipt and dual-consent record must appear together.", { leaseId });
      if (lease.state === "OFFERED") invariant(lease.terminal === null && !hasAcceptedAt && !hasReadbackReceipt && !hasClosedAt, "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH", "Restored offered lease has impossible acceptance, close, readback, or terminal evidence.", { leaseId });
      if (lease.state === "EXPIRED_SAFE") invariant(lease.terminal === "KNOWN_NONCOMMIT" && !hasAcceptedAt && !hasReadbackReceipt && !hasClosedAt && lease.readbackSha256 === null, "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH", "Restored unaccepted expired lease must remain known noncommit without effect evidence.", { leaseId });
      if (["ACTIVE", "DRAINING", "READING_BACK"].includes(lease.state)) invariant(lease.terminal === null && hasAcceptedAt && !hasReadbackReceipt && !hasClosedAt, "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH", "Restored current lease has impossible terminal or close evidence.", { leaseId });
      if (["UNKNOWN_QUARANTINED", "EXPIRED_PENDING_RECONCILIATION", "RECOVERY_REQUIRED"].includes(lease.state)) invariant(lease.terminal === "UNKNOWN" && hasAcceptedAt && !hasReadbackReceipt && !hasClosedAt, "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH", "Restored unresolved lease must remain accepted, unknown, and unclosed.", { leaseId });
      if (lease.state === "RELEASED") invariant(["KNOWN_NONCOMMIT", "COMMITTED", "LOCAL_POSTSTATE_ESTABLISHED"].includes(lease.terminal) && hasAcceptedAt && hasReadbackReceipt && hasClosedAt && isSha256(lease.readbackSha256), "ENGINE_STATE_LEASE_LIFECYCLE_MISMATCH", "Restored released lease requires exact accepted, independently read back, and closed evidence.", { leaseId });
      const heldIds = new Set();
      for (const held of lease.resources) {
        invariant(held && typeof held === "object" && !Array.isArray(held), "ENGINE_STATE_LEASE_RESOURCE_INVALID", "Restored lease resource binding must be an object.", { leaseId });
        assertExactKeys(held, ["resourceId", "mode", "units", "fence", "snapshotRevision"], `restored lease ${leaseId} resource`);
        invariant(resources.has(held.resourceId) && !heldIds.has(held.resourceId) && MODES.includes(held.mode) && resources.get(held.resourceId).allowedModes.includes(held.mode) && Number.isSafeInteger(held.units) && held.units > 0 && held.units <= resources.get(held.resourceId).capacity && Number.isSafeInteger(held.fence) && held.fence >= 0 && held.fence <= resources.get(held.resourceId).fence && Number.isSafeInteger(held.snapshotRevision) && held.snapshotRevision >= 0 && held.snapshotRevision <= resources.get(held.resourceId).revision, "ENGINE_STATE_LEASE_RESOURCE_INVALID", "Restored lease resource binding is invalid.", { leaseId, resourceId: held?.resourceId });
        heldIds.add(held.resourceId);
      }
      invariant(lease.scopeDigestSha256 === sha256Json(lease.resources), "ENGINE_STATE_LEASE_SCOPE_INVALID", "Restored lease scope digest does not bind its exact resource vector.", { leaseId });
      if (lease.handoffDualConsent !== undefined) {
        assertExactKeys(lease.handoffDualConsent, ["successorAcceptanceId", "successorClaimSha256", "successorAuthorizationEnvelopeSha256", "predecessorAuthorizationEnvelopeSha256"], `restored lease ${leaseId} handoff consent`);
        invariant(/^handoff_[0-9a-f]{32}$/u.test(lease.handoffDualConsent.successorAcceptanceId) && ["successorClaimSha256", "successorAuthorizationEnvelopeSha256", "predecessorAuthorizationEnvelopeSha256"].every((key) => isSha256(lease.handoffDualConsent[key])), "ENGINE_STATE_HANDOFF_INVALID", "Restored lease handoff consent is invalid.", { leaseId });
      }
      if (lease.actuationAuthorization !== null) {
        const authorizationKeys = ["authorizationId", "state", "authorizationEnvelopeSha256", "resourceId", "fence", "actionId", "scopeDigestSha256", "operationIntentSha256", "actionEnvelopeSha256", "actionPayloadDigestSha256", "expectedFocusDigestSha256", "actionType", "requestedMode", "batchCount", "authorizedAtUtc"];
        assertExactKeys(lease.actuationAuthorization, authorizationKeys, `restored lease ${leaseId} actuation authorization`);
        invariant(Object.keys(lease.actuationAuthorization).length === authorizationKeys.length && /^actauth_[0-9a-f]{32}$/u.test(lease.actuationAuthorization.authorizationId) && ["AUTHORIZED_NOT_STARTED", "IN_PROGRESS", "CONSUMED_AWAITING_READBACK", "CONSUMED_UNKNOWN", "CONSUMED_CLOSED", "CANCELLED_KNOWN_NONCOMMIT"].includes(lease.actuationAuthorization.state) && lease.actuationAuthorization.scopeDigestSha256 === lease.scopeDigestSha256 && lease.actuationAuthorization.operationIntentSha256 === lease.operationIntentSha256 && lease.resources.some(({ resourceId, fence }) => resourceId === lease.actuationAuthorization.resourceId && fence === lease.actuationAuthorization.fence) && ["authorizationEnvelopeSha256", "actionEnvelopeSha256", "actionPayloadDigestSha256", "expectedFocusDigestSha256"].every((key) => isSha256(lease.actuationAuthorization[key])) && /^act_[0-9a-f]{32}$/u.test(lease.actuationAuthorization.actionId) && ["KEY_CHORD", "TEXT_ENTRY_WITHOUT_CLIPBOARD", "POINTER_CLICK"].includes(lease.actuationAuthorization.actionType) && lease.actuationAuthorization.requestedMode === "LIVE" && Number.isSafeInteger(lease.actuationAuthorization.batchCount) && lease.actuationAuthorization.batchCount > 0 && lease.actuationAuthorization.batchCount <= 64 && Number.isFinite(Date.parse(lease.actuationAuthorization.authorizedAtUtc)), "ENGINE_STATE_ACTUATION_AUTHORIZATION_INVALID", "Restored actuation authorization is invalid.", { leaseId });
      }
      if (lease.actuation !== null) {
        const actuationKeys = ["actionAuthorizationId", "authorizationEnvelopeSha256", "actionId", "operationIntentSha256", "actionEnvelopeSha256", "actionPayloadDigestSha256", "expectedFocusDigestSha256", "actionType", "batchCount", "status", "nextBatchIndex", "batches"];
        assertExactKeys(lease.actuation, actuationKeys, `restored lease ${leaseId} actuation`);
        invariant(Object.keys(lease.actuation).length === actuationKeys.length && lease.actuationAuthorization !== null && lease.actuation.actionAuthorizationId === lease.actuationAuthorization.authorizationId && ["IN_PROGRESS", "READING_BACK", "UNKNOWN_QUARANTINED", "CLOSED", "RECONCILED_CLOSED"].includes(lease.actuation.status) && Number.isSafeInteger(lease.actuation.nextBatchIndex) && lease.actuation.nextBatchIndex >= 0 && lease.actuation.nextBatchIndex <= lease.actuation.batchCount && Number.isSafeInteger(lease.actuation.batchCount) && lease.actuation.batchCount === lease.actuationAuthorization.batchCount && Array.isArray(lease.actuation.batches) && lease.actuation.batches.length <= lease.actuation.batchCount, "ENGINE_STATE_ACTUATION_INVALID", "Restored actuation is invalid.", { leaseId });
        const authorizationBindings = {
          actionAuthorizationId: lease.actuationAuthorization.authorizationId,
          authorizationEnvelopeSha256: lease.actuationAuthorization.authorizationEnvelopeSha256,
          actionId: lease.actuationAuthorization.actionId,
          operationIntentSha256: lease.actuationAuthorization.operationIntentSha256,
          actionEnvelopeSha256: lease.actuationAuthorization.actionEnvelopeSha256,
          actionPayloadDigestSha256: lease.actuationAuthorization.actionPayloadDigestSha256,
          expectedFocusDigestSha256: lease.actuationAuthorization.expectedFocusDigestSha256,
          actionType: lease.actuationAuthorization.actionType,
          batchCount: lease.actuationAuthorization.batchCount
        };
        for (const [field, expected] of Object.entries(authorizationBindings)) invariant(lease.actuation[field] === expected, "ENGINE_STATE_ACTUATION_BINDING_MISMATCH", "Restored actuation identity contradicts its durable holder authorization.", { leaseId, field });
        if (lease.actuation.status === "IN_PROGRESS") invariant(lease.actuationAuthorization.state === "IN_PROGRESS" && lease.state === "ACTIVE" && lease.actuation.nextBatchIndex < lease.actuation.batchCount, "ENGINE_STATE_ACTUATION_STATE_MISMATCH", "In-progress actuation, authorization, and lease states are inconsistent.", { leaseId });
        if (lease.actuation.status === "READING_BACK") invariant(lease.actuationAuthorization.state === "CONSUMED_AWAITING_READBACK" && lease.state === "READING_BACK" && lease.actuation.nextBatchIndex === lease.actuation.batchCount, "ENGINE_STATE_ACTUATION_STATE_MISMATCH", "Readback actuation, authorization, and lease states are inconsistent.", { leaseId });
        if (lease.actuation.status === "UNKNOWN_QUARANTINED") invariant(lease.actuationAuthorization.state === "CONSUMED_UNKNOWN" && ["UNKNOWN_QUARANTINED", "EXPIRED_PENDING_RECONCILIATION", "RECOVERY_REQUIRED"].includes(lease.state), "ENGINE_STATE_ACTUATION_STATE_MISMATCH", "Unknown actuation, authorization, and lease states are inconsistent.", { leaseId });
        if (lease.actuation.status === "CLOSED") invariant(lease.actuationAuthorization.state === "CONSUMED_CLOSED" && lease.state === "RELEASED" && ["KNOWN_NONCOMMIT", "COMMITTED", "LOCAL_POSTSTATE_ESTABLISHED"].includes(lease.terminal), "ENGINE_STATE_ACTUATION_STATE_MISMATCH", "Closed actuation, authorization, lease, and terminal states are inconsistent.", { leaseId });
        if (lease.actuation.status === "RECONCILED_CLOSED") invariant(lease.actuationAuthorization.state === "CONSUMED_CLOSED" && lease.state === "RELEASED" && ["KNOWN_NONCOMMIT", "COMMITTED"].includes(lease.terminal), "ENGINE_STATE_ACTUATION_STATE_MISMATCH", "Reconciled actuation, authorization, lease, and terminal states are inconsistent.", { leaseId });
        const batchIndexes = new Set();
        for (const [position, batch] of lease.actuation.batches.entries()) {
          const batchKeys = ["reservationId", "batchIndex", "eventCount", "challengeNonce", "state", "reservedAtUtc", "validUntilUtc", "validationReceiptSha256", "reportRequestSha256", "reportResponse", "reportResponseSha256", "eventsPosted", "failureCode", "conflictingReportRequestSha256"];
          assertExactKeys(batch, batchKeys, `restored lease ${leaseId} actuation batch`);
          const reservedAt = Date.parse(batch.reservedAtUtc);
          const validUntil = Date.parse(batch.validUntilUtc);
          invariant(/^actres_[0-9a-f]{32}$/u.test(batch.reservationId) && Number.isSafeInteger(batch.batchIndex) && batch.batchIndex === position && batch.batchIndex < lease.actuation.batchCount && !batchIndexes.has(batch.batchIndex) && Number.isSafeInteger(batch.eventCount) && batch.eventCount > 0 && batch.eventCount <= 1024 && /^[0-9a-f]{32}$/u.test(batch.challengeNonce) && ["RESERVED_UNKNOWN_UNTIL_REPORT", "POSTED_AWAITING_READBACK", "PARTIAL_OR_UNKNOWN"].includes(batch.state) && Number.isFinite(reservedAt) && Number.isFinite(validUntil) && validUntil > reservedAt && isSha256(batch.validationReceiptSha256) && (batch.reportRequestSha256 === null || isSha256(batch.reportRequestSha256)) && (batch.reportResponseSha256 === null || isSha256(batch.reportResponseSha256)) && (batch.conflictingReportRequestSha256 === undefined || isSha256(batch.conflictingReportRequestSha256)), "ENGINE_STATE_ACTUATION_BATCH_INVALID", "Restored actuation batch is invalid.", { leaseId });
          if (batch.state === "RESERVED_UNKNOWN_UNTIL_REPORT") invariant(batch.batchIndex === lease.actuation.nextBatchIndex && batch.reportRequestSha256 === null && batch.reportResponse === null && batch.reportResponseSha256 === null && batch.eventsPosted === undefined && batch.failureCode === undefined && batch.conflictingReportRequestSha256 === undefined, "ENGINE_STATE_ACTUATION_BATCH_INVALID", "Unreported actuation reservation has contradictory report state.", { leaseId });
          else {
            invariant(isSha256(batch.reportRequestSha256) && batch.reportResponse && typeof batch.reportResponse === "object" && !Array.isArray(batch.reportResponse) && batch.reportResponseSha256 === sha256Json(batch.reportResponse) && Number.isSafeInteger(batch.eventsPosted) && batch.eventsPosted >= 0 && batch.eventsPosted <= batch.eventCount, "ENGINE_STATE_ACTUATION_BATCH_INVALID", "Restored actuation report response or event count is invalid.", { leaseId });
            if (batch.state === "POSTED_AWAITING_READBACK") invariant(batch.eventsPosted === batch.eventCount && batch.failureCode === undefined && batch.batchIndex < lease.actuation.nextBatchIndex, "ENGINE_STATE_ACTUATION_BATCH_INVALID", "Posted actuation batch contradicts monotonic progress.", { leaseId });
            else invariant(typeof batch.failureCode === "string" && /^[A-Z][A-Z0-9_]{1,127}$/u.test(batch.failureCode) && batch.failureCode !== "NONE" && batch.batchIndex === lease.actuation.nextBatchIndex, "ENGINE_STATE_ACTUATION_BATCH_INVALID", "Partial/unknown actuation batch contradicts failure or monotonic progress.", { leaseId });
            const reportResponseKeys = ["protocolVersion", "operation", "decision", "actionAuthorizationId", "actionId", "leaseId", "reservationId", "operationIntentSha256", "actionEnvelopeSha256", "expectedFocusDigestSha256", "fence", "batchIndex", "batchCount", "eventCount", "eventsPosted", "challengeNonce", "terminal", "leaseState", "nextBatchIndex", "reportReceiptSha256"];
            assertExactKeys(batch.reportResponse, reportResponseKeys, `restored lease ${leaseId} actuation report response`);
            const posted = batch.state === "POSTED_AWAITING_READBACK";
            const responseCore = {
              protocolVersion: ACTUATION_BROKER_PROTOCOL,
              operation: "REPORT_ACTUATION_RESULT",
              decision: "RECORDED",
              actionAuthorizationId: lease.actuation.actionAuthorizationId,
              actionId: lease.actuation.actionId,
              leaseId,
              reservationId: batch.reservationId,
              operationIntentSha256: lease.actuation.operationIntentSha256,
              actionEnvelopeSha256: lease.actuation.actionEnvelopeSha256,
              expectedFocusDigestSha256: lease.actuation.expectedFocusDigestSha256,
              fence: lease.actuationAuthorization.fence,
              batchIndex: batch.batchIndex,
              batchCount: lease.actuation.batchCount,
              eventCount: batch.eventCount,
              eventsPosted: batch.eventsPosted,
              challengeNonce: batch.challengeNonce,
              terminal: posted ? "ACTUATION_BATCH_POSTED_AWAITING_READBACK" : "ACTUATION_PARTIAL_OR_UNKNOWN_QUARANTINED",
              leaseState: posted ? (batch.batchIndex + 1 === lease.actuation.batchCount ? "READING_BACK" : "ACTIVE") : "UNKNOWN_QUARANTINED",
              nextBatchIndex: posted ? batch.batchIndex + 1 : batch.batchIndex
            };
            const expectedReportResponse = { ...responseCore, reportReceiptSha256: sha256Json(responseCore) };
            invariant(canonicalize(batch.reportResponse) === canonicalize(expectedReportResponse), "ENGINE_STATE_ACTUATION_REPORT_RESPONSE_MISMATCH", "Restored actuation report response does not bind the exact durable batch result and cannot be replayed.", { leaseId, reservationId: batch.reservationId });
          }
          batchIndexes.add(batch.batchIndex);
        }
        invariant(lease.actuation.batches.length === lease.actuation.nextBatchIndex || lease.actuation.batches.length === lease.actuation.nextBatchIndex + 1, "ENGINE_STATE_ACTUATION_BATCH_SEQUENCE_INVALID", "Restored actuation batches are not one monotonic completed prefix plus at most one current reservation.", { leaseId });
        if (lease.actuation.status === "READING_BACK") invariant(lease.actuation.batches.length === lease.actuation.batchCount && lease.actuation.batches.every(({ state }) => state === "POSTED_AWAITING_READBACK"), "ENGINE_STATE_ACTUATION_STATE_MISMATCH", "Readback actuation must have a complete posted batch prefix.", { leaseId });
        if (lease.actuation.status === "CLOSED") invariant(lease.actuation.nextBatchIndex === lease.actuation.batchCount && lease.actuation.batches.length === lease.actuation.batchCount && lease.actuation.batches.every(({ state }) => state === "POSTED_AWAITING_READBACK"), "ENGINE_STATE_ACTUATION_STATE_MISMATCH", "Normally closed actuation must preserve the complete posted batch vector that entered independent readback.", { leaseId });
        if (lease.actuation.status === "UNKNOWN_QUARANTINED") invariant(lease.actuation.batches.some(({ state, conflictingReportRequestSha256 }) => state === "PARTIAL_OR_UNKNOWN" || isSha256(conflictingReportRequestSha256)) || isSha256(lease.readbackSha256) || ["EXPIRED_PENDING_RECONCILIATION", "RECOVERY_REQUIRED"].includes(lease.state), "ENGINE_STATE_ACTUATION_STATE_MISMATCH", "Unknown actuation must bind a partial/conflicting report, explicit evidence, expiration, or restart recovery state.", { leaseId });
      }
      else invariant(lease.actuationAuthorization === null || (lease.actuationAuthorization.state === "AUTHORIZED_NOT_STARTED" && lease.state === "ACTIVE") || (lease.actuationAuthorization.state === "CANCELLED_KNOWN_NONCOMMIT" && lease.state !== "ACTIVE"), "ENGINE_STATE_ACTUATION_STATE_MISMATCH", "An actuation authorization without an action must be unused on one active lease or durably cancelled before custody leaves ACTIVE.", { leaseId });
    }
    for (const [resourceId, resource] of resources) if (resource.quarantine !== null) {
      const quarantinedLease = leases.get(resource.quarantine.leaseId);
      invariant(quarantinedLease && quarantinedLease.resources.some((binding) => binding.resourceId === resourceId) && ["UNKNOWN_QUARANTINED", "EXPIRED_PENDING_RECONCILIATION", "RECOVERY_REQUIRED"].includes(quarantinedLease.state) && quarantinedLease.terminal === "UNKNOWN", "ENGINE_STATE_RESOURCE_QUARANTINE_INVALID", "Restored quarantine must reference the exact held resource of one unresolved lease.", { resourceId, leaseId: resource.quarantine.leaseId });
    }
    for (const [leaseId, lease] of leases) if (["UNKNOWN_QUARANTINED", "EXPIRED_PENDING_RECONCILIATION", "RECOVERY_REQUIRED"].includes(lease.state)) {
      for (const { resourceId } of lease.resources) invariant(resources.get(resourceId).quarantine !== null, "ENGINE_STATE_RESOURCE_QUARANTINE_INVALID", "Every resource held by an unresolved lease must remain globally quarantined until independent reconciliation.", { leaseId, resourceId });
    }
    const handoffAcceptances = validatePairs(state.handoffAcceptances, "Engine handoff acceptances");
    for (const [acceptanceId, acceptance] of handoffAcceptances) {
      const acceptanceKeys = ["acceptanceId", "state", "terminal", "bootId", "predecessorLeaseId", "successorRootId", "successorEndpointId", "successorClaim", "successorClaimSha256", "successorAuthorizationEnvelopeSha256", "precommittedAtUtc", "expiresAtUtc", "committedSuccessorLeaseId", "predecessorAuthorizationEnvelopeSha256"];
      assertExactKeys(acceptance, acceptanceKeys, `restored handoff acceptance ${acceptanceId}`);
      invariant(Object.keys(acceptance).length === acceptanceKeys.length && acceptance.acceptanceId === acceptanceId && /^handoff_[0-9a-f]{32}$/u.test(acceptanceId) && ["PRECOMMITTED", "CONSUMED", "EXPIRED_SAFE"].includes(acceptance.state) && leases.has(acceptance.predecessorLeaseId) && this.config.roots.some(({ rootId, endpointId }) => rootId === acceptance.successorRootId && endpointId === acceptance.successorEndpointId) && isSha256(acceptance.successorClaimSha256) && acceptance.successorClaimSha256 === sha256Json(acceptance.successorClaim) && isSha256(acceptance.successorAuthorizationEnvelopeSha256) && Number.isFinite(Date.parse(acceptance.precommittedAtUtc)) && Number.isFinite(Date.parse(acceptance.expiresAtUtc)) && (acceptance.committedSuccessorLeaseId === null || leases.has(acceptance.committedSuccessorLeaseId)) && (acceptance.predecessorAuthorizationEnvelopeSha256 === null || isSha256(acceptance.predecessorAuthorizationEnvelopeSha256)), "ENGINE_STATE_HANDOFF_INVALID", "Restored handoff acceptance is invalid.", { acceptanceId });
      const normalizedSuccessor = this._normalizeClaim(cloneJson(acceptance.successorClaim));
      invariant(canonicalize(normalizedSuccessor) === canonicalize(acceptance.successorClaim), "ENGINE_STATE_HANDOFF_INVALID", "Restored handoff successor claim is not canonical or authorized.", { acceptanceId });
      const predecessor = leases.get(acceptance.predecessorLeaseId);
      if (acceptance.state === "PRECOMMITTED") invariant(acceptance.terminal === null && acceptance.bootId === state.bootId && acceptance.committedSuccessorLeaseId === null && acceptance.predecessorAuthorizationEnvelopeSha256 === null && ["ACTIVE", "DRAINING"].includes(predecessor.state), "ENGINE_STATE_HANDOFF_STATE_MISMATCH", "Restored precommitted handoff has contradictory terminal, boot, predecessor, or successor state.", { acceptanceId });
      if (acceptance.state === "EXPIRED_SAFE") invariant(acceptance.terminal === "KNOWN_NONCOMMIT" && acceptance.committedSuccessorLeaseId === null && acceptance.predecessorAuthorizationEnvelopeSha256 === null, "ENGINE_STATE_HANDOFF_STATE_MISMATCH", "Restored expired handoff must remain known noncommit and unconsumed.", { acceptanceId });
      if (acceptance.state === "CONSUMED") {
        const successor = leases.get(acceptance.committedSuccessorLeaseId);
        const successorClaimBindingsMatch = successor && ["requestId", "idempotencyKey", "payloadSha256", "rootId", "endpointId", "workOrderId", "taskId", "protocolEpoch", "aenBindingSha256", "operationClass", "operationIntentSha256", "expectedPoststateSha256", "readbackClass", "priorityClass", "leaseTtlMs"].every((field) => successor[field] === acceptance.successorClaim[field]) && canonicalize(successor.resources.map(({ resourceId, mode, units }) => ({ resourceId, mode, units }))) === canonicalize(acceptance.successorClaim.resources.map(({ resourceId, mode, units }) => ({ resourceId, mode, units })));
        invariant(acceptance.terminal === "HANDOFF_SUCCESSOR_INTENT_CONSUMED" && isSha256(acceptance.predecessorAuthorizationEnvelopeSha256) && predecessor.state === "RELEASED" && predecessor.terminal === "LOCAL_POSTSTATE_ESTABLISHED" && successor && isSha256(successor.predecessorReceiptSha256) && successor.handoffDualConsent !== undefined && successor.handoffDualConsent.successorAcceptanceId === acceptanceId && successor.handoffDualConsent.successorClaimSha256 === acceptance.successorClaimSha256 && successor.handoffDualConsent.successorAuthorizationEnvelopeSha256 === acceptance.successorAuthorizationEnvelopeSha256 && successor.handoffDualConsent.predecessorAuthorizationEnvelopeSha256 === acceptance.predecessorAuthorizationEnvelopeSha256 && successor.rootId === acceptance.successorRootId && successor.endpointId === acceptance.successorEndpointId && successorClaimBindingsMatch, "ENGINE_STATE_HANDOFF_STATE_MISMATCH", "Restored consumed handoff does not bind its predecessor, dual consent, and exact successor lease.", { acceptanceId });
      }
    }
    const readbackAttestations = validatePairs(state.readbackAttestations, "Engine readback attestations");
    for (const [readbackId, readback] of readbackAttestations) {
      const readbackBaseKeys = ["readbackId", "leaseId", "verifierRootId", "verifierEndpointId", "protocolEpoch", "outcome", "operationIntentSha256", "expectedPoststateSha256", "resources", "readbackSha256", "independenceEvidenceSha256", "aenBindingSha256", "observedAtUtc", "expiresAtUtc", "verifierAuthorizationEnvelopeSha256", "readbackReceiptSha256", "state", "bootId", "consumedBy", "consumedAtUtc"];
      assertExactKeys(readback, [...readbackBaseKeys, "terminal"], `restored readback ${readbackId}`);
      invariant(readbackBaseKeys.every((key) => Object.hasOwn(readback, key)) && readback.readbackId === readbackId && /^readback_[0-9a-f]{32}$/u.test(readbackId) && ["PRECOMMITTED", "CONSUMED", "EXPIRED_SAFE"].includes(readback.state) && leases.has(readback.leaseId) && this.config.roots.some(({ rootId, endpointId }) => rootId === readback.verifierRootId && endpointId === readback.verifierEndpointId) && readback.protocolEpoch === this.config.epochId && ["LOCAL_POSTSTATE_ESTABLISHED", "KNOWN_NONCOMMIT", "COMMITTED"].includes(readback.outcome) && ["operationIntentSha256", "expectedPoststateSha256", "readbackSha256", "independenceEvidenceSha256", "aenBindingSha256", "verifierAuthorizationEnvelopeSha256", "readbackReceiptSha256"].every((key) => isSha256(readback[key])) && Number.isFinite(Date.parse(readback.observedAtUtc)) && Number.isFinite(Date.parse(readback.expiresAtUtc)) && Array.isArray(readback.resources), "ENGINE_STATE_READBACK_INVALID", "Restored independent readback is invalid.", { readbackId });
      for (const binding of readback.resources) {
        assertExactKeys(binding, ["resourceId", "fence"], `restored readback ${readbackId} resource`);
        invariant(resources.has(binding.resourceId) && Number.isSafeInteger(binding.fence) && binding.fence >= 0, "ENGINE_STATE_READBACK_INVALID", "Restored readback resource vector is invalid.", { readbackId });
      }
      const receiptCore = Object.fromEntries(["readbackId", "leaseId", "verifierRootId", "verifierEndpointId", "protocolEpoch", "outcome", "operationIntentSha256", "expectedPoststateSha256", "resources", "readbackSha256", "independenceEvidenceSha256", "aenBindingSha256", "observedAtUtc", "expiresAtUtc", "verifierAuthorizationEnvelopeSha256"].map((key) => [key, readback[key]]));
      invariant(readback.readbackReceiptSha256 === sha256Json(receiptCore), "ENGINE_STATE_READBACK_INVALID", "Restored readback receipt digest is invalid.", { readbackId });
      const lease = leases.get(readback.leaseId);
      const expectedResources = lease.resources.map(({ resourceId, fence }) => ({ resourceId, fence })).sort((left, right) => left.resourceId.localeCompare(right.resourceId));
      const observedResources = cloneJson(readback.resources).sort((left, right) => left.resourceId.localeCompare(right.resourceId));
      invariant(readback.operationIntentSha256 === lease.operationIntentSha256 && readback.expectedPoststateSha256 === lease.expectedPoststateSha256 && canonicalize(observedResources) === canonicalize(expectedResources), "ENGINE_STATE_READBACK_LEASE_BINDING_MISMATCH", "Restored independent readback contradicts its lease intent, poststate, or resource/fence vector.", { readbackId, leaseId: lease.leaseId });
      if (readback.state === "PRECOMMITTED") invariant(readback.bootId === state.bootId && readback.terminal === undefined && readback.consumedBy === null && readback.consumedAtUtc === null && ["ACTIVE", "DRAINING", "READING_BACK", "UNKNOWN_QUARANTINED", "EXPIRED_PENDING_RECONCILIATION", "RECOVERY_REQUIRED"].includes(lease.state), "ENGINE_STATE_READBACK_STATE_MISMATCH", "Restored readback precommit has contradictory boot, consumption, or lease state.", { readbackId });
      if (readback.state === "EXPIRED_SAFE") invariant(readback.terminal === "KNOWN_NONCOMMIT" && readback.consumedBy === null && readback.consumedAtUtc === null, "ENGINE_STATE_READBACK_STATE_MISMATCH", "Restored expired readback must remain unconsumed known noncommit.", { readbackId });
      if (readback.state === "CONSUMED") invariant(["CLOSE", "RECONCILE", "ATOMIC_HANDOFF"].includes(readback.consumedBy) && Number.isFinite(Date.parse(readback.consumedAtUtc)) && lease.readbackReceiptSha256 === readback.readbackReceiptSha256 && lease.readbackSha256 === readback.readbackSha256 && lease.terminal === readback.outcome, "ENGINE_STATE_READBACK_STATE_MISMATCH", "Restored consumed readback does not bind its exact closed/reconciled lease outcome.", { readbackId });
    }
    for (const [leaseId, lease] of leases) if (lease.actuation !== null && ["CLOSED", "RECONCILED_CLOSED"].includes(lease.actuation.status)) {
      const matchingReadbacks = [...readbackAttestations.values()].filter((readback) => readback.leaseId === leaseId && readback.state === "CONSUMED" && readback.readbackReceiptSha256 === lease.readbackReceiptSha256);
      const expectedConsumer = lease.actuation.status === "CLOSED" ? "CLOSE" : "RECONCILE";
      invariant(matchingReadbacks.length === 1 && matchingReadbacks[0].consumedBy === expectedConsumer, "ENGINE_STATE_ACTUATION_STATE_MISMATCH", "Restored terminal actuation must bind exactly one independent readback consumed by its actual close path.", { leaseId, expectedConsumer });
    }
    for (const [acceptanceId, acceptance] of handoffAcceptances) if (acceptance.state === "CONSUMED") {
      const predecessor = leases.get(acceptance.predecessorLeaseId);
      const successor = leases.get(acceptance.committedSuccessorLeaseId);
      const predecessorReadbacks = [...readbackAttestations.values()].filter((readback) => readback.leaseId === predecessor.leaseId && readback.state === "CONSUMED" && readback.consumedBy === "ATOMIC_HANDOFF" && readback.readbackReceiptSha256 === predecessor.readbackReceiptSha256);
      invariant(predecessorReadbacks.length === 1, "ENGINE_STATE_HANDOFF_STATE_MISMATCH", "Restored consumed handoff must bind exactly one independently verified predecessor readback.", { acceptanceId });
      const predecessorReadback = predecessorReadbacks[0];
      const expectedPredecessorReceiptSha256 = sha256Json({
        predecessorLeaseId: predecessor.leaseId,
        predecessorCheckpointSha256: predecessor.checkpointSha256,
        predecessorReadbackId: predecessorReadback.readbackId,
        predecessorReadbackReceiptSha256: predecessorReadback.readbackReceiptSha256,
        successorAcceptanceId: acceptanceId,
        successorClaimSha256: acceptance.successorClaimSha256,
        successorAuthorizationEnvelopeSha256: acceptance.successorAuthorizationEnvelopeSha256,
        predecessorAuthorizationEnvelopeSha256: acceptance.predecessorAuthorizationEnvelopeSha256
      });
      invariant(successor.predecessorReceiptSha256 === expectedPredecessorReceiptSha256, "ENGINE_STATE_HANDOFF_RECEIPT_MISMATCH", "Restored successor predecessor receipt does not bind the exact dual-consent handoff and independent predecessor readback.", { acceptanceId, successorLeaseId: successor.leaseId });
    }
    for (const queued of state.queue) {
      assertExactKeys(queued, ["claim", "queuedAtMs", "queuedAtMonotonicMs", "queueDeadlineMonotonicMs", "queueDeadlineUtc", "ticket", "blockers"], "restored queue entry");
      invariant(queued && typeof queued === "object" && !Array.isArray(queued) && queued.claim && typeof queued.claim === "object" && Number.isSafeInteger(queued.ticket) && queued.ticket > 0 && Number.isFinite(queued.queuedAtMs) && Number.isFinite(queued.queuedAtMonotonicMs) && Number.isFinite(queued.queueDeadlineMonotonicMs) && Number.isFinite(Date.parse(queued.queueDeadlineUtc)) && Array.isArray(queued.blockers), "ENGINE_STATE_QUEUE_INVALID", "Restored queue entry is invalid.");
      const normalizedClaim = this._normalizeClaim(cloneJson(queued.claim));
      invariant(canonicalize(normalizedClaim) === canonicalize(queued.claim), "ENGINE_STATE_QUEUE_INVALID", "Restored queued claim is not canonical or authorized.");
      for (const blocker of queued.blockers) {
        const aggregate = Object.hasOwn(blocker, "aggregateUnits");
        assertExactKeys(blocker, aggregate ? ["leaseId", "resourceId", "heldResourceId", "aggregateUnits", "requestedUnits", "capacity"] : ["leaseId", "resourceId", "heldResourceId"], "restored queue blocker");
        invariant((blocker.leaseId === null || leases.has(blocker.leaseId)) && resources.has(blocker.resourceId) && resources.has(blocker.heldResourceId), "ENGINE_STATE_QUEUE_INVALID", "Restored queue blocker references unknown authority state.");
      }
    }
    const idempotency = validatePairs(state.idempotency, "Engine idempotency records");
    for (const [idempotencyKey, record] of idempotency) {
      const leaseVariant = Object.hasOwn(record, "leaseId");
      assertExactKeys(record, leaseVariant ? ["payloadSha256", "leaseId"] : ["payloadSha256", "result"], `restored idempotency ${idempotencyKey}`);
      invariant(SAFE_ID.test(idempotencyKey) && isSha256(record.payloadSha256) && ((leaseVariant && typeof record.leaseId === "string" && leases.has(record.leaseId)) || (!leaseVariant && record.result && typeof record.result === "object" && !Array.isArray(record.result))), "ENGINE_STATE_IDEMPOTENCY_INVALID", "Restored idempotency record is invalid.", { idempotencyKey });
      if (leaseVariant) {
        const lease = leases.get(record.leaseId);
        invariant(lease.idempotencyKey === idempotencyKey && lease.payloadSha256 === record.payloadSha256, "ENGINE_STATE_IDEMPOTENCY_BINDING_MISMATCH", "Restored idempotency key or payload contradicts its referenced lease.", { idempotencyKey, leaseId: lease.leaseId });
      }
      if (!leaseVariant) {
        const resultKeysByTerminal = {
          CUSTODY_QUEUED: ["terminal", "requestId", "ticket", "queueDeadlineUtc", "blockers", "resourcesAllocated"],
          CUSTODY_QUEUE_EXPIRED_KNOWN_NONCOMMIT: ["terminal", "requestId", "ticket", "resourcesAllocated"],
          CUSTODY_QUEUE_RESTARTED_KNOWN_NONCOMMIT: ["terminal", "requestId", "ticket", "resourcesAllocated"]
        };
        const resultKeys = resultKeysByTerminal[record.result.terminal];
        invariant(resultKeys, "ENGINE_STATE_IDEMPOTENCY_INVALID", "Restored idempotency result has an unknown terminal.", { idempotencyKey, terminal: record.result.terminal ?? null });
        assertExactKeys(record.result, resultKeys, `restored idempotency ${idempotencyKey} result`);
        invariant(Object.keys(record.result).length === resultKeys.length && typeof record.result.requestId === "string" && Number.isSafeInteger(record.result.ticket) && record.result.ticket > 0 && record.result.resourcesAllocated === 0, "ENGINE_STATE_IDEMPOTENCY_INVALID", "Restored idempotency result is invalid.", { idempotencyKey });
      }
    }
    this.bootId = state.bootId;
    this.sequence = state.sequence;
    this.resources = resources;
    this.leases = leases;
    this.handoffAcceptances = handoffAcceptances;
    this.readbackAttestations = readbackAttestations;
    this.queue = cloneJson(state.queue);
    this.idempotency = idempotency;
    this.events = [];
    return this.status();
  }
}

export const ENGINE_ACTIVE_STATES = Object.freeze([...ACTIVE_STATES]);
