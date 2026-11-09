import {
  AEN_REQUEST_ID_RE,
  EFFECT_CLASSES,
  EXTERNAL_EFFECT_CLASSES,
  FORMAL_REQUEST_REQUIRED_CLASSES,
  LOCAL_EMPTY_ROUTE_CLASSES,
  MAX_SUMMARY_BYTES,
  ROUTES,
  SHA256_RE,
  TERMINAL_ID_RE,
  REQUEST_ID_RE,
  MAX_TTL_SECONDS,
} from "./constants.mjs";
import { assertExactKeys, assertSafeDisplayText, assertSafeMultilineText, isIsoUtc } from "./security.mjs";
import { resolve } from "node:path";
import { canonicalJson, sha256 } from "./canonical.mjs";

export function validateOpenSpec(spec, configuration) {
  assertExactKeys(
    spec,
    ["schemaVersion", "documentClass", "mode", "effectClass", "subjectSummary", "allowedRoutes", "suggestedRoute"],
    ["subjectSha256", "aenRequestId", "priority", "pushSafe", "prepop", "a1", "targetScope", "targetScopeSha256", "exactTarget"],
    "Open request specification",
  );
  if (spec.schemaVersion !== "1.1" || spec.documentClass !== "C0_OWNER_MOBILE_OPEN_SPEC") throw new Error("Open request identity is invalid.");
  if (!["BINARY", "EDIT"].includes(spec.mode)) throw new Error("Open request mode is invalid.");
  if (!EFFECT_CLASSES.includes(spec.effectClass)) throw new Error("Open request effectClass is invalid or auto-loop excluded.");
  assertSafeDisplayText(spec.subjectSummary, "subjectSummary", MAX_SUMMARY_BYTES);
  if (!Array.isArray(spec.allowedRoutes) || spec.allowedRoutes.length === 0 || new Set(spec.allowedRoutes).size !== spec.allowedRoutes.length) {
    throw new Error("allowedRoutes must be a non-empty unique array.");
  }
  const policyRoutes = configuration.policy.routesByEffectClass[spec.effectClass];
  for (const route of spec.allowedRoutes) {
    if (!ROUTES.includes(route) || !policyRoutes.includes(route)) throw new Error(`Route '${route}' is not admitted for ${spec.effectClass}.`);
  }
  if (!spec.allowedRoutes.includes(spec.suggestedRoute)) throw new Error("suggestedRoute must be present in allowedRoutes.");
  if (EXTERNAL_EFFECT_CLASSES.has(spec.effectClass)) {
    if (!SHA256_RE.test(spec.subjectSha256 || "")) throw new Error("External requests require subjectSha256.");
    if (!SHA256_RE.test(spec.targetScopeSha256 || "")) throw new Error("External requests require targetScopeSha256.");
    assertSafeDisplayText(spec.exactTarget, "exactTarget", 256);
    validateTargetScope(spec.targetScope, spec);
  }
  if (FORMAL_REQUEST_REQUIRED_CLASSES.has(spec.effectClass) && !AEN_REQUEST_ID_RE.test(spec.aenRequestId || "")) {
    throw new Error(`${spec.effectClass} requires an existing exact aenRequestId.`);
  }
  if (spec.aenRequestId !== undefined && !AEN_REQUEST_ID_RE.test(spec.aenRequestId)) throw new Error("aenRequestId is malformed.");
  if (![0, 1].includes(spec.priority ?? 0)) throw new Error("Only Pushover priority 0 or 1 is supported; priority 2 is disabled.");
  if (spec.pushSafe !== undefined && typeof spec.pushSafe !== "boolean") throw new Error("pushSafe must be boolean.");
  if (spec.prepop !== undefined) assertSafeMultilineText(spec.prepop, "prepop", 4096);
  const routesA1 = spec.allowedRoutes.some((route) => route === "ROUTE:A1" || route === "ROUTE:A0,A1");
  if (spec.effectClass === "A1_UI_PEN_REQUEST" || routesA1) validateA1Binding(spec.a1, configuration);
  if (spec.a1 !== undefined && spec.effectClass !== "A1_UI_PEN_REQUEST" && spec.effectClass !== "OWNER_TEXT_EDIT") {
    throw new Error("A1 binding is forbidden for this effect class.");
  }
  return spec;
}

function validateA1Binding(a1, configuration) {
  if (!a1 || typeof a1 !== "object" || Array.isArray(a1)) throw new Error("A1 exact pen binding is required for every route to A1.");
  assertExactKeys(a1, ["eligible", "terminalId", "accountableRoot", "dispatcher", "workOrderId", "leaseId", "fence", "allowedPaths", "allowedPathsSha256"], [], "A1 binding");
  if (a1.eligible !== true) throw new Error("A1 must be explicitly eligible.");
  if (!TERMINAL_ID_RE.test(a1.terminalId) || a1.terminalId !== configuration.host.agentastic.terminals.A1) throw new Error("A1 terminal binding mismatch.");
  if (a1.accountableRoot !== "A0" || a1.dispatcher !== "G0") throw new Error("A1 accountability/dispatcher binding mismatch.");
  assertSafeDisplayText(a1.workOrderId, "A1 workOrderId", 128);
  assertSafeDisplayText(a1.leaseId, "A1 leaseId", 128);
  if (!Number.isInteger(a1.fence) || a1.fence < 1) throw new Error("A1 work-order lease binding is invalid.");
  if (!Array.isArray(a1.allowedPaths) || a1.allowedPaths.length === 0 || new Set(a1.allowedPaths).size !== a1.allowedPaths.length || !SHA256_RE.test(a1.allowedPathsSha256)) throw new Error("A1 exact allowed-path manifest is required.");
  for (const path of a1.allowedPaths) {
    if (typeof path !== "string" || path.startsWith("/") || path.includes("..") || path.includes("//") || path.includes("/./") || /[\r\n]/.test(path) || !/^apps\/web\/[A-Za-z0-9._/-]+$/.test(path)) throw new Error("A1 allowed path escapes the ordinary UI source pen.");
  }
  if (sha256(canonicalJson(a1.allowedPaths)) !== a1.allowedPathsSha256) throw new Error("A1 allowedPathsSha256 does not bind the exact path manifest.");
}

function validateTargetScope(scope, spec) {
  assertExactKeys(scope, ["surface", "operation", "environment", "exactTarget", "artifactSha256", "idempotencyKey", "resourceRevision"], [], "External target scope");
  const expected = {
    AEN_EXTERNAL_REQUEST: ["AEN_COSMOS", "EXTERNAL_ACTION"],
    AEN_SIGN_REQUEST: ["AEN_COSMOS", "SIGN"],
    AEN_BROADCAST_REQUEST: ["AEN_COSMOS", "BROADCAST"],
    NETLIFY_PREVIEW_REQUEST: ["NETLIFY", "PREVIEW"],
    NETLIFY_PROD_REQUEST: ["NETLIFY", "PROD_DEPLOY"],
    SUPABASE_MUTATION_REQUEST: ["SUPABASE", "CONTROL_EFFECT"],
  }[spec.effectClass];
  if (!expected || scope.surface !== expected[0] || scope.operation !== expected[1]) throw new Error("External target scope surface/operation mismatch.");
  const allowedEnvironments = {
    AEN_EXTERNAL_REQUEST: ["LOCAL", "STAGING", "PRODUCTION"],
    AEN_SIGN_REQUEST: ["PRODUCTION"],
    AEN_BROADCAST_REQUEST: ["PRODUCTION"],
    NETLIFY_PREVIEW_REQUEST: ["PREVIEW"],
    NETLIFY_PROD_REQUEST: ["PRODUCTION"],
    SUPABASE_MUTATION_REQUEST: ["STAGING", "PRODUCTION"],
  }[spec.effectClass] || [];
  if (!allowedEnvironments.includes(scope.environment)) throw new Error("External target scope environment is forbidden for this effect class.");
  if (!/^idem_[0-9a-f]{32}$/.test(scope.idempotencyKey) || typeof scope.resourceRevision !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(scope.resourceRevision)) throw new Error("External target scope idempotency/revision binding is invalid.");
  if (scope.exactTarget !== spec.exactTarget || !SHA256_RE.test(scope.artifactSha256) || scope.artifactSha256 !== spec.subjectSha256) {
    throw new Error("External target scope is not bound to the exact target and subject bytes.");
  }
  if (sha256(canonicalJson(scope)) !== spec.targetScopeSha256) throw new Error("targetScopeSha256 does not bind the targetScope object.");
}

export function validateOperationContext(context, configuration, now = new Date()) {
  assertExactKeys(
    context,
    ["schemaVersion", "documentClass", "rootId", "endpointSubject", "observedAtUtc", "epochId", "fence", "aenStatusSha256", "authorityEvidenceState", "taskId", "acceptedCustody", "authorizedOperations"],
    ["notes"],
    "C0 operation context",
  );
  if (context.schemaVersion !== "1.1" || context.documentClass !== "AEN_C0_OPERATION_CONTEXT") throw new Error("Operation context identity is invalid.");
  if (context.rootId !== "C0") throw new Error("Operation context root must be C0.");
  const expectedSubject = `agentastic://${configuration.host.agentastic.instanceId}/${configuration.host.agentastic.terminals.C0}/C0`;
  if (context.endpointSubject !== expectedSubject) throw new Error("Operation context endpoint subject mismatch.");
  if (!isIsoUtc(context.observedAtUtc)) throw new Error("Operation context timestamp is invalid.");
  const ageSeconds = (now.getTime() - Date.parse(context.observedAtUtc)) / 1000;
  if (ageSeconds < -30 || ageSeconds > configuration.host.runtime.contextFreshnessSeconds) throw new Error("OPERATION_CONTEXT_STALE");
  if (context.epochId !== configuration.host.aen.expectedEpochId || context.fence !== configuration.host.aen.expectedFence) throw new Error("HOST_BINDING_STALE");
  if (!SHA256_RE.test(context.aenStatusSha256)) throw new Error("Operation context aenStatusSha256 is invalid.");
  if (context.authorityEvidenceState !== "CLAIMED_NOT_ESTABLISHED_REQUIRES_AEN_MCP_READBACK") throw new Error("Operation context must disclose that standalone C0 authority is not established.");
  if (typeof context.taskId !== "string" || context.taskId.length < 3) throw new Error("Operation context taskId is invalid.");
  if (!Array.isArray(context.acceptedCustody) || context.acceptedCustody.length === 0) throw new Error("Accepted custody evidence is required.");
  const tokenIds = new Set();
  const tokenScopes = new Set();
  for (const token of context.acceptedCustody) {
    assertExactKeys(token, ["tokenId", "taskId", "holderRoot", "resource", "mode", "epochId", "fence", "state", "expiresAtUtc"], [], "Custody token evidence");
    if (!/^ct_[0-9a-f]{32}$/.test(token.tokenId) || token.taskId !== context.taskId || token.holderRoot !== "C0" || token.epochId !== context.epochId || token.state !== "ACCEPTED" || !["WRITE", "EXECUTE", "CONTROL"].includes(token.mode) || !Number.isInteger(token.fence) || token.fence < 1 || !isIsoUtc(token.expiresAtUtc) || Date.parse(token.expiresAtUtc) <= now.getTime()) throw new Error("Custody token evidence is not current, exact, and effect-capable.");
    const scope = `${token.mode}:${token.resource}`;
    if (tokenIds.has(token.tokenId) || tokenScopes.has(scope)) throw new Error("Custody token evidence contains a duplicate token or scope.");
    tokenIds.add(token.tokenId); tokenScopes.add(scope);
  }
  if (!Array.isArray(context.authorizedOperations) || !context.authorizedOperations.includes("OPEN_MOBILE_REQUEST")) throw new Error("Operation context lacks OPEN_MOBILE_REQUEST.");
  return context;
}

export function requiredOperationsForSpec(spec) {
  return ["OPEN_MOBILE_REQUEST", "WRITE_BRIDGE_STATE", "PUSH_NOTIFICATION"];
}

export function assertContextOperations(context, spec) {
  for (const operation of requiredOperationsForSpec(spec)) {
    if (!context.authorizedOperations.includes(operation)) throw new Error(`Operation context lacks ${operation}.`);
  }
}

export function assertContextCustody(context, spec, configuration) {
  for (const required of requiredCustodyForSpec(spec, configuration)) {
    const present = context.acceptedCustody.some((token) => token.resource === required.resource && (token.mode === required.mode || token.mode === "CONTROL"));
    if (!present) throw new Error(`Operation context lacks accepted custody for ${required.mode} ${required.resource}.`);
  }
}

export function assertAdmissionContext(context, route, configuration) {
  for (const operation of ["ADMIT_MOBILE_RESPONSE", "WRITE_BRIDGE_STATE"]) {
    if (!context.authorizedOperations.includes(operation)) throw new Error(`Admission context lacks ${operation}.`);
  }
  const required = [{ resource: `fs:${configuration.paths.runtimeRoot}`, mode: "WRITE", operation: null }];
  const add = (target, resource) => required.push({ resource, mode: "WRITE", operation: `WRITE_INBOX:${target}` });
  const targets = route === "ROUTE:TRIAD" || route === "ROUTE:A0,G0" ? ["A0", "G0"]
    : route === "ROUTE:A0,A1" ? ["A0", "A1"]
      : /^ROUTE:(A0|G0|A1)$/.test(route || "") ? [route.slice(6)] : [];
  for (const target of targets) {
    if (!context.authorizedOperations.includes(`WRITE_INBOX:${target}`)) throw new Error(`Admission context lacks WRITE_INBOX:${target}.`);
    if (target === "A1") {
      add(target, `fs:${resolve(configuration.paths.runtimeRoot, "outbox/a1")}`);
      add(target, `fs:${resolve(configuration.paths.worktree, configuration.host.agentasticInboxes.A1)}`);
    } else {
      add(target, `fs:${resolve(configuration.paths.worktree, configuration.host.inboxes[target])}`);
      add(target, `fs:${resolve(configuration.paths.worktree, configuration.host.agentasticInboxes[target])}`);
    }
  }
  for (const item of required) {
    const present = context.acceptedCustody.some((token) => token.resource === item.resource && (token.mode === item.mode || token.mode === "CONTROL"));
    if (!present) throw new Error(`Admission context lacks accepted custody for ${item.mode} ${item.resource}.`);
  }
}

export function requiredCustodyForSpec(spec, configuration) {
  if (!configuration) return [];
  const required = [
    { resource: `fs:${configuration.paths.runtimeRoot}`, mode: "WRITE" },
    ...(configuration.trust ? [{ resource: `fs:${configuration.trust.requestSpool}`, mode: "WRITE" }] : []),
    { resource: "service:pushover", mode: "EXECUTE" },
  ];
  return [...new Map(required.map((entry) => [`${entry.mode}:${entry.resource}`, entry])).values()];
}

export function validateSubmittedDecision(request, envelope) {
  if (envelope.requestId !== request.requestId || envelope.requestSha256 !== request.requestSha256 || envelope.requestNonce !== request.requestNonce) {
    throw new Error("Response envelope is not bound to the inspected request.");
  }
  if (["DENIED", "NEED_INFO"].includes(envelope.status)) {
    if (envelope.route !== "") throw new Error(`${envelope.status} must not route work.`);
    return { canonicalRoute: "ROUTE:C0" };
  }
  if (envelope.status === "MODIFIED" && envelope.route === "") return { canonicalRoute: "ROUTE:C0" };
  if (!request.allowedRoutes.includes(envelope.route)) throw new Error("Response route is outside allowedRoutes.");
  const legal = request.policyRoutes.includes(envelope.route);
  if (!legal) throw new Error("Response route is forbidden for the effect class.");
  if (envelope.route === "" && !LOCAL_EMPTY_ROUTE_CLASSES.has(request.effectClass)) throw new Error("Empty route is forbidden for this effect class.");
  if (envelope.status === "APPROVED" && envelope.route === "ROUTE:A0,G0" && !/(?:^|\s)PARALLEL(?:\s|$)/.test(envelope.body)) {
    throw new Error("ROUTE:A0,G0 requires the standalone token PARALLEL.");
  }
  if (request.effectClass === "A1_UI_PEN_REQUEST" && !["ROUTE:A1", "ROUTE:A0,A1", "ROUTE:A0", "ROUTE:C0"].includes(envelope.route)) {
    throw new Error("A1 UI request was routed to an unauthorized sink.");
  }
  if (request.effectClass.startsWith("AEN_") || request.effectClass.startsWith("NETLIFY_") || request.effectClass.startsWith("SUPABASE_")) {
    if (envelope.route.includes("A1")) throw new Error("Provider/effect requests cannot be routed to A1.");
  }
  return { canonicalRoute: envelope.route === "" ? "ROUTE:C0" : envelope.route };
}

export function validateCommittedRequest(request, directoryRequestId, configuration) {
  assertExactKeys(request, [
    "schemaVersion", "documentClass", "protocol", "requestId", "requestNonce", "openedAtUtc", "expiresAtUtc", "leadRoot",
    "mode", "effectClass", "subjectSummary", "subjectSha256", "targetScope", "targetScopeSha256", "exactTarget", "aenRequestId",
    "worktreeAbsPath", "hostHint", "agentasticInstanceId", "leadTerminalId", "epochId", "fence", "allowedRoutes", "suggestedRoute",
    "policyRoutes", "priority", "pushSafe", "a1", "operationContext", "authoritySemantics",
  ], ["prepop"], "Committed request");
  if (request.schemaVersion !== "1.1" || request.documentClass !== "C0_OWNER_MOBILE_REQUEST" || request.protocol !== configuration.host.protocol) throw new Error("COMMITTED_REQUEST_IDENTITY_MISMATCH");
  if (!REQUEST_ID_RE.test(request.requestId) || request.requestId !== directoryRequestId || !/^[0-9a-f]{32}$/.test(request.requestNonce)) throw new Error("COMMITTED_REQUEST_PATH_BINDING_MISMATCH");
  if (!isIsoUtc(request.openedAtUtc) || !isIsoUtc(request.expiresAtUtc) || Date.parse(request.expiresAtUtc) <= Date.parse(request.openedAtUtc) || Date.parse(request.expiresAtUtc) - Date.parse(request.openedAtUtc) > MAX_TTL_SECONDS * 1000) throw new Error("COMMITTED_REQUEST_TIME_BINDING_INVALID");
  if (request.leadRoot !== "C0" || request.worktreeAbsPath !== configuration.host.worktreeAbsPath || request.hostHint !== configuration.host.host.computerName || request.agentasticInstanceId !== configuration.host.agentastic.instanceId || request.leadTerminalId !== configuration.host.agentastic.terminals.C0 || request.epochId !== configuration.host.aen.expectedEpochId || request.fence !== configuration.host.aen.expectedFence) throw new Error("COMMITTED_REQUEST_HOST_BINDING_MISMATCH");
  if (JSON.stringify(request.policyRoutes) !== JSON.stringify(configuration.policy.routesByEffectClass[request.effectClass])) throw new Error("COMMITTED_REQUEST_POLICY_ROUTES_MISMATCH");
  if (request.authoritySemantics?.mobilePredicateOnly !== true || request.authoritySemantics?.mintsE4 !== false || request.authoritySemantics?.transfersCustody !== false || request.authoritySemantics?.authorizesExternalEffect !== false || request.authoritySemantics?.c0OriginEstablished !== false || request.authoritySemantics?.operationContextAuthorityEstablished !== false) throw new Error("COMMITTED_REQUEST_AUTHORITY_FLAGS_INVALID");
  assertExactKeys(request.operationContext, ["sha256", "aenStatusSha256", "authorityEvidenceState", "observedAtUtc", "taskId", "acceptedTokenIds", "authorizedOperations"], [], "Committed request operation context projection");
  if (!SHA256_RE.test(request.operationContext.sha256) || !SHA256_RE.test(request.operationContext.aenStatusSha256) || request.operationContext.authorityEvidenceState !== "CLAIMED_NOT_ESTABLISHED_REQUIRES_AEN_MCP_READBACK" || !isIsoUtc(request.operationContext.observedAtUtc) || typeof request.operationContext.taskId !== "string" || !Array.isArray(request.operationContext.acceptedTokenIds) || !Array.isArray(request.operationContext.authorizedOperations)) throw new Error("COMMITTED_REQUEST_OPERATION_CONTEXT_PROJECTION_INVALID");
  const spec = {
    schemaVersion: request.schemaVersion,
    documentClass: "C0_OWNER_MOBILE_OPEN_SPEC",
    mode: request.mode,
    effectClass: request.effectClass,
    subjectSummary: request.subjectSummary,
    allowedRoutes: request.allowedRoutes,
    suggestedRoute: request.suggestedRoute,
    priority: request.priority,
    pushSafe: request.pushSafe,
  };
  for (const key of ["subjectSha256", "targetScope", "targetScopeSha256", "exactTarget", "aenRequestId", "a1", "prepop"]) if (request[key] !== null && request[key] !== undefined) spec[key] = request[key];
  validateOpenSpec(spec, configuration);
  return request;
}
