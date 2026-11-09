import {
  AEN_REQUEST_ID_RE,
  EFFECT_BINDINGS,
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
    ["subjectSha256", "aenRequestId", "priority", "pushSafe", "prepop", "a1", "targetScope", "targetScopeSha256", "exactTarget", "gateBundle", "gateBundleSha256", "executionPlan", "executionPlanSha256"],
    "Open request specification",
  );
  if (spec.schemaVersion !== "2.0" || spec.documentClass !== "C0_OWNER_MOBILE_OPEN_SPEC") throw new Error("Open request identity is invalid.");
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
    validateGateBundle(spec.gateBundle, spec, configuration);
    if (sha256(canonicalJson(spec.gateBundle)) !== spec.gateBundleSha256) throw new Error("gateBundleSha256 does not bind the exact gate bundle.");
    validateExecutionPlan(spec.executionPlan, spec, configuration);
    if (sha256(canonicalJson(spec.executionPlan)) !== spec.executionPlanSha256) throw new Error("executionPlanSha256 does not bind the exact execution plan.");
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
  assertExactKeys(scope, ["surface", "operation", "environment", "exactTarget", "artifactSha256", "idempotencyKey", "resourceRevision", "custodyResource"], [], "External target scope");
  const expected = EFFECT_BINDINGS[spec.effectClass];
  if (!expected || scope.surface !== expected.surface || scope.operation !== expected.operation) throw new Error("External target scope surface/operation mismatch.");
  if (!expected.environments.includes(scope.environment)) throw new Error("External target scope environment is forbidden for this effect class.");
  if (!/^idem_[0-9a-f]{32}$/.test(scope.idempotencyKey) || typeof scope.resourceRevision !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(scope.resourceRevision)) throw new Error("External target scope idempotency/revision binding is invalid.");
  if (typeof scope.custodyResource !== "string" || !/^[A-Za-z0-9._:/-]{3,512}$/.test(scope.custodyResource) || !scope.custodyResource.startsWith(`surface:${scope.surface}:`)) throw new Error("External target scope custody resource is invalid.");
  if (scope.exactTarget !== spec.exactTarget || !SHA256_RE.test(scope.artifactSha256) || scope.artifactSha256 !== spec.subjectSha256) {
    throw new Error("External target scope is not bound to the exact target and subject bytes.");
  }
  if (sha256(canonicalJson(scope)) !== spec.targetScopeSha256) throw new Error("targetScopeSha256 does not bind the targetScope object.");
}

export function validateGateBundle(bundle, spec, configuration) {
  assertExactKeys(bundle, ["schemaVersion", "documentClass", "capturedAtUtc", "surface", "epochId", "epochFence", "ledgerHeadSeq", "ledgerHeadHash", "triadState", "ledgerValid", "gates"], [], "External gate bundle");
  if (bundle.schemaVersion !== "2.0" || bundle.documentClass !== "AEN_EXTERNAL_GATE_BUNDLE" || !isIsoUtc(bundle.capturedAtUtc)) throw new Error("External gate bundle identity is invalid.");
  if (bundle.surface !== spec.targetScope.surface || bundle.epochId !== configuration.host.aen.expectedEpochId || bundle.epochFence !== configuration.host.aen.expectedFence || !Number.isInteger(bundle.ledgerHeadSeq) || bundle.ledgerHeadSeq < 1 || !SHA256_RE.test(bundle.ledgerHeadHash) || bundle.triadState !== "GREEN" || bundle.ledgerValid !== true) throw new Error("External gate bundle current-state binding is invalid.");
  const expectedGates = ["E1_TRIAD_CURRENT", "E2_LINEAGE_INTACT", "E3_VALIDATORS_INDEPENDENT", "E4_OWNER_AUTHORIZED", "E5_SECRETS_PREFLIGHTED", "E6_TARGET_PREFLIGHTED", "E7_ROLLBACK_REHEARSED"];
  if (!Array.isArray(bundle.gates) || bundle.gates.length !== expectedGates.length) throw new Error("External gate bundle must contain E1-E7 exactly once.");
  for (let index = 0; index < expectedGates.length; index += 1) {
    const gate = bundle.gates[index];
    assertExactKeys(gate, ["gate", "state", "evidenceSha256", "observedAtUtc"], [], "External gate entry");
    if (gate.gate !== expectedGates[index] || !isIsoUtc(gate.observedAtUtc) || !SHA256_RE.test(gate.evidenceSha256)) throw new Error("External gate bundle order/evidence is invalid.");
    const expectedState = gate.gate === "E4_OWNER_AUTHORIZED" ? "PENDING_OWNER_MOBILE" : "GREEN";
    if (gate.state !== expectedState) throw new Error(`${gate.gate} must be ${expectedState} before mobile approval.`);
  }
}

export function validateExecutionPlan(plan, spec, configuration) {
  assertExactKeys(plan, [
    "schemaVersion", "documentClass", "planId", "effectClass", "surface", "operation", "environment", "executorRoot", "adapterId",
    "subjectSha256", "targetScopeSha256", "gateBundleSha256", "aenRequestId", "taskId", "idempotencyKey", "resourceRevision", "custodyResource",
    "command", "readback", "expectedPoststate", "expectedPoststateSha256", "rollbackEvidenceSha256",
  ], [], "Owner mobile execution plan");
  if (plan.schemaVersion !== "2.0" || plan.documentClass !== "OWNER_MOBILE_EXECUTION_PLAN" || !/^plan_[0-9a-f]{32}$/.test(plan.planId)) throw new Error("Execution plan identity is invalid.");
  const expected = EFFECT_BINDINGS[spec.effectClass];
  if (!expected || plan.effectClass !== spec.effectClass || plan.surface !== expected.surface || plan.operation !== expected.operation || plan.environment !== spec.targetScope.environment || plan.executorRoot !== expected.executorRoot) throw new Error("Execution plan effect/executor binding is invalid.");
  if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(plan.adapterId) || plan.subjectSha256 !== spec.subjectSha256 || plan.targetScopeSha256 !== spec.targetScopeSha256 || plan.gateBundleSha256 !== spec.gateBundleSha256 || plan.aenRequestId !== spec.aenRequestId || plan.idempotencyKey !== spec.targetScope.idempotencyKey || plan.resourceRevision !== spec.targetScope.resourceRevision || plan.custodyResource !== spec.targetScope.custodyResource) throw new Error("Execution plan request binding is invalid.");
  if (!/^task_[0-9A-Za-z._:-]{3,160}$/.test(plan.taskId)) throw new Error("Execution plan taskId is invalid.");
  validateCommandPlan(plan.command, "effect command", configuration);
  validateCommandPlan(plan.readback, "readback command", configuration);
  assertSafeDisplayText(plan.expectedPoststate, "expectedPoststate", 512);
  if (sha256(Buffer.from(plan.expectedPoststate, "utf8")) !== plan.expectedPoststateSha256 || !SHA256_RE.test(plan.rollbackEvidenceSha256)) throw new Error("Execution plan terminal/rollback evidence binding is invalid.");
}

function validateCommandPlan(command, label, configuration) {
  assertExactKeys(command, ["executablePath", "executableSha256", "argv", "cwd", "environmentKeys", "timeoutSeconds", "outputContract"], [], label);
  if (typeof command.executablePath !== "string" || !command.executablePath.startsWith("/") || command.executablePath.includes("..") || !SHA256_RE.test(command.executableSha256)) throw new Error(`${label} executable binding is invalid.`);
  if (!Array.isArray(command.argv) || command.argv.length > 64 || command.argv.some((arg) => typeof arg !== "string" || Buffer.byteLength(arg, "utf8") > 1024 || /[\0\r\n]/.test(arg))) throw new Error(`${label} argv is invalid.`);
  if (typeof command.cwd !== "string" || !command.cwd.startsWith("/") || command.cwd.includes("..") || !(command.cwd === configuration.host.worktreeAbsPath || command.cwd.startsWith(`${configuration.host.worktreeAbsPath}/`))) throw new Error(`${label} cwd escapes the sealed worktree.`);
  if (!Array.isArray(command.environmentKeys) || new Set(command.environmentKeys).size !== command.environmentKeys.length || command.environmentKeys.some((key) => !/^[A-Z][A-Z0-9_]{1,63}$/.test(key))) throw new Error(`${label} environment key allowlist is invalid.`);
  if (!Number.isInteger(command.timeoutSeconds) || command.timeoutSeconds < 1 || command.timeoutSeconds > 1800 || !["EFFECT_COMMAND_V1", "EFFECT_READBACK_V1"].includes(command.outputContract)) throw new Error(`${label} timeout/output contract is invalid.`);
}

export function validateOperationContext(context, configuration, now = new Date()) {
  assertExactKeys(
    context,
    ["schemaVersion", "documentClass", "rootId", "endpointSubject", "observedAtUtc", "epochId", "fence", "aenStatusSha256", "authorityEvidenceState", "taskId", "acceptedCustody", "authorizedOperations"],
    ["notes"],
    "C0 operation context",
  );
  if (context.schemaVersion !== "2.0" || context.documentClass !== "AEN_C0_OPERATION_CONTEXT") throw new Error("Operation context identity is invalid.");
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
    "gateBundle", "gateBundleSha256", "executionPlan", "executionPlanSha256", "ownerMobileDelegationId",
    "worktreeAbsPath", "hostHint", "agentasticInstanceId", "leadTerminalId", "epochId", "fence", "allowedRoutes", "suggestedRoute",
    "policyRoutes", "priority", "pushSafe", "a1", "operationContext", "authoritySemantics",
  ], ["prepop"], "Committed request");
  if (request.schemaVersion !== "2.0" || request.documentClass !== "C0_OWNER_MOBILE_REQUEST" || request.protocol !== configuration.host.protocol) throw new Error("COMMITTED_REQUEST_IDENTITY_MISMATCH");
  if (!REQUEST_ID_RE.test(request.requestId) || request.requestId !== directoryRequestId || !/^[0-9a-f]{32}$/.test(request.requestNonce)) throw new Error("COMMITTED_REQUEST_PATH_BINDING_MISMATCH");
  if (!isIsoUtc(request.openedAtUtc) || !isIsoUtc(request.expiresAtUtc) || Date.parse(request.expiresAtUtc) <= Date.parse(request.openedAtUtc) || Date.parse(request.expiresAtUtc) - Date.parse(request.openedAtUtc) > MAX_TTL_SECONDS * 1000) throw new Error("COMMITTED_REQUEST_TIME_BINDING_INVALID");
  if (request.leadRoot !== "C0" || request.worktreeAbsPath !== configuration.host.worktreeAbsPath || request.hostHint !== configuration.host.host.computerName || request.agentasticInstanceId !== configuration.host.agentastic.instanceId || request.leadTerminalId !== configuration.host.agentastic.terminals.C0 || request.epochId !== configuration.host.aen.expectedEpochId || request.fence !== configuration.host.aen.expectedFence) throw new Error("COMMITTED_REQUEST_HOST_BINDING_MISMATCH");
  if (JSON.stringify(request.policyRoutes) !== JSON.stringify(configuration.policy.routesByEffectClass[request.effectClass])) throw new Error("COMMITTED_REQUEST_POLICY_ROUTES_MISMATCH");
  const isExternal = EXTERNAL_EFFECT_CLASSES.has(request.effectClass);
  if (request.authoritySemantics?.mobileDecisionIsExecutingPredicate !== isExternal || request.authoritySemantics?.establishesExactE4OnApprove !== isExternal || request.authoritySemantics?.authorizesOneShotExternalEffectOnApprove !== isExternal || request.authoritySemantics?.transfersCustody !== false || request.authoritySemantics?.c0OriginEstablished !== false || request.authoritySemantics?.operationContextAuthorityEstablished !== false) throw new Error("COMMITTED_REQUEST_AUTHORITY_FLAGS_INVALID");
  if (isExternal && (!/^omd_[0-9a-f]{32}$/.test(request.ownerMobileDelegationId || "") || !request.gateBundle || !request.executionPlan || !SHA256_RE.test(request.gateBundleSha256 || "") || !SHA256_RE.test(request.executionPlanSha256 || ""))) throw new Error("COMMITTED_REQUEST_EXECUTIVE_BINDING_MISSING");
  if (!isExternal && [request.gateBundle, request.gateBundleSha256, request.executionPlan, request.executionPlanSha256, request.ownerMobileDelegationId].some((value) => value !== null)) throw new Error("LOCAL_REQUEST_MUST_NOT_CARRY_EXTERNAL_EXECUTION_AUTHORITY");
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
  for (const key of ["subjectSha256", "targetScope", "targetScopeSha256", "exactTarget", "aenRequestId", "a1", "prepop", "gateBundle", "gateBundleSha256", "executionPlan", "executionPlanSha256"]) if (request[key] !== null && request[key] !== undefined) spec[key] = request[key];
  validateOpenSpec(spec, configuration);
  return request;
}
