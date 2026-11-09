import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, publishNoClobber, sha256, sha256Json } from "./canonical.mjs";
import { parseStrictJson } from "./security.mjs";
import { assertAdmissionContext, validateOperationContext } from "./policy.mjs";
import { archiveRequest, locateRequest, readCommittedRequest } from "./state.mjs";
import { appendAgentasticPointer, buildHandoff, publishHandoff, routeTargets } from "./handoff.mjs";
import { readGatewayDecision } from "./decision.mjs";
import { EXTERNAL_EFFECT_CLASSES } from "./constants.mjs";

export async function admitRequest({ configuration, requestId, contextPath, notifyAgentastic = true, now = new Date() }) {
  const contextBytes = await readFile(contextPath);
  const context = validateOperationContext(parseStrictJson(contextBytes.toString("utf8"), "C0 admission context"), configuration, now);
  const contextSha256 = sha256(contextBytes);
  let located = locateRequest(configuration, requestId);
  const { request, digest: requestSha256 } = await readCommittedRequest(located.directory, configuration);
  if (request.operationContext.taskId !== context.taskId) throw new Error("ADMISSION_TASK_CHANGED");
  const trusted = await readGatewayDecision(configuration, requestId, requestSha256);
  if (!trusted) throw new Error("SIGNED_GATEWAY_DECISION_UNAVAILABLE");
  const payload = trusted.payload;
  if (payload.testOnly) throw new Error("TEST_ONLY_DECISION_NOT_ADMISSIBLE");
  if (EXTERNAL_EFFECT_CLASSES.has(request.effectClass)) {
    throw new Error("EXTERNAL_DECISION_REQUIRES_SEALED_EXECUTIVE_BROKER");
  }
  const response = payload.response || null;
  const route = payload.canonicalRoute || "ROUTE:C0";
  assertAdmissionContext(context, payload.status === "APPROVED" ? route : "ROUTE:C0", configuration);

  const responseSha256 = response ? sha256(canonicalJson(response)) : null;
  const shouldRoute = response && response.status === "APPROVED";
  const targets = shouldRoute ? routeTargets(route) : [];
  const handoffs = [];
  for (const target of targets) {
    const handoff = buildHandoff({
      request, requestSha256, response, responseSha256, decisionPayload: payload,
      signedDecision: trusted.decision, signedDecisionSha256: trusted.digest,
      rootTrustSha256: configuration.trust.sha256,
      admissionContextSha256: contextSha256, target,
    });
    handoffs.push(await publishHandoff(configuration, target, handoff));
  }

  const admission = {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_ADMISSION_RECEIPT",
    requestId,
    terminal: payload.terminal,
    responseStatus: payload.status,
    canonicalRoute: payload.canonicalRoute ?? null,
    requestSha256,
    responseSha256,
    signedDecisionSha256: trusted.digest,
    rootTrustSha256: configuration.trust.sha256,
    admissionContextSha256: contextSha256,
    handoffs: handoffs.map(({ target, directory, sha256: digest }) => ({ target, directory, sha256: digest })),
    routedWorkAuthorized: false,
    externalEffectsAuthorized: false,
    e4Established: false,
    custodyTransferred: false,
    semanticOutcomeEstablished: false,
    recordedAtUtc: payload.serverCommittedAtUtc,
  };
  const archived = await archiveRequest(configuration, requestId);
  located = { directory: archived, archived: true };
  await publishOrVerify(resolve(archived, "signed-decision.v2.json"), canonicalJson(trusted.decision));
  await publishOrVerify(resolve(archived, "admit.v2.json"), canonicalJson(admission));
  await publishOrVerify(resolve(archived, "admit.commit.json"), canonicalJson({
    documentClass: "C0_OWNER_MOBILE_ADMIT_COMMIT", requestId,
    admissionSha256: sha256Json(admission), signedDecisionSha256: trusted.digest,
    committedAtUtc: payload.serverCommittedAtUtc,
  }));

  const agentastic = [];
  if (notifyAgentastic) for (const handoff of handoffs) agentastic.push(await appendAgentasticPointer(configuration, handoff, handoff.target));
  const completion = {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_HANDOFF_COMPLETION",
    requestId,
    terminal: payload.terminal,
    archiveDirectory: archived,
    handoffs: admission.handoffs,
    // Projection creation is idempotent, but the first writer reports
    // idempotent=false and a replay reports true.  Persist only stable pointer
    // identity so a completed admission can be replay-verified byte-for-byte.
    agentasticPointers: agentastic.map(({ target, inbox }) => ({ target, inbox })),
    next: ({
      APPROVED: "ROOT_REREADS_FRESH_CUSTODY_AND_GATES_BEFORE_ANY_ACTION",
      DENIED: "STOP_NO_ACTION",
      MODIFIED: "SEAL_NEW_CANDIDATE_AND_OPEN_NEW_REQUEST_ID",
      NEED_INFO: "OPEN_SUCCESSOR_REQUEST_ID",
      EXPIRED: "STOP_EXPIRED_NO_ACTION",
      QUARANTINED: "STOP_QUARANTINED_NO_ACTION",
    })[payload.status] || "STOP_TYPED_NON_SUCCESS",
    externalEffectsAuthorized: false,
    e4Established: false,
    custodyTransferred: false,
    semanticOutcomeEstablished: false,
    completedAtUtc: payload.serverCommittedAtUtc,
  };
  await publishOrVerify(resolve(archived, "handoff-completion.v2.json"), canonicalJson(completion));
  return completion;
}

async function publishOrVerify(path, bytes) {
  if (!existsSync(path)) return publishNoClobber(path, bytes);
  const existing = await readFile(path);
  if (sha256(existing) !== sha256(bytes)) throw new Error("ADMISSION_REPLAY_CONFLICT");
}
