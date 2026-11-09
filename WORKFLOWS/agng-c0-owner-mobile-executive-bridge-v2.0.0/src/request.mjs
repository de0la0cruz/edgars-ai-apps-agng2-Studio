import { readFile } from "node:fs/promises";
import { randomHex, sha256, utcCompact } from "./canonical.mjs";
import { validateOpenSpec, validateOperationContext, assertContextOperations, assertContextCustody } from "./policy.mjs";
import { parseStrictJson, secretFindings } from "./security.mjs";
import { stageRequest } from "./state.mjs";
import { sendPushover, storePushReceipt } from "./pushover.mjs";
import { DEFAULT_TTL_SECONDS, MAX_TTL_SECONDS, MIN_TTL_SECONDS } from "./constants.mjs";
import { EXTERNAL_EFFECT_CLASSES } from "./constants.mjs";

export async function loadOpenInputs(specPath, contextPath, configuration, now = new Date()) {
  const spec = validateOpenSpec(parseStrictJson(await readFile(specPath, "utf8"), "Open request specification"), configuration);
  const contextBytes = await readFile(contextPath);
  const context = validateOperationContext(parseStrictJson(contextBytes.toString("utf8"), "C0 operation context"), configuration, now);
  assertContextOperations(context, spec);
  assertContextCustody(context, spec, configuration);
  const contentForScan = `${spec.subjectSummary}\n${spec.prepop || ""}\n${spec.exactTarget || ""}`;
  const findings = secretFindings(contentForScan);
  if (findings.length) throw new Error(`REQUEST_CONTENT_SECRET_LIKE:${findings.join(",")}`);
  return { spec, context, contextSha256: sha256(contextBytes) };
}

export async function openRequest({ specPath, contextPath, configuration, ttlSeconds, noPush = false, fetchImpl, now = new Date() }) {
  const { spec, context, contextSha256 } = await loadOpenInputs(specPath, contextPath, configuration, now);
  const ttl = normalizeTtl(ttlSeconds ?? process.env.AGNG_BRIDGE_DEFAULT_TTL_SEC ?? configuration.host.runtime.defaultTtlSeconds ?? DEFAULT_TTL_SECONDS);
  const requestId = `C0-${utcCompact(now)}-${randomHex(16)}`;
  const requestNonce = randomHex(16);
  const openedAtUtc = now.toISOString();
  const expiresAtUtc = new Date(now.getTime() + ttl * 1000).toISOString();
  const isExternal = EXTERNAL_EFFECT_CLASSES.has(spec.effectClass);
  if (isExternal && !/^omd_[0-9a-f]{32}$/.test(configuration.trust?.mobileDelegationId || "")) throw new Error("ACTIVE_OWNER_MOBILE_DELEGATION_REQUIRED");
  const base = {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_REQUEST",
    protocol: configuration.host.protocol,
    requestId,
    requestNonce,
    openedAtUtc,
    expiresAtUtc,
    leadRoot: "C0",
    mode: spec.mode,
    effectClass: spec.effectClass,
    subjectSummary: spec.subjectSummary,
    subjectSha256: spec.subjectSha256 ?? null,
    targetScopeSha256: spec.targetScopeSha256 ?? null,
    targetScope: spec.targetScope ?? null,
    exactTarget: spec.exactTarget ?? null,
    aenRequestId: spec.aenRequestId ?? null,
    gateBundle: spec.gateBundle ?? null,
    gateBundleSha256: spec.gateBundleSha256 ?? null,
    executionPlan: spec.executionPlan ?? null,
    executionPlanSha256: spec.executionPlanSha256 ?? null,
    ownerMobileDelegationId: isExternal ? configuration.trust.mobileDelegationId : null,
    worktreeAbsPath: configuration.host.worktreeAbsPath,
    hostHint: configuration.host.host.computerName,
    agentasticInstanceId: configuration.host.agentastic.instanceId,
    leadTerminalId: configuration.host.agentastic.terminals.C0,
    epochId: configuration.host.aen.expectedEpochId,
    fence: configuration.host.aen.expectedFence,
    allowedRoutes: spec.allowedRoutes,
    suggestedRoute: spec.suggestedRoute,
    policyRoutes: configuration.policy.routesByEffectClass[spec.effectClass],
    priority: spec.priority ?? 0,
    pushSafe: spec.pushSafe ?? false,
    prepop: spec.prepop,
    a1: spec.a1 ?? null,
    operationContext: {
      sha256: contextSha256,
      aenStatusSha256: context.aenStatusSha256,
      authorityEvidenceState: context.authorityEvidenceState,
      observedAtUtc: context.observedAtUtc,
      taskId: context.taskId,
      acceptedTokenIds: context.acceptedCustody.map((token) => token.tokenId),
      authorizedOperations: context.authorizedOperations,
    },
    authoritySemantics: {
      mobileDecisionIsExecutingPredicate: isExternal,
      establishesExactE4OnApprove: isExternal,
      transfersCustody: false,
      authorizesOneShotExternalEffectOnApprove: isExternal,
      c0OriginEstablished: false,
      operationContextAuthorityEstablished: false,
    },
  };
  const request = base;
  const staged = await stageRequest(configuration, request);
  let pushReceipt;
  if (noPush) {
    pushReceipt = {
      schemaVersion: "2.0",
      documentClass: "C0_OWNER_MOBILE_PUSH_RECEIPT",
      state: "PUSH_SKIPPED_DRY_RUN",
      recordedAtUtc: new Date().toISOString(),
      provesDeviceDelivery: false,
      provesHumanReceipt: false,
      provesOwnerApproval: false,
    };
  } else pushReceipt = await sendPushover(request, configuration, { fetchImpl });
  await storePushReceipt(staged.directory, pushReceipt);
  return {
    terminal: "MOBILE_REQUEST_OPENED",
    requestId,
    requestSha256: staged.requestSha256,
    expiresAtUtc,
    pushState: pushReceipt.state,
    externalEffectsAuthorized: false,
    mobileApprovalWillAuthorizeExactEffect: isExternal,
    e4Established: false,
    c0OriginEstablished: false,
  };
}

function normalizeTtl(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < MIN_TTL_SECONDS || number > MAX_TTL_SECONDS) throw new Error(`TTL must be ${MIN_TTL_SECONDS}-${MAX_TTL_SECONDS} seconds.`);
  return number;
}
