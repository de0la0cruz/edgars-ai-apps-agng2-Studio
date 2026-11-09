import {
  ACTIVE_TOKEN_STATES,
  EXTERNAL_GATES,
  EXTERNAL_SURFACES,
  PAIRS,
  PROTOCOL_VERSION,
  READINESS_GATES,
  ROOTS,
  TRIAD_ROOTS,
  CHILD_IDS,
  SILENT_FOUR,
  CHILD_TO_PARENT,
  UNBOUND_ACTOR,
  assertRoot,
  pairKey,
  thirdRoot,
} from "./constants.js";
import { normalizeWorkPackage } from "./scheduler.js";
import { OwnerSigner } from "./owner-key.js";
import {
  asCanonicalBytes,
  canonicalJson,
  id,
  modesConflict,
  nonce,
  nowIso,
  parseJsonObject,
  resourcesOverlap,
  sha256,
} from "./util.js";

const ROOT_ATTEST_TTL_SECONDS = Number(process.env.AEN_ATTEST_TTL_SECONDS || 3600);
const CHALLENGE_TTL_SECONDS = 600;
const TOKEN_TTL_SECONDS = Number(process.env.AEN_CUSTODY_TTL_SECONDS || 7200);

function resolveActor(explicit) {
  if (explicit !== undefined && explicit !== null && String(explicit).trim() !== "") {
    return String(explicit).trim();
  }
  const env = process.env.AEN_ROOT_ID;
  if (typeof env === "string" && env.trim() !== "") return env.trim();
  return UNBOUND_ACTOR;
}

export class MeshService {
  constructor(ledger, actor, { ownerKeyDir, endpointSubject } = {}) {
    this.ledger = ledger;
    this.actor = resolveActor(actor);
    this.endpointSubject =
      typeof endpointSubject === "string" && endpointSubject.trim() !== ""
        ? endpointSubject.trim()
        : null;
    this.ownerSigner = this.actor === "OWNER" ? new OwnerSigner(ownerKeyDir) : null;
    if (
      this.actor !== "OWNER" &&
      this.actor !== "SYSTEM" &&
      this.actor !== UNBOUND_ACTOR &&
      !CHILD_IDS.includes(this.actor)
    ) {
      assertRoot(this.actor);
    }
  }

  requireOwner() {
    if (this.actor !== "OWNER")
      throw new Error("This operation is restricted to the owner control surface.");
  }

  requireRoot() {
    return assertRoot(this.actor);
  }

  rootIsCurrent(rootId, at = Date.now()) {
    const epoch = this.ledger.currentEpoch();
    const root = this.ledger.row("SELECT * FROM roots WHERE root_id = ?", rootId);
    if (!root || !epoch || root.status !== "ATTESTED" || root.current_epoch_id !== epoch.epoch_id)
      return false;
    const attestedAt = Date.parse(root.last_attested_at || "");
    return Number.isFinite(attestedAt) && at - attestedAt <= ROOT_ATTEST_TTL_SECONDS * 1000;
  }

  requireCurrentRoot() {
    const rootId = this.requireRoot();
    if (!this.rootIsCurrent(rootId)) {
      throw new Error(
        `${rootId} is not currently attested. Complete the two-step aen_attest ceremony first.`,
      );
    }
    return rootId;
  }

  requireDelegatedChild(delegation) {
    if (this.actor === UNBOUND_ACTOR) throw new Error("UNBOUND actor has no authority.");
    if (SILENT_FOUR.includes(this.actor)) {
      throw new Error(`${this.actor} is silent and off-registry; child write is refused.`);
    }
    if (!CHILD_IDS.includes(this.actor)) {
      throw new Error(
        `${this.actor} is not a delegated child. requireDelegatedChild is a second door; assertRoot is unrelaxed.`,
      );
    }
    const parent = CHILD_TO_PARENT[this.actor];
    if (!parent) throw new Error(`No parent map for ${this.actor}.`);
    if (!delegation || typeof delegation !== "object")
      throw new Error("delegation receipt is required.");
    if (delegation.documentClass !== "PEACH_CHILD_ENDPOINT_DELEGATION_RECEIPT") {
      throw new Error("delegation documentClass mismatch.");
    }
    if (delegation.inheritanceMode !== "INHERIT_PARENT_ROOT_HANDSHAKE_AND_CUSTODY_NO_NEW_MINT") {
      throw new Error("inheritanceMode refused.");
    }
    if (
      delegation.mayMintHandshakeOrCustody !== false ||
      delegation.mayExpandParentAuthority !== false
    ) {
      throw new Error("delegation expands parent authority or mints custody; refused.");
    }
    if (delegation.secretMaterialIncluded !== false)
      throw new Error("secretMaterialIncluded must be false.");
    if (delegation.childEndpointId !== this.actor)
      throw new Error("delegation childEndpointId is not the caller.");
    if (delegation.accountableRootId !== parent)
      throw new Error("delegation parent is not this child's parent.");
    if (Number(delegation.delegationDepth || 0) < 1) throw new Error("delegationDepth refused.");
    const expires = Date.parse(delegation.expiresAtUtc || "");
    if (!Number.isFinite(expires) || expires <= Date.now())
      throw new Error("delegation expired or unreadable.");
    if (!this.rootIsCurrent(parent)) {
      throw new Error(`parent ${parent} is not currently attested; child write is void.`);
    }
    const allowed = Array.isArray(delegation.allowedWorkflowEffectClasses)
      ? delegation.allowedWorkflowEffectClasses
      : [];
    return { child: this.actor, parent, allowed };
  }

  childWriteForward({ delegation_json, payload_json, effect_class }) {
    const delegation = parseJsonObject(delegation_json, "delegation_json");
    const bound = this.requireDelegatedChild(delegation);
    if (typeof effect_class !== "string" || !bound.allowed.includes(effect_class)) {
      throw new Error("effect_class is absent from the receipt allowedWorkflowEffectClasses.");
    }
    const { bytes: payloadBytes, digest: payloadDigest } = asCanonicalBytes(
      payload_json,
      "payload_json",
    );
    return this.ledger.transaction(() => {
      const event = this.ledger.appendEvent({
        actor: bound.child,
        eventType: "CHILD_WRITE_FORWARD",
        subjectType: "CHILD_UPDATE",
        subjectId: bound.child,
        payload: {
          parent_root: bound.parent,
          effect_class,
          status: "PENDING_PARENT_APPROVAL",
          payload_bytes: payloadBytes,
          payload_digest: payloadDigest,
          delegation_id: delegation.delegationId,
        },
      });
      return {
        state: "PENDING_PARENT_APPROVAL",
        child: bound.child,
        parent_root: bound.parent,
        event_id: event.event_id,
        event_hash: event.event_hash,
        payload_digest: payloadDigest,
        seq: event.seq,
      };
    });
  }

  childUpdateApprove({ child_event_id, payload_digest }) {
    const parent = this.requireCurrentRoot();
    if (typeof child_event_id !== "string" || !child_event_id)
      throw new Error("child_event_id is required.");
    if (!/^[a-f0-9]{64}$/.test(String(payload_digest || "")))
      throw new Error("payload_digest must be 64 hex.");
    return this.ledger.transaction(() => {
      const childEvent = this.ledger.row(
        "SELECT * FROM ledger_events WHERE event_id = ?",
        child_event_id,
      );
      if (!childEvent) throw new Error("referenced child event does not exist.");
      if (childEvent.event_type !== "CHILD_WRITE_FORWARD")
        throw new Error("referenced event is not CHILD_WRITE_FORWARD.");
      const child = childEvent.actor;
      if (CHILD_TO_PARENT[child] !== parent) {
        throw new Error(`${parent} is not the parent of ${child}.`);
      }
      if (parent === child || this.actor === childEvent.actor) {
        throw new Error("self-approval is refused.");
      }
      const childPayload = JSON.parse(childEvent.payload_json);
      if (childPayload.payload_digest !== payload_digest)
        throw new Error("child payload digest mismatch.");
      const already = this.ledger.row(
        `SELECT event_id FROM ledger_events
         WHERE event_type = 'CHILD_UPDATE_APPROVED' AND subject_id = ? LIMIT 1`,
        child_event_id,
      );
      if (already) throw new Error("child event is already approved.");
      const event = this.ledger.appendEvent({
        actor: parent,
        eventType: "CHILD_UPDATE_APPROVED",
        subjectType: "CHILD_UPDATE",
        subjectId: child_event_id,
        payload: {
          child,
          child_event_hash: childEvent.event_hash,
          payload_digest,
        },
      });
      return {
        state: "CHILD_UPDATE_APPROVED",
        parent_root: parent,
        child,
        child_event_id,
        seq: event.seq,
        event_id: event.event_id,
      };
    });
  }

  attest({ endpoint_subject, challenge_response = null }) {
    const rootId = this.requireRoot();
    if (typeof endpoint_subject !== "string" || endpoint_subject.trim() === "") {
      throw new Error(
        "endpoint_subject is required and must identify this concrete root endpoint.",
      );
    }
    const endpointSubject = endpoint_subject.trim();
    if (!this.endpointSubject) {
      throw new Error(
        "Concrete endpoint identity is unavailable to this MCP server; refusing attestation.",
      );
    }
    if (endpointSubject !== this.endpointSubject) {
      throw new Error(
        "endpoint_subject does not match this MCP server's configured concrete endpoint identity.",
      );
    }
    return this.ledger.transaction(() => {
      const root = this.ledger.row("SELECT * FROM roots WHERE root_id = ?", rootId);
      const timestamp = nowIso();
      if (!challenge_response) {
        const challenge = nonce();
        this.ledger.db
          .prepare(
            `UPDATE roots
             SET status = 'CHALLENGED', endpoint_subject = ?, challenge_nonce = ?, challenge_issued_at = ?
             WHERE root_id = ?`,
          )
          .run(endpointSubject, challenge, timestamp, rootId);
        this.ledger.appendEvent({
          actor: rootId,
          eventType: "ROOT_CHALLENGE_ISSUED",
          subjectType: "root",
          subjectId: rootId,
          payload: { endpoint_subject: endpointSubject, challenge_digest: sha256(challenge) },
        });
        return {
          state: "CHALLENGE_ISSUED",
          root_id: rootId,
          challenge,
          expires_in_seconds: CHALLENGE_TTL_SECONDS,
          next: "Call aen_attest again with this exact challenge_response and the same endpoint_subject.",
        };
      }
      if (!root?.challenge_nonce || root.status !== "CHALLENGED") {
        throw new Error(
          "No live challenge exists. Call aen_attest without challenge_response first.",
        );
      }
      if (root.endpoint_subject !== endpointSubject)
        throw new Error("Endpoint subject changed during attestation.");
      if (root.challenge_nonce !== challenge_response)
        throw new Error("Challenge response mismatch.");
      if (Date.now() - Date.parse(root.challenge_issued_at) > CHALLENGE_TTL_SECONDS * 1000) {
        throw new Error("Challenge expired. Request a fresh challenge.");
      }
      this.ledger.db
        .prepare(
          `UPDATE roots
           SET status = 'ATTESTED', challenge_nonce = NULL, challenge_verified_at = ?, last_attested_at = ?
           WHERE root_id = ?`,
        )
        .run(timestamp, timestamp, rootId);
      const epoch = this.ledger.currentEpoch();
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "ROOT_ATTESTED",
        subjectType: "root",
        subjectId: rootId,
        payload: {
          endpoint_subject: endpointSubject,
          epoch_id: epoch.epoch_id,
          fence: epoch.fence,
        },
      });
      return {
        state: "ATTESTED",
        root_id: rootId,
        endpoint_subject: endpointSubject,
        epoch_id: epoch.epoch_id,
        epoch_fence: Number(epoch.fence),
        evidence_event: event,
      };
    });
  }

  submitWorkPackage(packageInput) {
    const rootId = this.requireCurrentRoot();
    const parsed = parseJsonObject(packageInput, "work package");
    const workPackage = normalizeWorkPackage(parsed);
    return this.ledger.transaction(() => {
      const timestamp = nowIso();
      const workflowId = id("wf");
      const requestId = id("req");
      const packageBytes = canonicalJson(workPackage);
      const packageDigest = sha256(packageBytes);
      this.ledger.db
        .prepare(
          `INSERT INTO owner_requests(
             request_id, request_type, subject_type, subject_id, requested_by,
             payload_json, payload_digest, created_at
           ) VALUES (?, 'WORK_PACKAGE', 'workflow', ?, ?, ?, ?, ?)`,
        )
        .run(requestId, workflowId, rootId, packageBytes, packageDigest, timestamp);
      this.ledger.db
        .prepare(
          `INSERT INTO workflows(
             workflow_id, title, intent, proposed_by, owner_request_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          workflowId,
          workPackage.workflow.title,
          workPackage.workflow.intent,
          rootId,
          requestId,
          timestamp,
          timestamp,
        );
      const taskIds = new Map();
      const workOrderIds = [];
      for (const workOrder of workPackage.work_orders) {
        const workOrderId = id("wo");
        workOrderIds.push(workOrderId);
        this.ledger.db
          .prepare(
            `INSERT INTO work_orders(
               work_order_id, workflow_id, title, allocation_mode, receipt_quorum, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            workOrderId,
            workflowId,
            workOrder.title,
            workOrder.allocation_mode,
            workOrder.receipt_quorum,
            timestamp,
            timestamp,
          );
        for (const wave of workOrder.waves) {
          const waveId = id("wave");
          this.ledger.db
            .prepare(
              `INSERT INTO waves(wave_id, work_order_id, ordinal, title, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .run(waveId, workOrderId, wave.ordinal, wave.title, timestamp, timestamp);
          const laneIds = new Map();
          for (const lane of wave.lanes) {
            const laneId = id("lane");
            laneIds.set(lane.key, laneId);
            this.ledger.db
              .prepare(
                `INSERT INTO lanes(lane_id, wave_id, lane_key, title, updated_at)
                 VALUES (?, ?, ?, ?, ?)`,
              )
              .run(laneId, waveId, lane.key, lane.title, timestamp);
          }
          for (const task of wave.tasks) {
            const taskId = id("task");
            taskIds.set(task.key, taskId);
            this.ledger.db
              .prepare(
                `INSERT INTO tasks(
                   task_id, wave_id, lane_id, client_task_key, title, description,
                   preferred_root, risk, critical_path_rank, receipt_quorum, created_at, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(
                taskId,
                waveId,
                laneIds.get(task.lane),
                task.key,
                task.title,
                task.description,
                task.preferred_root,
                task.risk,
                task.critical_path_rank,
                task.receipt_quorum,
                timestamp,
                timestamp,
              );
            for (const scope of task.scopes) {
              this.ledger.db
                .prepare("INSERT INTO task_scopes(task_id, resource, mode) VALUES (?, ?, ?)")
                .run(taskId, scope.resource, scope.mode);
            }
          }
        }
      }
      for (const workOrder of workPackage.work_orders) {
        for (const wave of workOrder.waves) {
          for (const task of wave.tasks) {
            for (const dependency of task.depends_on) {
              this.ledger.db
                .prepare("INSERT INTO task_dependencies(task_id, depends_on_task_id) VALUES (?, ?)")
                .run(taskIds.get(task.key), taskIds.get(dependency));
            }
          }
        }
      }
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "WORK_PACKAGE_PROPOSED",
        subjectType: "workflow",
        subjectId: workflowId,
        payload: {
          work_order_ids: workOrderIds,
          owner_request_id: requestId,
          package_digest: packageDigest,
          work_order_count: workOrderIds.length,
          wave_count: workPackage.work_orders.reduce(
            (count, order) => count + order.waves.length,
            0,
          ),
          task_count: taskIds.size,
        },
      });
      this.notifyOwner(
        "Work package approval required",
        `${workPackage.workflow.title} (${requestId})`,
      );
      return {
        state: "OWNER_APPROVAL_REQUIRED",
        workflow_id: workflowId,
        work_order_id: workOrderIds[0],
        work_order_ids: workOrderIds,
        owner_request_id: requestId,
        package_digest: packageDigest,
        evidence_event: event,
      };
    });
  }

  ownerDecide(requestId, decision, { scope = "request", reason = null, expires_at = null } = {}) {
    this.requireOwner();
    const normalizedDecision = String(decision).toUpperCase();
    if (!new Set(["APPROVE", "REJECT"]).has(normalizedDecision)) {
      throw new Error("Owner decision must be APPROVE or REJECT.");
    }
    return this.ledger.transaction(() => {
      const request = this.ledger.row(
        "SELECT * FROM owner_requests WHERE request_id = ?",
        requestId,
      );
      if (!request) throw new Error(`Unknown owner request '${requestId}'.`);
      if (request.status !== "PENDING")
        throw new Error(`Owner request is already ${request.status}.`);
      const timestamp = nowIso();
      const authorizationId = id("auth");
      const authPayload = {
        request_id: requestId,
        decision: normalizedDecision,
        scope,
        reason,
        request_digest: request.payload_digest,
        created_at: timestamp,
        expires_at,
      };
      const authDigest = sha256(canonicalJson(authPayload));
      const ownerSeal = this.ownerSigner.seal(authPayload);
      this.ledger.setMeta("owner_public_key_pem", ownerSeal.public_key_pem, timestamp);
      this.ledger.setMeta("owner_key_id", ownerSeal.key_id, timestamp);
      this.ledger.db
        .prepare(
          `INSERT INTO owner_authorizations(
             authorization_id, request_id, decision, scope, reason,
             authorization_digest, authorization_payload_json, signature_b64,
             key_id, created_at, expires_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          authorizationId,
          requestId,
          normalizedDecision,
          scope,
          reason,
          authDigest,
          ownerSeal.payload_json,
          ownerSeal.signature_b64,
          ownerSeal.key_id,
          timestamp,
          expires_at,
        );
      this.ledger.db
        .prepare("UPDATE owner_requests SET status = ?, decided_at = ? WHERE request_id = ?")
        .run(normalizedDecision === "APPROVE" ? "APPROVED" : "REJECTED", timestamp, requestId);

      if (request.request_type === "WORK_PACKAGE") {
        if (normalizedDecision === "APPROVE") this.approveWorkflow(request.subject_id, timestamp);
        else this.cancelWorkflow(request.subject_id, timestamp);
      }
      if (request.request_type === "EXTERNAL_ACTION" && normalizedDecision === "APPROVE") {
        const payload = JSON.parse(request.payload_json);
        if (EXTERNAL_SURFACES.includes(payload.surface)) {
          this.setGateInternal(
            payload.surface,
            "E4_OWNER_AUTHORIZED",
            "GREEN",
            authDigest,
            timestamp,
          );
        }
      }

      const event = this.ledger.appendEvent({
        actor: "OWNER",
        eventType: normalizedDecision === "APPROVE" ? "OWNER_APPROVED" : "OWNER_REJECTED",
        subjectType: request.subject_type,
        subjectId: request.subject_id,
        payload: {
          request_id: requestId,
          request_type: request.request_type,
          authorization_id: authorizationId,
          authorization_digest: authDigest,
          scope,
        },
      });
      return {
        state: normalizedDecision === "APPROVE" ? "APPROVED" : "REJECTED",
        request_id: requestId,
        authorization_id: authorizationId,
        authorization_digest: authDigest,
        evidence_event: event,
      };
    });
  }

  approveWorkflow(workflowId, timestamp) {
    this.ledger.db
      .prepare("UPDATE workflows SET status = 'APPROVED', updated_at = ? WHERE workflow_id = ?")
      .run(timestamp, workflowId);
    this.ledger.db
      .prepare("UPDATE work_orders SET status = 'APPROVED', updated_at = ? WHERE workflow_id = ?")
      .run(timestamp, workflowId);
    this.refreshReadyTasks(workflowId, timestamp);
  }

  cancelWorkflow(workflowId, timestamp) {
    this.ledger.db
      .prepare("UPDATE workflows SET status = 'CANCELLED', updated_at = ? WHERE workflow_id = ?")
      .run(timestamp, workflowId);
    this.ledger.db
      .prepare("UPDATE work_orders SET status = 'CANCELLED', updated_at = ? WHERE workflow_id = ?")
      .run(timestamp, workflowId);
    this.ledger.db
      .prepare(
        `UPDATE waves SET status = 'CANCELLED', updated_at = ?
         WHERE work_order_id IN (SELECT work_order_id FROM work_orders WHERE workflow_id = ?)`,
      )
      .run(timestamp, workflowId);
    this.ledger.db
      .prepare(
        `UPDATE tasks SET status = 'CANCELLED', updated_at = ?
         WHERE wave_id IN (
           SELECT wave_id FROM waves WHERE work_order_id IN (
             SELECT work_order_id FROM work_orders WHERE workflow_id = ?
           )
         ) AND status IN ('PROPOSED', 'WAITING', 'READY')`,
      )
      .run(timestamp, workflowId);
  }

  refreshReadyTasks(workflowId = null, timestamp = nowIso()) {
    const orders = workflowId
      ? this.ledger.rows(
          "SELECT * FROM work_orders WHERE workflow_id = ? AND status IN ('APPROVED', 'ACTIVE')",
          workflowId,
        )
      : this.ledger.rows("SELECT * FROM work_orders WHERE status IN ('APPROVED', 'ACTIVE')");
    for (const order of orders) {
      const waves = this.ledger.rows(
        "SELECT * FROM waves WHERE work_order_id = ? ORDER BY ordinal",
        order.work_order_id,
      );
      let activeWave = waves.find((wave) => !["COMPLETED", "CANCELLED"].includes(wave.status));
      if (!activeWave) {
        this.ledger.db
          .prepare(
            "UPDATE work_orders SET status = 'COMPLETED', updated_at = ? WHERE work_order_id = ?",
          )
          .run(timestamp, order.work_order_id);
        continue;
      }
      if (activeWave.status === "DRAFT") {
        this.ledger.db
          .prepare("UPDATE waves SET status = 'READY', updated_at = ? WHERE wave_id = ?")
          .run(timestamp, activeWave.wave_id);
        activeWave = { ...activeWave, status: "READY" };
      }
      if (activeWave.status === "READY") {
        this.ledger.db
          .prepare("UPDATE waves SET status = 'ACTIVE', updated_at = ? WHERE wave_id = ?")
          .run(timestamp, activeWave.wave_id);
        activeWave = { ...activeWave, status: "ACTIVE" };
      }
      const candidates = this.ledger.rows(
        "SELECT * FROM tasks WHERE wave_id = ? AND status IN ('PROPOSED', 'WAITING')",
        activeWave.wave_id,
      );
      for (const task of candidates) {
        const blocking = this.ledger.row(
          `SELECT COUNT(*) AS count
           FROM task_dependencies d JOIN tasks dependency ON dependency.task_id = d.depends_on_task_id
           WHERE d.task_id = ? AND dependency.status <> 'SUCCEEDED'`,
          task.task_id,
        );
        this.ledger.db
          .prepare("UPDATE tasks SET status = ?, updated_at = ? WHERE task_id = ?")
          .run(Number(blocking.count) === 0 ? "READY" : "WAITING", timestamp, task.task_id);
      }
    }
  }

  claimTask(taskId) {
    const rootId = this.requireCurrentRoot();
    return this.ledger.transaction(() => {
      const task = this.taskContext(taskId);
      if (!task) throw new Error(`Unknown task '${taskId}'.`);
      if (task.status !== "READY") throw new Error(`Task is ${task.status}, not READY.`);
      if (!new Set(["APPROVED", "ACTIVE"]).has(task.workflow_status)) {
        throw new Error(`Workflow is ${task.workflow_status}; custody claims are parked.`);
      }
      if (
        !new Set(["APPROVED", "ACTIVE"]).has(task.work_order_status) ||
        task.wave_status !== "ACTIVE"
      ) {
        throw new Error("The task's work order or wave is not active.");
      }
      if (!new Set(["OPEN", "ACTIVE"]).has(task.lane_status) || Number(task.owner_hold) === 1) {
        throw new Error("The task or lane is under an owner hold.");
      }
      if (task.preferred_root && task.preferred_root !== rootId) {
        const approved = this.approvedRequestFor("CUSTODY_ALLOCATION", taskId, {
          requested_holder: rootId,
        });
        if (!approved) return this.createCustodyRequest(task, rootId);
      }
      if (task.allocation_mode === "OWNER_ONLY" || task.risk !== "LOCAL_LOW") {
        const approved = this.approvedRequestFor("CUSTODY_ALLOCATION", taskId, {
          requested_holder: rootId,
        });
        if (!approved) return this.createCustodyRequest(task, rootId);
      }
      const unmet = this.ledger.row(
        `SELECT COUNT(*) AS count
         FROM task_dependencies d JOIN tasks dependency ON dependency.task_id = d.depends_on_task_id
         WHERE d.task_id = ? AND dependency.status <> 'SUCCEEDED'`,
        taskId,
      );
      if (Number(unmet.count) > 0)
        throw new Error("Task dependencies are not terminal-successful.");

      const scopes = this.ledger.rows(
        "SELECT resource, mode FROM task_scopes WHERE task_id = ?",
        taskId,
      );
      const held = this.ledger.rows(
        `SELECT token_id, task_id, holder_root, resource, mode, state, expires_at
         FROM custody_tokens WHERE state IN ('OFFERED', 'ACCEPTED', 'STALE')`,
      );
      const conflicts = [];
      for (const scope of scopes) {
        for (const token of held) {
          if (
            token.task_id !== taskId &&
            resourcesOverlap(scope.resource, token.resource) &&
            modesConflict(scope.mode, token.mode)
          ) {
            conflicts.push({ requested: scope, held_by: token });
          }
        }
      }
      if (conflicts.length) {
        return { state: "CUSTODY_CONFLICT", task_id: taskId, conflicts };
      }

      const timestamp = nowIso();
      const expiresAt = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString();
      const epoch = this.ledger.currentEpoch();
      const tokens = scopes.map((scope) => {
        const tokenId = id("ct");
        const fence = this.ledger.nextFence();
        this.ledger.db
          .prepare(
            `INSERT INTO custody_tokens(
               token_id, task_id, holder_root, resource, mode, epoch_id,
               fence, issued_at, expires_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            tokenId,
            taskId,
            rootId,
            scope.resource,
            scope.mode,
            epoch.epoch_id,
            fence,
            timestamp,
            expiresAt,
          );
        return {
          token_id: tokenId,
          resource: scope.resource,
          mode: scope.mode,
          fence,
          state: "OFFERED",
        };
      });
      this.ledger.db
        .prepare("UPDATE tasks SET status = 'CUSTODY_OFFERED', updated_at = ? WHERE task_id = ?")
        .run(timestamp, taskId);
      this.ledger.db
        .prepare("UPDATE lanes SET status = 'ACTIVE', updated_at = ? WHERE lane_id = ?")
        .run(timestamp, task.lane_id);
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "CUSTODY_OFFERED",
        subjectType: "task",
        subjectId: taskId,
        payload: { tokens, epoch_id: epoch.epoch_id, expires_at: expiresAt },
      });
      return {
        state: "CUSTODY_OFFERED",
        task_id: taskId,
        tokens,
        ceremony:
          "Call aen_accept_custody with every token_id and an immutable acceptance_subject.",
        evidence_event: event,
      };
    });
  }

  createCustodyRequest(task, rootId) {
    const existing = this.ledger
      .rows(
        `SELECT * FROM owner_requests
       WHERE request_type = 'CUSTODY_ALLOCATION' AND subject_id = ? AND status = 'PENDING'
       ORDER BY created_at DESC LIMIT 20`,
        task.task_id,
      )
      .find((request) => JSON.parse(request.payload_json).requested_holder === rootId);
    if (existing)
      return {
        state: "OWNER_APPROVAL_REQUIRED",
        owner_request_id: existing.request_id,
        task_id: task.task_id,
      };
    const requestId = id("req");
    const timestamp = nowIso();
    const payload = canonicalJson({
      task_id: task.task_id,
      requested_holder: rootId,
      risk: task.risk,
    });
    this.ledger.db
      .prepare(
        `INSERT INTO owner_requests(
           request_id, request_type, subject_type, subject_id, requested_by,
           payload_json, payload_digest, created_at
         ) VALUES (?, 'CUSTODY_ALLOCATION', 'task', ?, ?, ?, ?, ?)`,
      )
      .run(requestId, task.task_id, rootId, payload, sha256(payload), timestamp);
    this.ledger.appendEvent({
      actor: rootId,
      eventType: "CUSTODY_OWNER_REQUESTED",
      subjectType: "task",
      subjectId: task.task_id,
      payload: { owner_request_id: requestId, risk: task.risk },
    });
    this.notifyOwner("Custody approval required", `${task.title} (${requestId})`);
    return { state: "OWNER_APPROVAL_REQUIRED", owner_request_id: requestId, task_id: task.task_id };
  }

  acceptCustody(tokenIds, acceptanceSubject) {
    const rootId = this.requireCurrentRoot();
    if (!Array.isArray(tokenIds) || tokenIds.length === 0)
      throw new Error("token_ids must be a non-empty array.");
    if (typeof acceptanceSubject !== "string" || acceptanceSubject.trim() === "") {
      throw new Error("acceptance_subject is required.");
    }
    return this.ledger.transaction(() => {
      const timestamp = nowIso();
      const taskIds = new Set();
      const accepted = [];
      for (const tokenId of [...new Set(tokenIds)]) {
        const token = this.ledger.row("SELECT * FROM custody_tokens WHERE token_id = ?", tokenId);
        if (!token) throw new Error(`Unknown custody token '${tokenId}'.`);
        if (token.holder_root !== rootId)
          throw new Error(`Token '${tokenId}' belongs to ${token.holder_root}.`);
        if (token.state !== "OFFERED")
          throw new Error(`Token '${tokenId}' is ${token.state}, not OFFERED.`);
        if (token.epoch_id !== this.ledger.currentEpoch().epoch_id)
          throw new Error(`Token '${tokenId}' is from a stale epoch.`);
        if (token.expires_at && Date.parse(token.expires_at) <= Date.now()) {
          throw new Error(`Token '${tokenId}' expired; owner/recovery reconciliation is required.`);
        }
        this.ledger.db
          .prepare(
            `UPDATE custody_tokens
             SET state = 'ACCEPTED', accepted_at = ?, acceptance_subject = ?
             WHERE token_id = ?`,
          )
          .run(timestamp, acceptanceSubject.trim(), tokenId);
        taskIds.add(token.task_id);
        accepted.push({
          token_id: tokenId,
          fence: Number(token.fence),
          resource: token.resource,
          mode: token.mode,
        });
      }
      for (const taskId of taskIds) {
        const counts = this.ledger.row(
          `SELECT
             SUM(CASE WHEN state = 'ACCEPTED' THEN 1 ELSE 0 END) AS accepted,
             COUNT(*) AS total
           FROM custody_tokens
           WHERE task_id = ? AND holder_root = ? AND state IN ('OFFERED', 'ACCEPTED')`,
          taskId,
          rootId,
        );
        if (Number(counts.accepted) === Number(counts.total)) {
          this.ledger.db
            .prepare("UPDATE tasks SET status = 'CLAIMED', updated_at = ? WHERE task_id = ?")
            .run(timestamp, taskId);
        }
      }
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "CUSTODY_ACCEPTED",
        subjectType: "custody_batch",
        subjectId: sha256([...new Set(tokenIds)].sort().join("|")),
        payload: { accepted, acceptance_subject: acceptanceSubject.trim() },
      });
      return { state: "ACCEPTED", root_id: rootId, tokens: accepted, evidence_event: event };
    });
  }

  taskSignal(taskId, signal, note = null) {
    const rootId = this.requireCurrentRoot();
    const normalized = String(signal).toUpperCase();
    const transition = {
      START: [new Set(["CLAIMED"]), "RUNNING"],
      HEARTBEAT: [new Set(["RUNNING"]), "RUNNING"],
      BLOCK: [new Set(["RUNNING"]), "BLOCKED"],
      RESUME: [new Set(["BLOCKED", "PAUSED"]), "RUNNING"],
      PAUSE: [new Set(["RUNNING", "BLOCKED"]), "PAUSED"],
      FAIL: [new Set(["RUNNING", "BLOCKED"]), "FAILED"],
    }[normalized];
    if (!transition)
      throw new Error("signal must be START, HEARTBEAT, BLOCK, RESUME, PAUSE, or FAIL.");
    return this.ledger.transaction(() => {
      const task = this.taskContext(taskId);
      if (!task) throw new Error(`Unknown task '${taskId}'.`);
      if (
        !new Set(["APPROVED", "ACTIVE"]).has(task.workflow_status) ||
        task.wave_status !== "ACTIVE"
      ) {
        throw new Error("The workflow or wave is parked by the owner.");
      }
      if (!new Set(["OPEN", "ACTIVE"]).has(task.lane_status) || Number(task.owner_hold) === 1) {
        throw new Error("The task or lane is under an owner hold.");
      }
      this.assertLiveCustody(taskId, rootId);
      if (!transition[0].has(task.status))
        throw new Error(`Cannot ${normalized} a task in ${task.status}.`);
      const timestamp = nowIso();
      this.ledger.db
        .prepare("UPDATE tasks SET status = ?, heartbeat_at = ?, updated_at = ? WHERE task_id = ?")
        .run(transition[1], timestamp, timestamp, taskId);
      if (normalized === "FAIL") {
        this.ledger.db
          .prepare(
            `UPDATE custody_tokens SET state = 'CONSUMED', released_at = ?
             WHERE task_id = ? AND state = 'ACCEPTED'`,
          )
          .run(timestamp, taskId);
      }
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: `TASK_${normalized}`,
        subjectType: "task",
        subjectId: taskId,
        payload: { from: task.status, to: transition[1], note },
      });
      return { state: transition[1], task_id: taskId, evidence_event: event };
    });
  }

  publish(taskId, payloadInput, kind = "TASK_RESULT") {
    const rootId = this.requireCurrentRoot();
    const { bytes, digest } = asCanonicalBytes(payloadInput, "publication payload");
    return this.ledger.transaction(() => {
      const task = this.taskContext(taskId);
      if (!task) throw new Error(`Unknown task '${taskId}'.`);
      if (task.status !== "RUNNING")
        throw new Error(`Task is ${task.status}; publication requires RUNNING.`);
      if (
        !new Set(["APPROVED", "ACTIVE"]).has(task.workflow_status) ||
        task.wave_status !== "ACTIVE"
      ) {
        throw new Error("The workflow or wave is parked by the owner.");
      }
      if (!new Set(["OPEN", "ACTIVE"]).has(task.lane_status) || Number(task.owner_hold) === 1) {
        throw new Error("The task or lane is under an owner hold.");
      }
      this.assertLiveCustody(taskId, rootId);
      const publicationId = id("pub");
      const timestamp = nowIso();
      this.ledger.db
        .prepare(
          `INSERT INTO publications(
             publication_id, task_id, origin_root, kind, payload_bytes, payload_digest, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(publicationId, taskId, rootId, kind, bytes, digest, timestamp);
      this.ledger.db
        .prepare(
          `UPDATE tasks SET status = 'AWAITING_RECEIPTS', result_publication_id = ?, updated_at = ?
           WHERE task_id = ?`,
        )
        .run(publicationId, timestamp, taskId);
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "PEACH_PUBLISHED",
        subjectType: "publication",
        subjectId: publicationId,
        payload: {
          task_id: taskId,
          payload_digest: digest,
          recipients: ROOTS.filter((root) => root !== rootId),
          semanticOutcomeEstablished: false,
          custodyTransferred: false,
        },
      });
      return {
        state: "PUBLISHED",
        publication_id: publicationId,
        payload_bytes: bytes,
        payload_digest: digest,
        recipients: ROOTS.filter((root) => root !== rootId),
        semanticOutcomeEstablished: false,
        custodyTransferred: false,
        evidence_event: event,
      };
    });
  }

  getPublication(publicationId) {
    this.requireCurrentRoot();
    const publication = this.ledger.row(
      "SELECT * FROM publications WHERE publication_id = ?",
      publicationId,
    );
    if (!publication) throw new Error(`Unknown publication '${publicationId}'.`);
    return {
      publication_id: publication.publication_id,
      task_id: publication.task_id,
      origin_root: publication.origin_root,
      kind: publication.kind,
      payload_bytes: publication.payload_bytes,
      payload_digest: publication.payload_digest,
      semanticOutcomeEstablished: false,
      custodyTransferred: false,
      created_at: publication.created_at,
    };
  }

  peachReceive(publicationId, claimedDigest) {
    const rootId = this.requireCurrentRoot();
    return this.ledger.transaction(() => {
      const publication = this.ledger.row(
        "SELECT * FROM publications WHERE publication_id = ?",
        publicationId,
      );
      if (!publication) throw new Error(`Unknown publication '${publicationId}'.`);
      if (publication.origin_root === rootId)
        throw new Error("Origin root cannot receive its own publication.");
      if (publication.payload_digest !== claimedDigest)
        throw new Error("Claimed digest does not match publication digest.");
      const endpoint = this.ledger.row(
        "SELECT endpoint_subject FROM roots WHERE root_id = ?",
        rootId,
      );
      const receiptId = id("pr");
      const timestamp = nowIso();
      this.ledger.db
        .prepare(
          `INSERT INTO peach_receipts(
             receipt_id, publication_id, origin_root, recipient_root, stage,
             payload_digest, endpoint_subject, created_at
           ) VALUES (?, ?, ?, ?, 'RECEIVED', ?, ?, ?)
           ON CONFLICT(publication_id, recipient_root, stage) DO NOTHING`,
        )
        .run(
          receiptId,
          publicationId,
          publication.origin_root,
          rootId,
          claimedDigest,
          endpoint.endpoint_subject,
          timestamp,
        );
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "PEACH_RECEIVED",
        subjectType: "publication",
        subjectId: publicationId,
        payload: { payload_digest: claimedDigest, endpoint_subject: endpoint.endpoint_subject },
      });
      return {
        state: "RECEIVED",
        publication_id: publicationId,
        payload_digest: claimedDigest,
        next: "Verify exact payload_bytes with aen_peach_verify.",
        evidence_event: event,
      };
    });
  }

  peachVerify(publicationId, payloadBytes) {
    const rootId = this.requireCurrentRoot();
    if (typeof payloadBytes !== "string")
      throw new Error("payload_bytes must be the exact string returned by aen_get_publication.");
    return this.ledger.transaction(() => {
      const publication = this.ledger.row(
        "SELECT * FROM publications WHERE publication_id = ?",
        publicationId,
      );
      if (!publication) throw new Error(`Unknown publication '${publicationId}'.`);
      if (publication.origin_root === rootId)
        throw new Error("Origin root cannot verify its own publication.");
      const received = this.ledger.row(
        `SELECT * FROM peach_receipts
         WHERE publication_id = ? AND recipient_root = ? AND stage = 'RECEIVED'`,
        publicationId,
        rootId,
      );
      if (!received) throw new Error("RECEIVED receipt is required before VERIFIED_ACCEPTED.");
      const digest = sha256(payloadBytes);
      if (payloadBytes !== publication.payload_bytes || digest !== publication.payload_digest) {
        throw new Error("Exact-byte verification failed.");
      }
      const endpoint = this.ledger.row(
        "SELECT endpoint_subject FROM roots WHERE root_id = ?",
        rootId,
      );
      const receiptId = id("pr");
      const timestamp = nowIso();
      this.ledger.db
        .prepare(
          `INSERT INTO peach_receipts(
             receipt_id, publication_id, origin_root, recipient_root, stage,
             payload_digest, endpoint_subject, created_at
           ) VALUES (?, ?, ?, ?, 'VERIFIED_ACCEPTED', ?, ?, ?)
           ON CONFLICT(publication_id, recipient_root, stage) DO NOTHING`,
        )
        .run(
          receiptId,
          publicationId,
          publication.origin_root,
          rootId,
          digest,
          endpoint.endpoint_subject,
          timestamp,
        );
      const receiptCount = this.ledger.row(
        `SELECT COUNT(DISTINCT recipient_root) AS count FROM peach_receipts
         WHERE publication_id = ? AND stage = 'VERIFIED_ACCEPTED'`,
        publicationId,
      );
      const task = publication.task_id
        ? this.ledger.row("SELECT * FROM tasks WHERE task_id = ?", publication.task_id)
        : null;
      let terminal = false;
      if (
        task?.status === "AWAITING_RECEIPTS" &&
        Number(receiptCount.count) >= Number(task.receipt_quorum)
      ) {
        this.finalizeTaskSuccess(task, timestamp);
        terminal = true;
      }
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "PEACH_VERIFIED_ACCEPTED",
        subjectType: "publication",
        subjectId: publicationId,
        payload: {
          payload_digest: digest,
          verified_receipts: Number(receiptCount.count),
          terminal_quorum_reached: terminal,
          semanticOutcomeEstablished: false,
          custodyTransferred: false,
        },
      });
      return {
        state: "VERIFIED_ACCEPTED",
        publication_id: publicationId,
        payload_digest: digest,
        verified_receipts: Number(receiptCount.count),
        task_terminal: terminal,
        semanticOutcomeEstablished: false,
        custodyTransferred: false,
        evidence_event: event,
      };
    });
  }

  finalizeTaskSuccess(task, timestamp) {
    this.ledger.db
      .prepare("UPDATE tasks SET status = 'SUCCEEDED', updated_at = ? WHERE task_id = ?")
      .run(timestamp, task.task_id);
    this.ledger.db
      .prepare(
        `UPDATE custody_tokens SET state = 'CONSUMED', released_at = ?
         WHERE task_id = ? AND state IN ('OFFERED', 'ACCEPTED', 'STALE')`,
      )
      .run(timestamp, task.task_id);
    const laneRemaining = this.ledger.row(
      `SELECT COUNT(*) AS count FROM tasks
       WHERE lane_id = ? AND status NOT IN ('SUCCEEDED', 'CANCELLED', 'DEAD')`,
      task.lane_id,
    );
    if (Number(laneRemaining.count) === 0) {
      this.ledger.db
        .prepare("UPDATE lanes SET status = 'COMPLETE', updated_at = ? WHERE lane_id = ?")
        .run(timestamp, task.lane_id);
    }
    const waveRemaining = this.ledger.row(
      `SELECT COUNT(*) AS count FROM tasks
       WHERE wave_id = ? AND status <> 'SUCCEEDED'`,
      task.wave_id,
    );
    if (Number(waveRemaining.count) === 0) {
      this.ledger.db
        .prepare("UPDATE waves SET status = 'COMPLETED', updated_at = ? WHERE wave_id = ?")
        .run(timestamp, task.wave_id);
    }
    const workflow = this.ledger.row(
      `SELECT wo.workflow_id FROM waves w
       JOIN work_orders wo ON wo.work_order_id = w.work_order_id
       WHERE w.wave_id = ?`,
      task.wave_id,
    );
    this.refreshReadyTasks(workflow.workflow_id, timestamp);
    const openOrders = this.ledger.row(
      `SELECT COUNT(*) AS count FROM work_orders
       WHERE workflow_id = ? AND status <> 'COMPLETED'`,
      workflow.workflow_id,
    );
    if (Number(openOrders.count) === 0) {
      this.ledger.db
        .prepare("UPDATE workflows SET status = 'COMPLETED', updated_at = ? WHERE workflow_id = ?")
        .run(timestamp, workflow.workflow_id);
    } else {
      this.ledger.db
        .prepare("UPDATE workflows SET status = 'ACTIVE', updated_at = ? WHERE workflow_id = ?")
        .run(timestamp, workflow.workflow_id);
    }
  }

  proposeHandshake(peerRoot, endpointSubject, payloadInput) {
    const rootId = this.requireCurrentRoot();
    assertRoot(peerRoot);
    if (peerRoot === rootId) throw new Error("Peer root must differ from caller.");
    const ownRoot = this.ledger.row("SELECT * FROM roots WHERE root_id = ?", rootId);
    if (ownRoot.endpoint_subject !== endpointSubject)
      throw new Error("endpoint_subject does not match current root attestation.");
    const { bytes, digest } = asCanonicalBytes(payloadInput, "handshake payload");
    return this.ledger.transaction(() => {
      const [left, right] = [rootId, peerRoot].sort();
      const epoch = this.ledger.currentEpoch();
      const handshakeId = id("hs");
      const fence = this.ledger.nextFence();
      const validator = thirdRoot(left, right);
      const timestamp = nowIso();
      this.ledger.db
        .prepare(
          `INSERT INTO handshakes(
             handshake_id, epoch_id, pair_key, left_root, right_root, proposer_root,
             validator_root, fence, payload_bytes, payload_digest, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          handshakeId,
          epoch.epoch_id,
          pairKey(left, right),
          left,
          right,
          rootId,
          validator,
          fence,
          bytes,
          digest,
          timestamp,
        );
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "HANDSHAKE_PUBLISHED",
        subjectType: "handshake",
        subjectId: handshakeId,
        payload: {
          pair: pairKey(left, right),
          payload_digest: digest,
          epoch_id: epoch.epoch_id,
          fence,
          validator_root: validator,
        },
      });
      return {
        state: "PUBLISHED",
        handshake_id: handshakeId,
        pair: pairKey(left, right),
        payload_bytes: bytes,
        payload_digest: digest,
        epoch_id: epoch.epoch_id,
        fence,
        independent_validator: validator,
        evidence_event: event,
      };
    });
  }

  ackHandshake(handshakeId, endpointSubject, payloadBytes) {
    const rootId = this.requireCurrentRoot();
    return this.ledger.transaction(() => {
      const handshake = this.handshake(handshakeId);
      if (![handshake.left_root, handshake.right_root].includes(rootId))
        throw new Error("Caller is not a pair endpoint.");
      if (handshake.proposer_root === rootId)
        throw new Error("Proposer cannot ACK its own handshake publication.");
      if (handshake.state !== "PUBLISHED")
        throw new Error(`Handshake is ${handshake.state}, not PUBLISHED.`);
      this.assertExactBytes(handshake, payloadBytes);
      this.assertEndpoint(rootId, endpointSubject);
      const timestamp = nowIso();
      this.ledger.db
        .prepare(
          `INSERT INTO handshake_receipts(
             receipt_id, handshake_id, root_id, kind, own_subject, payload_digest, created_at
           ) VALUES (?, ?, ?, 'ACK', ?, ?, ?)`,
        )
        .run(id("hr"), handshakeId, rootId, endpointSubject, handshake.payload_digest, timestamp);
      this.ledger.db
        .prepare("UPDATE handshakes SET state = 'ACKED' WHERE handshake_id = ?")
        .run(handshakeId);
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "HANDSHAKE_ACKED",
        subjectType: "handshake",
        subjectId: handshakeId,
        payload: {
          pair: handshake.pair_key,
          endpoint_subject: endpointSubject,
          payload_digest: handshake.payload_digest,
        },
      });
      return { state: "ACKED", handshake_id: handshakeId, evidence_event: event };
    });
  }

  handshakeReadback(handshakeId, ownSubject, peerSubject, payloadBytes) {
    const rootId = this.requireCurrentRoot();
    return this.ledger.transaction(() => {
      const handshake = this.handshake(handshakeId);
      if (!["ACKED", "READBACK_READY"].includes(handshake.state)) {
        throw new Error(`Handshake is ${handshake.state}; ACKED is required.`);
      }
      if (![handshake.left_root, handshake.right_root].includes(rootId))
        throw new Error("Caller is not a pair endpoint.");
      const peerRoot = rootId === handshake.left_root ? handshake.right_root : handshake.left_root;
      this.assertEndpoint(rootId, ownSubject);
      this.assertEndpoint(peerRoot, peerSubject);
      this.assertExactBytes(handshake, payloadBytes);
      const timestamp = nowIso();
      this.ledger.db
        .prepare(
          `INSERT INTO handshake_receipts(
             receipt_id, handshake_id, root_id, kind, own_subject, peer_subject,
             payload_digest, created_at
           ) VALUES (?, ?, ?, 'READBACK', ?, ?, ?, ?)
           ON CONFLICT(handshake_id, root_id, kind) DO UPDATE SET
             own_subject = excluded.own_subject,
             peer_subject = excluded.peer_subject,
             payload_digest = excluded.payload_digest,
             created_at = excluded.created_at`,
        )
        .run(
          id("hr"),
          handshakeId,
          rootId,
          ownSubject,
          peerSubject,
          handshake.payload_digest,
          timestamp,
        );
      const count = this.ledger.row(
        "SELECT COUNT(*) AS count FROM handshake_receipts WHERE handshake_id = ? AND kind = 'READBACK'",
        handshakeId,
      );
      if (Number(count.count) === 2) {
        this.ledger.db
          .prepare("UPDATE handshakes SET state = 'READBACK_READY' WHERE handshake_id = ?")
          .run(handshakeId);
      }
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "HANDSHAKE_READBACK",
        subjectType: "handshake",
        subjectId: handshakeId,
        payload: {
          own_subject: ownSubject,
          peer_subject: peerSubject,
          payload_digest: handshake.payload_digest,
          pair_readbacks: Number(count.count),
        },
      });
      return {
        state: Number(count.count) === 2 ? "READBACK_READY" : "READBACK_RECORDED",
        handshake_id: handshakeId,
        pair_readbacks: Number(count.count),
        evidence_event: event,
      };
    });
  }

  validateHandshake(handshakeId, leftSubject, rightSubject, payloadBytes) {
    const rootId = this.requireCurrentRoot();
    return this.ledger.transaction(() => {
      const handshake = this.handshake(handshakeId);
      if (handshake.validator_root !== rootId)
        throw new Error(`Independent validator for this pair is ${handshake.validator_root}.`);
      if (handshake.state !== "READBACK_READY")
        throw new Error(`Handshake is ${handshake.state}, not READBACK_READY.`);
      this.assertEndpoint(handshake.left_root, leftSubject);
      this.assertEndpoint(handshake.right_root, rightSubject);
      this.assertExactBytes(handshake, payloadBytes);
      const readbacks = this.ledger.rows(
        "SELECT * FROM handshake_receipts WHERE handshake_id = ? AND kind = 'READBACK'",
        handshakeId,
      );
      if (readbacks.length !== 2) throw new Error("Both pair-specific readbacks are required.");
      for (const receipt of readbacks) {
        const expectedOwn = receipt.root_id === handshake.left_root ? leftSubject : rightSubject;
        const expectedPeer = receipt.root_id === handshake.left_root ? rightSubject : leftSubject;
        if (
          receipt.own_subject !== expectedOwn ||
          receipt.peer_subject !== expectedPeer ||
          receipt.payload_digest !== handshake.payload_digest
        ) {
          throw new Error(
            "Pair readback subjects or digest do not match the current epoch evidence.",
          );
        }
      }
      const timestamp = nowIso();
      this.ledger.db
        .prepare(
          `INSERT INTO handshake_validations(
             validation_id, handshake_id, validator_root, left_subject, right_subject,
             payload_digest, valid, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        )
        .run(
          id("hv"),
          handshakeId,
          rootId,
          leftSubject,
          rightSubject,
          handshake.payload_digest,
          timestamp,
        );
      this.ledger.db
        .prepare("UPDATE handshakes SET state = 'SEALED', sealed_at = ? WHERE handshake_id = ?")
        .run(timestamp, handshakeId);
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "HANDSHAKE_SEALED",
        subjectType: "handshake",
        subjectId: handshakeId,
        payload: {
          pair: handshake.pair_key,
          validator_root: rootId,
          payload_digest: handshake.payload_digest,
          epoch_id: handshake.epoch_id,
          fence: Number(handshake.fence),
        },
      });
      return {
        state: "SEALED",
        handshake_id: handshakeId,
        pair: handshake.pair_key,
        validator_root: rootId,
        evidence_event: event,
      };
    });
  }

  readinessAttest(gate, evidenceInput) {
    const rootId = this.requireCurrentRoot();
    if (!READINESS_GATES.includes(gate)) throw new Error(`Unknown readiness gate '${gate}'.`);
    const { bytes, digest } = asCanonicalBytes(evidenceInput, "readiness evidence");
    return this.ledger.transaction(() => {
      const epoch = this.ledger.currentEpoch();
      const timestamp = nowIso();
      this.ledger.db
        .prepare(
          `UPDATE readiness_evidence SET state = 'SUPERSEDED'
           WHERE epoch_id = ? AND gate = ? AND root_id = ? AND state IN ('PENDING', 'VALID')`,
        )
        .run(epoch.epoch_id, gate, rootId);
      const evidenceId = id("evidence");
      this.ledger.db
        .prepare(
          `INSERT INTO readiness_evidence(
             evidence_id, epoch_id, gate, root_id, evidence_bytes,
             evidence_digest, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(evidenceId, epoch.epoch_id, gate, rootId, bytes, digest, timestamp);
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "READINESS_ATTESTED",
        subjectType: "readiness_evidence",
        subjectId: evidenceId,
        payload: { gate, evidence_digest: digest, epoch_id: epoch.epoch_id },
      });
      return {
        state: "PENDING_INDEPENDENT_VALIDATION",
        evidence_id: evidenceId,
        gate,
        evidence_bytes: bytes,
        evidence_digest: digest,
        evidence_event: event,
      };
    });
  }

  readinessValidate(evidenceId, evidenceBytes) {
    const rootId = this.requireCurrentRoot();
    if (typeof evidenceBytes !== "string")
      throw new Error("evidence_bytes must be the exact attested byte string.");
    return this.ledger.transaction(() => {
      const evidence = this.ledger.row(
        "SELECT * FROM readiness_evidence WHERE evidence_id = ?",
        evidenceId,
      );
      if (!evidence) throw new Error(`Unknown readiness evidence '${evidenceId}'.`);
      if (evidence.state !== "PENDING")
        throw new Error(`Readiness evidence is ${evidence.state}, not PENDING.`);
      if (evidence.root_id === rootId)
        throw new Error("Readiness evidence requires a different validating root.");
      if (
        evidence.evidence_bytes !== evidenceBytes ||
        sha256(evidenceBytes) !== evidence.evidence_digest
      ) {
        throw new Error("Readiness exact-byte validation failed.");
      }
      const timestamp = nowIso();
      this.ledger.db
        .prepare(
          `UPDATE readiness_evidence
           SET state = 'VALID', validator_root = ?, validated_at = ?
           WHERE evidence_id = ?`,
        )
        .run(rootId, timestamp, evidenceId);
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "READINESS_VALIDATED",
        subjectType: "readiness_evidence",
        subjectId: evidenceId,
        payload: {
          gate: evidence.gate,
          evidence_root: evidence.root_id,
          validator_root: rootId,
          evidence_digest: evidence.evidence_digest,
        },
      });
      return {
        state: "VALID",
        evidence_id: evidenceId,
        validator_root: rootId,
        evidence_event: event,
      };
    });
  }

  ownerRequest(requestType, subjectType, subjectId, payloadInput) {
    const rootId = this.requireCurrentRoot();
    const { bytes, digest } = asCanonicalBytes(payloadInput, "owner request payload");
    return this.ledger.transaction(() => {
      const requestId = id("req");
      const timestamp = nowIso();
      this.ledger.db
        .prepare(
          `INSERT INTO owner_requests(
             request_id, request_type, subject_type, subject_id, requested_by,
             payload_json, payload_digest, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(requestId, requestType, subjectType, subjectId, rootId, bytes, digest, timestamp);
      const event = this.ledger.appendEvent({
        actor: rootId,
        eventType: "OWNER_REQUESTED",
        subjectType,
        subjectId,
        payload: { request_id: requestId, request_type: requestType, payload_digest: digest },
      });
      this.notifyOwner("AEN owner action required", `${requestType}: ${subjectType}/${subjectId}`);
      return {
        state: "PENDING",
        request_id: requestId,
        payload_digest: digest,
        evidence_event: event,
      };
    });
  }

  requestExternalAction(surface, intent, evidenceInput = {}) {
    const rootId = this.requireCurrentRoot();
    if (!EXTERNAL_SURFACES.includes(surface))
      throw new Error(`Unknown external surface '${surface}'.`);
    const payload = {
      surface,
      intent,
      evidence: parseJsonObject(evidenceInput, "external evidence"),
      execution_requested: false,
      execution_performed: false,
    };
    return this.ownerRequest("EXTERNAL_ACTION", "surface", surface, payload);
  }

  setWorkflowState(workflowId, state, reason = null) {
    this.requireOwner();
    const requested = String(state).toUpperCase();
    const normalized = requested === "OPEN" ? "ACTIVE" : requested;
    if (!new Set(["ACTIVE", "PAUSED", "DEAD"]).has(normalized)) {
      throw new Error("Workflow state must be OPEN, ACTIVE, PAUSED, or DEAD.");
    }
    return this.ledger.transaction(() => {
      const workflow = this.ledger.row("SELECT * FROM workflows WHERE workflow_id = ?", workflowId);
      if (!workflow) throw new Error(`Unknown workflow '${workflowId}'.`);
      if (["COMPLETED", "CANCELLED", "DEAD"].includes(workflow.status) && normalized !== "DEAD") {
        throw new Error(
          `Terminal workflow state ${workflow.status} cannot be reopened; create a successor workflow.`,
        );
      }
      const timestamp = nowIso();
      this.ledger.db
        .prepare(
          "UPDATE workflows SET status = ?, status_reason = ?, updated_at = ? WHERE workflow_id = ?",
        )
        .run(normalized, reason, timestamp, workflowId);
      if (normalized === "PAUSED") {
        this.ledger.db
          .prepare(
            "UPDATE work_orders SET status = 'PAUSED', updated_at = ? WHERE workflow_id = ? AND status IN ('APPROVED', 'ACTIVE')",
          )
          .run(timestamp, workflowId);
        this.ledger.db
          .prepare(
            `UPDATE waves SET status = 'PAUSED', updated_at = ?
             WHERE work_order_id IN (SELECT work_order_id FROM work_orders WHERE workflow_id = ?)
               AND status IN ('READY', 'ACTIVE', 'BLOCKED')`,
          )
          .run(timestamp, workflowId);
      } else if (normalized === "ACTIVE") {
        this.ledger.db
          .prepare(
            "UPDATE work_orders SET status = 'ACTIVE', updated_at = ? WHERE workflow_id = ? AND status IN ('APPROVED', 'PAUSED')",
          )
          .run(timestamp, workflowId);
        const orders = this.ledger.rows(
          "SELECT work_order_id FROM work_orders WHERE workflow_id = ? AND status = 'ACTIVE'",
          workflowId,
        );
        for (const order of orders) {
          const wave = this.ledger.row(
            `SELECT wave_id FROM waves WHERE work_order_id = ? AND status NOT IN ('COMPLETED', 'CANCELLED', 'DEAD')
             ORDER BY ordinal LIMIT 1`,
            order.work_order_id,
          );
          if (wave) {
            this.ledger.db
              .prepare("UPDATE waves SET status = 'ACTIVE', updated_at = ? WHERE wave_id = ?")
              .run(timestamp, wave.wave_id);
          }
        }
        this.refreshReadyTasks(workflowId, timestamp);
      } else {
        this.ledger.db
          .prepare("UPDATE work_orders SET status = 'DEAD', updated_at = ? WHERE workflow_id = ?")
          .run(timestamp, workflowId);
        this.ledger.db
          .prepare(
            `UPDATE waves SET status = 'DEAD', updated_at = ?
             WHERE work_order_id IN (SELECT work_order_id FROM work_orders WHERE workflow_id = ?)
               AND status NOT IN ('COMPLETED', 'CANCELLED', 'DEAD')`,
          )
          .run(timestamp, workflowId);
        this.ledger.db
          .prepare(
            `UPDATE lanes SET status = 'DEAD', status_reason = ?, updated_at = ?
             WHERE wave_id IN (
               SELECT wave_id FROM waves WHERE work_order_id IN (
                 SELECT work_order_id FROM work_orders WHERE workflow_id = ?
               )
             ) AND status NOT IN ('COMPLETE', 'DEAD')`,
          )
          .run(reason, timestamp, workflowId);
        this.ledger.db
          .prepare(
            `UPDATE tasks SET status = 'DEAD', owner_hold = 1, status_reason = ?, updated_at = ?
             WHERE wave_id IN (
               SELECT wave_id FROM waves WHERE work_order_id IN (
                 SELECT work_order_id FROM work_orders WHERE workflow_id = ?
               )
             ) AND status NOT IN ('SUCCEEDED', 'FAILED', 'CANCELLED', 'DEAD')`,
          )
          .run(reason, timestamp, workflowId);
        this.ledger.db
          .prepare(
            `UPDATE custody_tokens SET state = 'REVOKED', released_at = ?
             WHERE task_id IN (
               SELECT task_id FROM tasks WHERE wave_id IN (
                 SELECT wave_id FROM waves WHERE work_order_id IN (
                   SELECT work_order_id FROM work_orders WHERE workflow_id = ?
                 )
               )
             ) AND state IN ('OFFERED', 'ACCEPTED', 'STALE')`,
          )
          .run(timestamp, workflowId);
      }
      const ownerSeal = this.ownerSeal("WORKFLOW_STATE_SET", {
        workflow_id: workflowId,
        from: workflow.status,
        to: normalized,
        reason,
        occurred_at: timestamp,
      });
      const event = this.ledger.appendEvent({
        actor: "OWNER",
        eventType: "WORKFLOW_STATE_SET",
        subjectType: "workflow",
        subjectId: workflowId,
        payload: { from: workflow.status, to: normalized, reason, owner_seal: ownerSeal },
      });
      return { state: normalized, workflow_id: workflowId, evidence_event: event };
    });
  }

  setTaskState(taskId, state, reason = null) {
    this.requireOwner();
    const normalized = String(state).toUpperCase();
    if (!new Set(["OPEN", "PAUSED", "DEAD"]).has(normalized)) {
      throw new Error("Task state must be OPEN, PAUSED, or DEAD.");
    }
    return this.ledger.transaction(() => {
      const task = this.taskContext(taskId);
      if (!task) throw new Error(`Unknown task '${taskId}'.`);
      if (
        ["SUCCEEDED", "FAILED", "CANCELLED", "DEAD"].includes(task.status) &&
        normalized !== "DEAD"
      ) {
        throw new Error(
          `Terminal task state ${task.status} cannot be reopened; create a successor task.`,
        );
      }
      const timestamp = nowIso();
      let target = normalized;
      if (normalized === "OPEN") {
        if (
          !new Set(["APPROVED", "ACTIVE"]).has(task.workflow_status) ||
          task.wave_status !== "ACTIVE"
        ) {
          throw new Error("Open the parent workflow/current wave before opening this task.");
        }
        if (!new Set(["OPEN", "ACTIVE"]).has(task.lane_status)) {
          throw new Error("Open the parent lane before opening this task.");
        }
        const accepted = this.ledger.row(
          "SELECT COUNT(*) AS count FROM custody_tokens WHERE task_id = ? AND state = 'ACCEPTED'",
          taskId,
        );
        target = Number(accepted.count) > 0 ? "CLAIMED" : "PROPOSED";
        this.ledger.db
          .prepare(
            "UPDATE tasks SET status = ?, owner_hold = 0, status_reason = ?, updated_at = ? WHERE task_id = ?",
          )
          .run(target, reason, timestamp, taskId);
        this.refreshReadyTasks(task.workflow_id, timestamp);
        target = this.ledger.row("SELECT status FROM tasks WHERE task_id = ?", taskId).status;
      } else {
        target = normalized;
        this.ledger.db
          .prepare(
            "UPDATE tasks SET status = ?, owner_hold = 1, status_reason = ?, updated_at = ? WHERE task_id = ?",
          )
          .run(target, reason, timestamp, taskId);
        if (normalized === "DEAD") {
          this.ledger.db
            .prepare(
              `UPDATE custody_tokens SET state = 'REVOKED', released_at = ?
               WHERE task_id = ? AND state IN ('OFFERED', 'ACCEPTED', 'STALE')`,
            )
            .run(timestamp, taskId);
        }
      }
      const ownerSeal = this.ownerSeal("TASK_STATE_SET", {
        task_id: taskId,
        from: task.status,
        to: target,
        reason,
        occurred_at: timestamp,
      });
      const event = this.ledger.appendEvent({
        actor: "OWNER",
        eventType: "TASK_STATE_SET",
        subjectType: "task",
        subjectId: taskId,
        payload: { from: task.status, to: target, reason, owner_seal: ownerSeal },
      });
      return { state: target, task_id: taskId, evidence_event: event };
    });
  }

  setLaneState(laneId, state, reason = null) {
    this.requireOwner();
    const normalized = String(state).toUpperCase();
    if (!new Set(["OPEN", "ACTIVE", "BLOCKED", "PAUSED", "DEAD", "COMPLETE"]).has(normalized)) {
      throw new Error("Invalid lane state.");
    }
    return this.ledger.transaction(() => {
      const lane = this.ledger.row("SELECT * FROM lanes WHERE lane_id = ?", laneId);
      if (!lane) throw new Error(`Unknown lane '${laneId}'.`);
      const timestamp = nowIso();
      this.ledger.db
        .prepare("UPDATE lanes SET status = ?, status_reason = ?, updated_at = ? WHERE lane_id = ?")
        .run(normalized, reason, timestamp, laneId);
      if (normalized === "DEAD") {
        this.ledger.db
          .prepare(
            `UPDATE tasks SET status = 'DEAD', updated_at = ?
             WHERE lane_id = ? AND status NOT IN ('SUCCEEDED', 'FAILED', 'CANCELLED', 'DEAD')`,
          )
          .run(timestamp, laneId);
        this.ledger.db
          .prepare(
            `UPDATE custody_tokens SET state = 'REVOKED', released_at = ?
             WHERE task_id IN (SELECT task_id FROM tasks WHERE lane_id = ?)
               AND state IN ('OFFERED', 'ACCEPTED', 'STALE')`,
          )
          .run(timestamp, laneId);
      }
      const ownerSeal = this.ownerSeal("LANE_STATE_SET", {
        lane_id: laneId,
        from: lane.status,
        to: normalized,
        reason,
        occurred_at: timestamp,
      });
      const event = this.ledger.appendEvent({
        actor: "OWNER",
        eventType: "LANE_STATE_SET",
        subjectType: "lane",
        subjectId: laneId,
        payload: { from: lane.status, to: normalized, reason, owner_seal: ownerSeal },
      });
      return { state: normalized, lane_id: laneId, evidence_event: event };
    });
  }

  setExternalGate(surface, gate, state, evidenceDigest) {
    this.requireOwner();
    if (!EXTERNAL_SURFACES.includes(surface)) throw new Error("Invalid external surface.");
    if (!EXTERNAL_GATES.includes(gate)) throw new Error("Invalid external gate.");
    const normalized = String(state).toUpperCase();
    if (!new Set(["PARKED", "PENDING", "GREEN", "RED"]).has(normalized))
      throw new Error("Invalid gate state.");
    if (normalized === "GREEN" && !evidenceDigest)
      throw new Error("GREEN requires an evidence digest.");
    const snapshot = this.status();
    if (gate === "E1_TRIAD_CURRENT" && normalized === "GREEN" && snapshot.triad.state !== "GREEN") {
      throw new Error("E1 cannot be GREEN while triad state is NOT_GREEN.");
    }
    if (gate === "E2_LINEAGE_INTACT" && normalized === "GREEN" && !snapshot.ledger.valid) {
      throw new Error("E2 cannot be GREEN while the local ledger chain is invalid.");
    }
    return this.ledger.transaction(() => {
      const timestamp = nowIso();
      this.setGateInternal(surface, gate, normalized, evidenceDigest || null, timestamp);
      const ownerSeal = this.ownerSeal("EXTERNAL_GATE_SET", {
        surface,
        gate,
        state: normalized,
        evidence_digest: evidenceDigest || null,
        occurred_at: timestamp,
      });
      const event = this.ledger.appendEvent({
        actor: "OWNER",
        eventType: "EXTERNAL_GATE_SET",
        subjectType: "external_gate",
        subjectId: `${surface}/${gate}`,
        payload: {
          surface,
          gate,
          state: normalized,
          evidence_digest: evidenceDigest || null,
          owner_seal: ownerSeal,
        },
      });
      return { surface, gate, state: normalized, evidence_event: event };
    });
  }

  setGateInternal(surface, gate, state, evidenceDigest, timestamp) {
    this.ledger.db
      .prepare(
        `UPDATE external_gates SET state = ?, evidence_digest = ?, updated_at = ?
         WHERE surface = ? AND gate = ?`,
      )
      .run(state, evidenceDigest, timestamp, surface, gate);
  }

  prepareAnchor(fromSeq = 1) {
    this.requireOwner();
    const verification = this.ledger.verifyChain();
    if (!verification.valid)
      throw new Error(`Ledger verification failed at ${verification.seq}: ${verification.reason}`);
    return this.ledger.transaction(() => {
      const events = this.ledger.rows(
        "SELECT * FROM ledger_events WHERE seq >= ? ORDER BY seq",
        Number(fromSeq),
      );
      if (!events.length) throw new Error("No ledger events exist in the requested anchor range.");
      const manifest = {
        protocol_version: PROTOCOL_VERSION,
        ledger_mode: "LOCAL_PROVISIONAL",
        cosmos_broadcast_performed: false,
        from_seq: Number(events[0].seq),
        to_seq: Number(events.at(-1).seq),
        head_hash: events.at(-1).event_hash,
        event_hashes: events.map((event) => event.event_hash),
        prepared_at: nowIso(),
      };
      const ownerSeal = this.ownerSeal("ANCHOR_PREPARED", manifest);
      const batchId = id("anchor");
      this.ledger.db
        .prepare(
          `INSERT INTO anchor_outbox(
             batch_id, from_seq, to_seq, head_hash, manifest_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          batchId,
          manifest.from_seq,
          manifest.to_seq,
          manifest.head_hash,
          canonicalJson({ ...manifest, owner_seal: ownerSeal }),
          manifest.prepared_at,
        );
      this.ledger.appendEvent({
        actor: "OWNER",
        eventType: "ANCHOR_PREPARED",
        subjectType: "anchor_batch",
        subjectId: batchId,
        payload: { ...manifest, event_hashes: undefined, owner_seal: ownerSeal },
      });
      return {
        batch_id: batchId,
        state: "PREPARED",
        manifest: { ...manifest, owner_seal: ownerSeal },
      };
    });
  }

  status({ recentEvents = 20 } = {}) {
    const epoch = this.ledger.currentEpoch();
    const at = Date.now();
    const roots = this.ledger.rows("SELECT * FROM roots ORDER BY root_id").map((root) => ({
      root_id: root.root_id,
      status: root.status,
      current_at_audit_time: this.rootIsCurrent(root.root_id, at),
      endpoint_subject: root.endpoint_subject,
      last_attested_at: root.last_attested_at,
      epoch_id: root.current_epoch_id,
    }));
    const pairStatus = PAIRS.map(([left, right]) => {
      const pair = pairKey(left, right);
      const handshake = this.ledger.row(
        `SELECT * FROM handshakes
         WHERE epoch_id = ? AND pair_key = ? AND state = 'SEALED'
         ORDER BY fence DESC LIMIT 1`,
        epoch.epoch_id,
        pair,
      );
      return {
        pair,
        state: handshake ? "SEALED" : "NOT_SEALED",
        handshake_id: handshake?.handshake_id || null,
        validator_root: handshake?.validator_root || thirdRoot(left, right),
        fence: handshake ? Number(handshake.fence) : null,
      };
    });
    const readiness = READINESS_GATES.map((gate) => {
      const rows = this.ledger.rows(
        `SELECT root_id, validator_root, evidence_digest FROM readiness_evidence
         WHERE epoch_id = ? AND gate = ? AND state = 'VALID'`,
        epoch.epoch_id,
        gate,
      );
      const validRoots = new Set(rows.map((row) => row.root_id));
      return {
        gate,
        // R0 is archived. Gate readiness counts the accountable triad only.
        state: TRIAD_ROOTS.every((root) => validRoots.has(root)) ? "GREEN" : "NOT_GREEN",
        roots: rows,
        missing_roots: TRIAD_ROOTS.filter((root) => !validRoots.has(root)),
      };
    });
    const ledger = this.ledger.verifyChain();
    const reasons = [];
    // R0 is archived: still listed in `roots` for the record, not counted here.
    const accountableRoots = roots.filter((root) => TRIAD_ROOTS.includes(root.root_id));
    if (!accountableRoots.every((root) => root.current_at_audit_time))
      reasons.push("Not all roots are currently attested.");
    if (!pairStatus.every((pair) => pair.state === "SEALED"))
      reasons.push("Not all pair-specific handshakes are sealed.");
    if (!readiness.every((gate) => gate.state === "GREEN"))
      reasons.push("W5-W8 are not independently valid for every root.");
    if (!ledger.valid) reasons.push("Local continuity ledger hash chain is invalid.");
    const triadGreen = reasons.length === 0;
    const now = Date.now();
    const custody = this.ledger
      .rows(
        `SELECT ct.*, t.title AS task_title FROM custody_tokens ct
       JOIN tasks t ON t.task_id = ct.task_id
       WHERE ct.state IN ('OFFERED', 'ACCEPTED', 'STALE') ORDER BY ct.fence`,
      )
      .map((token) => ({
        ...token,
        expired_at_audit_time: Boolean(token.expires_at && Date.parse(token.expires_at) < now),
        recovery_required: Boolean(token.expires_at && Date.parse(token.expires_at) < now),
      }));
    const external = Object.fromEntries(
      EXTERNAL_SURFACES.map((surface) => {
        const gates = this.ledger.rows(
          "SELECT gate, state, evidence_digest, updated_at FROM external_gates WHERE surface = ?",
          surface,
        );
        return [
          surface,
          {
            state: triadGreen && gates.every((gate) => gate.state === "GREEN") ? "GREEN" : "PARKED",
            execution_allowed: triadGreen && gates.every((gate) => gate.state === "GREEN"),
            gates,
          },
        ];
      }),
    );
    return {
      protocol_version: PROTOCOL_VERSION,
      database_path: this.ledger.databasePath,
      epoch: { epoch_id: epoch.epoch_id, fence: Number(epoch.fence), status: epoch.status },
      triad: {
        state: triadGreen ? "GREEN" : "NOT_GREEN",
        reasons,
        roots,
        pairs: pairStatus,
        readiness,
      },
      workflows: this.ledger.rows(
        "SELECT workflow_id, title, status, status_reason, proposed_by, updated_at FROM workflows ORDER BY updated_at DESC LIMIT 20",
      ),
      active_tasks: this.ledger.rows(
        `SELECT t.task_id, t.title, t.status, t.status_reason, t.owner_hold,
                t.preferred_root, t.risk, t.critical_path_rank,
                l.lane_id, l.title AS lane_title, w.ordinal AS wave_ordinal
         FROM tasks t JOIN lanes l ON l.lane_id = t.lane_id JOIN waves w ON w.wave_id = t.wave_id
         WHERE t.status NOT IN ('SUCCEEDED', 'FAILED', 'CANCELLED', 'DEAD')
         ORDER BY w.ordinal, t.critical_path_rank DESC, t.created_at`,
      ),
      lanes: this.ledger.rows(
        "SELECT lane_id, title, status, status_reason, updated_at FROM lanes ORDER BY updated_at DESC LIMIT 50",
      ),
      custody,
      pending_owner_requests: this.ledger.rows(
        `SELECT request_id, request_type, subject_type, subject_id, requested_by, created_at
         FROM owner_requests WHERE status = 'PENDING' ORDER BY created_at`,
      ),
      external_surfaces: external,
      chain: this.ledger.row("SELECT * FROM chain_state WHERE singleton = 1"),
      ledger,
      recent_events: this.ledger.rows(
        `SELECT seq, event_id, event_hash, occurred_at, actor, event_type, subject_type, subject_id
         FROM ledger_events ORDER BY seq DESC LIMIT ?`,
        Math.max(0, Math.min(100, Number(recentEvents))),
      ),
    };
  }

  taskContext(taskId) {
    return this.ledger.row(
      `SELECT t.*, l.status AS lane_status, w.status AS wave_status,
              wo.status AS work_order_status, wo.allocation_mode, wo.workflow_id, wo.work_order_id,
              wf.status AS workflow_status
       FROM tasks t
       JOIN lanes l ON l.lane_id = t.lane_id
       JOIN waves w ON w.wave_id = t.wave_id
       JOIN work_orders wo ON wo.work_order_id = w.work_order_id
       JOIN workflows wf ON wf.workflow_id = wo.workflow_id
       WHERE t.task_id = ?`,
      taskId,
    );
  }

  assertLiveCustody(taskId, rootId) {
    const timestamp = nowIso();
    const epoch = this.ledger.currentEpoch();
    const scopeCount = this.ledger.row(
      "SELECT COUNT(*) AS count FROM task_scopes WHERE task_id = ?",
      taskId,
    );
    const live = this.ledger.row(
      `SELECT COUNT(*) AS count FROM custody_tokens
       WHERE task_id = ? AND holder_root = ? AND state = 'ACCEPTED' AND epoch_id = ?
         AND (expires_at IS NULL OR expires_at > ?)`,
      taskId,
      rootId,
      epoch.epoch_id,
      timestamp,
    );
    if (Number(live.count) !== Number(scopeCount.count)) {
      throw new Error(
        "Accepted custody is incomplete, expired, or stale; owner/recovery reconciliation is required.",
      );
    }
  }

  handshake(handshakeId) {
    const handshake = this.ledger.row(
      "SELECT * FROM handshakes WHERE handshake_id = ?",
      handshakeId,
    );
    if (!handshake) throw new Error(`Unknown handshake '${handshakeId}'.`);
    if (handshake.epoch_id !== this.ledger.currentEpoch().epoch_id)
      throw new Error("Handshake belongs to a stale epoch.");
    return handshake;
  }

  assertEndpoint(rootId, endpointSubject) {
    const root = this.ledger.row("SELECT endpoint_subject FROM roots WHERE root_id = ?", rootId);
    if (!root || root.endpoint_subject !== endpointSubject)
      throw new Error(`${rootId} endpoint subject mismatch.`);
  }

  assertExactBytes(record, payloadBytes) {
    if (typeof payloadBytes !== "string") throw new Error("payload_bytes must be an exact string.");
    if (payloadBytes !== record.payload_bytes || sha256(payloadBytes) !== record.payload_digest) {
      throw new Error("Exact-byte verification failed.");
    }
  }

  approvedRequestFor(requestType, subjectId, expectedPayload = {}) {
    const authorizations = this.ledger.rows(
      `SELECT r.*, a.authorization_id FROM owner_requests r
       JOIN owner_authorizations a ON a.request_id = r.request_id AND a.decision = 'APPROVE'
       WHERE r.request_type = ? AND r.subject_id = ? AND r.status = 'APPROVED'
         AND (a.expires_at IS NULL OR a.expires_at > ?)
       ORDER BY a.created_at DESC LIMIT 20`,
      requestType,
      subjectId,
      nowIso(),
    );
    for (const authorization of authorizations) {
      const requestPayload = JSON.parse(authorization.payload_json);
      if (Object.entries(expectedPayload).some(([key, value]) => requestPayload[key] !== value))
        continue;
      const full = this.ledger.row(
        "SELECT * FROM owner_authorizations WHERE authorization_id = ?",
        authorization.authorization_id,
      );
      const publicKey = this.ledger.getMeta("owner_public_key_pem");
      const keyId = this.ledger.getMeta("owner_key_id");
      if (!publicKey || !keyId || full.key_id !== keyId) continue;
      const authorizationPayload = JSON.parse(full.authorization_payload_json);
      if (
        sha256(full.authorization_payload_json) !== full.authorization_digest ||
        authorizationPayload.request_id !== authorization.request_id ||
        authorizationPayload.request_digest !== authorization.payload_digest ||
        authorizationPayload.decision !== "APPROVE" ||
        !OwnerSigner.verify({
          payload_json: full.authorization_payload_json,
          signature_b64: full.signature_b64,
          public_key_pem: publicKey,
        })
      ) {
        continue;
      }
      return authorization;
    }
    return null;
  }

  ownerSeal(action, payload) {
    this.requireOwner();
    const seal = this.ownerSigner.seal({ action, payload });
    this.ledger.setMeta("owner_public_key_pem", seal.public_key_pem);
    this.ledger.setMeta("owner_key_id", seal.key_id);
    return {
      key_id: seal.key_id,
      payload_json: seal.payload_json,
      signature_b64: seal.signature_b64,
    };
  }

  notifyOwner(title, body) {
    if (!process.env.AGENTASTIC_SOCKET_PATH) return;
    import("node:child_process")
      .then(({ spawn }) => {
        const child = spawn(
          "dev",
          ["notify", "--title", title, "--subtitle", "AEN Triad", "--body", body],
          {
            stdio: "ignore",
            detached: true,
          },
        );
        child.unref();
      })
      .catch(() => {});
  }
}
