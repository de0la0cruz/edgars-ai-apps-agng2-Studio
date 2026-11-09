import { canonicalJson, sha256 } from "./canonical.mjs";
import { decodeBase64urlStrict, parseStrictJson, publicError, secretFindings, safeBodyDigest, validateResponseEnvelope } from "./security.mjs";
import { validateSubmittedDecision } from "./policy.mjs";
import { locateRequest, readCommittedRequest } from "./state.mjs";
import { TERMINALS, EXTERNAL_EFFECT_CLASSES } from "./constants.mjs";
import { commitGatewayDecision, readGatewayDecision } from "./decision.mjs";
import { assertGatewayProcess } from "./trust.mjs";

const GATEWAY_CAPABILITY = Symbol("root-sealed-gateway-capability");

export async function inspectRequest(configuration, requestId, now = new Date()) {
  const located = locateRequest(configuration, requestId);
  if (located.archived) throw new Error("REQUEST_ALREADY_ARCHIVED");
  const { request, digest } = await readCommittedRequest(located.directory, configuration);
  const decision = await readGatewayDecision(configuration, requestId, digest);
  const expired = now.getTime() >= Date.parse(request.expiresAtUtc);
  return {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_INSPECTION",
    protocol: configuration.host.protocol,
    requestId: request.requestId,
    requestSha256: digest,
    requestNonce: request.requestNonce,
    status: decision?.payload.status || (expired ? "EXPIRED_UNCOMMITTED" : "PENDING"),
    serverTimeUtc: now.toISOString(),
    openedAtUtc: request.openedAtUtc,
    expiresAtUtc: request.expiresAtUtc,
    effectClass: request.effectClass,
    subjectSummary: request.subjectSummary,
    subjectSha256: request.subjectSha256,
    targetScope: request.targetScope,
    targetScopeSha256: request.targetScopeSha256,
    gateBundleSha256: request.gateBundleSha256,
    executionPlanSha256: request.executionPlanSha256,
    ownerMobileDelegationId: request.ownerMobileDelegationId,
    exactTarget: request.exactTarget,
    aenRequestId: request.aenRequestId,
    mode: request.mode,
    allowedRoutes: request.allowedRoutes,
    suggestedRoute: request.suggestedRoute,
    prepop: request.mode === "EDIT" ? request.prepop ?? "" : undefined,
    authorityNotice: EXTERNAL_EFFECT_CLASSES.has(request.effectClass)
      ? "APPROVE_CONSUMES_ONE_REQUEST_SCOPED_OWNER_MOBILE_DELEGATION_AND_AUTOMATICALLY_AUTHORIZES_THIS_EXACT_EFFECT"
      : "APPROVE_AUTHORIZES_ONLY_THE_DISPLAYED_LOCAL_OR_ROUTING_ACTION",
    claimedOriginNotice: "CLAIMED_C0_ORIGIN_REQUIRES_SEPARATE_AEN_LEDGER_READBACK_AT_ADMISSION",
    c0OriginEstablished: false,
    statusProjectionAuthoritative: false,
  };
}

export async function submitEncodedResponse(configuration, requestId, encoded, now = new Date(), options = {}) {
  const productionGateway = options.capability === GATEWAY_CAPABILITY;
  const decoded = decodeBase64urlStrict(encoded);
  const envelopeDigest = sha256(decoded.bytes);
  const findings = secretFindings(decoded.text);
  const located = locateRequest(configuration, requestId);
  if (located.archived) return { terminal: "ARCHIVED_REPLAY_REJECTED", requestId, accepted: false };
  const { request, digest: requestDigest } = await readCommittedRequest(located.directory, configuration);
  const existing = await readGatewayDecision(configuration, requestId, requestDigest);
  if (existing) {
    const identical = existing.payload.responseEnvelopeSha256 === envelopeDigest;
    const testOnly = existing.payload.testOnly === true;
    return {
      terminal: identical ? (testOnly ? "TEST_ONLY_NOT_ADMISSIBLE" : existing.payload.terminal) : (productionGateway ? "DIVERGENT_REPLAY_REJECTED" : "TEST_ONLY_DIVERGENT_REPLAY_REJECTED"),
      underlyingTerminal: identical && testOnly ? existing.payload.terminal : undefined,
      requestId,
      accepted: identical && !testOnly && existing.payload.status === "APPROVED",
      decisionCommitted: identical,
      mobilePredicateAccepted: identical && !testOnly && existing.payload.status === "APPROVED",
      idempotentReplay: identical,
      decisionSha256: identical ? existing.digest : undefined,
    };
  }
  if (now.getTime() >= Date.parse(request.expiresAtUtc)) {
    return commitResult(configuration, request, requestDigest, {
      status: "EXPIRED", terminal: TERMINALS.EXPIRED, responseEnvelopeSha256: envelopeDigest,
      reasonCodes: ["SERVER_DEADLINE_REACHED"],
    }, now, options);
  }
  if (findings.length) return commitQuarantine(configuration, request, requestDigest, envelopeDigest, findings, now, options);

  let envelope;
  let canonicalRoute;
  try {
    envelope = validateResponseEnvelope(parseStrictJson(decoded.text, "Response envelope"));
    ({ canonicalRoute } = validateSubmittedDecision({ ...request, requestSha256: requestDigest }, envelope));
  } catch (error) {
    return commitQuarantine(configuration, request, requestDigest, envelopeDigest, [policyReason(error)], now, options);
  }
  return commitResult(configuration, request, requestDigest, {
    status: envelope.status,
    terminal: TERMINALS[envelope.status],
    route: envelope.route,
    canonicalRoute,
    responseEnvelopeSha256: envelopeDigest,
    responseCanonicalSha256: sha256(canonicalJson(envelope)),
    response: envelope,
    ...safeBodyDigest(envelope.body),
  }, now, options);
}

async function commitQuarantine(configuration, request, requestDigest, envelopeDigest, reasonCodes, now, options) {
  return commitResult(configuration, request, requestDigest, {
    status: "QUARANTINED",
    terminal: TERMINALS.QUARANTINED,
    responseEnvelopeSha256: envelopeDigest,
    reasonCodes: [...new Set(reasonCodes)].sort(),
    rawResponseStored: false,
  }, now, options);
}

async function commitResult(configuration, request, requestDigest, data, now, options) {
  const testOnly = options.capability !== GATEWAY_CAPABILITY;
  const executiveApproval = !testOnly && data.status === "APPROVED" && EXTERNAL_EFFECT_CLASSES.has(request.effectClass);
  const payload = {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_SIGNED_DECISION_PAYLOAD",
    protocol: configuration.host.protocol,
    requestId: request.requestId,
    requestSha256: requestDigest,
    requestSnapshot: request,
    requestSnapshotSha256: requestDigest,
    requestNonce: request.requestNonce,
    policySha256: configuration.trust.policySha256,
    serverCommittedAtUtc: now.toISOString(),
    serverDeadlineUtc: request.expiresAtUtc,
    testOnly,
    ...data,
    ownerMobileDecisionAuthenticated: !testOnly,
    executingPredicate: executiveApproval,
    ownerMobileDelegationId: request.ownerMobileDelegationId,
    e4Established: executiveApproval,
    oneShotExecutionAuthorized: executiveApproval,
    automaticDispatchRequired: executiveApproval,
    custodyTransferred: false,
    externalEffectAuthorized: executiveApproval,
    semanticOutcomeEstablished: false,
  };
  const committed = await commitGatewayDecision(configuration, payload, options);
  return {
    terminal: testOnly ? "TEST_ONLY_NOT_ADMISSIBLE" : committed.payload.terminal,
    underlyingTerminal: testOnly ? committed.payload.terminal : undefined,
    requestId: request.requestId,
    accepted: !testOnly && committed.payload.status === "APPROVED",
    decisionCommitted: true,
    mobilePredicateAccepted: !testOnly && committed.payload.status === "APPROVED",
    idempotentReplay: committed.idempotentReplay,
    decisionSha256: committed.digest,
  };
}

function policyReason(error) {
  const text = publicError(error).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `POLICY_${text.slice(0, 100) || "REJECTED"}`;
}

export async function expirePendingRequest(configuration, requestId, now = new Date(), options = {}) {
  const located = locateRequest(configuration, requestId);
  if (located.archived) return { terminal: "ALREADY_ARCHIVED", requestId };
  const { request, digest } = await readCommittedRequest(located.directory, configuration);
  if (now.getTime() < Date.parse(request.expiresAtUtc)) return { terminal: "NOT_EXPIRED", requestId };
  const existing = await readGatewayDecision(configuration, requestId, digest);
  if (existing) return { terminal: existing.payload.terminal, requestId, accepted: !existing.payload.testOnly && existing.payload.status === "APPROVED", decisionCommitted: true, mobilePredicateAccepted: !existing.payload.testOnly && existing.payload.status === "APPROVED" };
  return commitResult(configuration, request, digest, {
    status: "EXPIRED", terminal: TERMINALS.EXPIRED, responseEnvelopeSha256: null,
    reasonCodes: ["SERVER_DEADLINE_REACHED"],
  }, now, options);
}

export async function runForcedGateway(configuration, originalCommand, now = new Date(), options = {}) {
  assertGatewayProcess(configuration, configuration.trust, options);
  if (typeof originalCommand !== "string" || originalCommand.length > 24000 || /[\r\n\0]/.test(originalCommand)) throw new Error("SSH_COMMAND_REJECTED");
  const inspect = /^inspect (C0-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{32})$/.exec(originalCommand);
  if (inspect) return inspectRequest(configuration, inspect[1], now);
  const submit = /^submit (C0-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{32}) ([A-Za-z0-9_-]+)$/.exec(originalCommand);
  if (submit) return submitEncodedResponse(configuration, submit[1], submit[2], now, { ...options, capability: options.testMode ? undefined : GATEWAY_CAPABILITY });
  throw new Error("SSH_COMMAND_REJECTED");
}
