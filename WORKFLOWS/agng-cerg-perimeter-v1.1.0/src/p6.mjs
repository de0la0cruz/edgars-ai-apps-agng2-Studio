import fs from "node:fs";
import path from "node:path";
import { canonical, digest, parseStrict } from "./canonical.mjs";
import { requireThat } from "./errors.mjs";
import { ROOT } from "./contracts.mjs";
import { readBounded } from "./refs.mjs";

const SHA = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
const FORBIDDEN_TARGETS = [
  "/CERG-R(ASe)LDLOMLAN SOURCE/",
  "/REGEX SOURCE/",
  "/knowledge/regex/",
  "/graphify-out/",
  "/GENERATIONS_WAREHOUSE/",
];

function exact(value, keys, code = "P6_SHAPE_REJECTED") {
  requireThat(value && typeof value === "object" && !Array.isArray(value), code);
  requireThat(Object.keys(value).sort().join("|") === [...keys].sort().join("|"), code);
  return value;
}

function text(value, max = 16384) {
  requireThat(
    typeof value === "string" && value.length > 0 && Buffer.byteLength(value) <= max,
    "P6_TEXT_BUDGET",
  );
  return value;
}

function reference(value) {
  exact(value, ["path", "sha256", "bytes"], "P6_REFERENCE_SHAPE");
  requireThat(path.isAbsolute(value.path), "P6_ABSOLUTE_REFERENCE_REQUIRED");
  requireThat(SHA.test(value.sha256), "P6_REFERENCE_DIGEST_REQUIRED");
  requireThat(Number.isSafeInteger(value.bytes) && value.bytes > 0, "P6_REFERENCE_SIZE");
  return value;
}

export function readExactAbsolute(value, maxBytes = 1048576) {
  reference(value);
  requireThat(value.bytes <= maxBytes, "P6_BYTE_BUDGET");
  requireThat(
    value.path.slice(path.parse(value.path).root.length).split("/").every((part) => part && part !== "." && part !== ".."),
    "P6_PATH_ESCAPE",
  );
  requireThat(!fs.lstatSync(value.path).isSymbolicLink(), "P6_PATH_SYMLINK");
  const resolved = path.join(fs.realpathSync(path.dirname(value.path)), path.basename(value.path));
  requireThat(fs.realpathSync(value.path) === resolved, "P6_PATH_SYMLINK");
  const fd = fs.openSync(resolved, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd);
    requireThat(
      before.isFile() && before.nlink === 1 && before.size === value.bytes,
      "P6_REFERENCE_DRIFT",
    );
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const got = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
      requireThat(got > 0, "P6_REFERENCE_DRIFT");
      offset += got;
    }
    const after = fs.fstatSync(fd);
    const named = fs.lstatSync(value.path);
    requireThat(
      before.dev === named.dev && before.ino === named.ino &&
        before.size === after.size && before.mtimeMs === after.mtimeMs,
      "P6_REFERENCE_DRIFT",
    );
    requireThat(digest(bytes) === value.sha256, "P6_REFERENCE_DRIFT");
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}

export function validateP6Binding(value) {
  exact(value, [
    "schema", "packageVersion", "status", "ownerDirection", "p5Closure", "activation",
    "stateRoot", "quarantineRoot", "vaultRoot", "draftNamespace", "allowedOperations",
    "terminal", "limits", "effects", "killSwitch",
  ]);
  requireThat(
    value.schema === "cerg.perimeter.p6-binding.v1" && value.packageVersion === "1.1.0" &&
      value.status === "OWNER_DIRECTED_BOUNDED_PROPOSAL_PATH" &&
      value.killSwitch === "ENABLED_FOR_P6_ONLY" &&
      value.terminal === "OWNER_ADMISSION_WAIT",
    "P6_BINDING_HOLD",
  );
  requireThat(
    Array.isArray(value.allowedOperations) &&
      value.allowedOperations.join("|") === "cerg_propose_run|EXPORT_OWNER_DRAFT",
    "P6_BINDING_HOLD",
  );
  exact(value.limits, ["maxDraftBytes", "maxIntentBytes", "concurrency", "automaticRetries"]);
  requireThat(
    value.limits.concurrency === 1 && value.limits.automaticRetries === 0 &&
      Number.isSafeInteger(value.limits.maxDraftBytes) && value.limits.maxDraftBytes <= 262144 &&
      Number.isSafeInteger(value.limits.maxIntentBytes) && value.limits.maxIntentBytes <= 16384,
    "P6_BINDING_HOLD",
  );
  exact(value.effects, ["network", "source", "registry", "core", "stores", "path1"]);
  requireThat(Object.values(value.effects).every((enabled) => enabled === false), "P6_EFFECT_ESCALATION");
  for (const key of ["stateRoot", "quarantineRoot", "vaultRoot"])
    requireThat(path.isAbsolute(value[key]), "P6_BINDING_HOLD");
  requireThat(
    value.quarantineRoot.startsWith(value.stateRoot + path.sep) &&
      !FORBIDDEN_TARGETS.some((part) => value.stateRoot.includes(part)),
    "P6_TARGET_FORBIDDEN",
  );
  readExactAbsolute(value.ownerDirection);
  readExactAbsolute(value.p5Closure);
  readExactAbsolute(value.activation);
  return value;
}

export function loadP6Binding(root = ROOT) {
  return validateP6Binding(parseStrict(readBounded(root, "config/p6.bound.json")));
}

export function validateP6Request(value, binding, { now = Date.now() } = {}) {
  exact(value, [
    "schema", "requestId", "operation", "issuedAtUtc", "expiresAtUtc", "ownerDirection", "payload",
  ]);
  requireThat(value.schema === "cerg.perimeter.p6-request.v1", "P6_REQUEST_SCHEMA");
  requireThat(ID.test(value.requestId), "P6_REQUEST_ID");
  requireThat(binding.allowedOperations.includes(value.operation), "P6_OPERATION_HELD");
  requireThat(
    UTC.test(value.issuedAtUtc) && UTC.test(value.expiresAtUtc) &&
      Date.parse(value.issuedAtUtc) <= now && Date.parse(value.expiresAtUtc) > now,
    "P6_EXECUTION_WINDOW_HOLD",
  );
  requireThat(
    canonical(value.ownerDirection) === canonical(binding.ownerDirection),
    "P6_OWNER_DIRECTION_MISMATCH",
  );
  readExactAbsolute(value.ownerDirection);
  if (value.operation === "cerg_propose_run") {
    exact(value.payload, [
      "qmScopeId", "qmPrincipal", "qmSessionId", "intent", "requestedProduct",
      "requestedVersion", "requestedEffect", "candidateRefs",
    ]);
    for (const key of ["qmScopeId", "qmPrincipal", "qmSessionId"])
      text(value.payload[key], 512);
    text(value.payload.intent, binding.limits.maxIntentBytes);
    requireThat(
      value.payload.requestedProduct === "CERG-R(ASe)LDLOMLAN" &&
        value.payload.requestedVersion === "2.7.0" &&
        ["PLAN_ONLY", "RUN_PROPOSAL", "EXPORT_PROPOSAL"].includes(value.payload.requestedEffect) &&
        Array.isArray(value.payload.candidateRefs) && value.payload.candidateRefs.length <= 100,
      "P6_PROPOSAL_SCOPE_REJECTED",
    );
    for (const ref of value.payload.candidateRefs) readExactAbsolute(ref);
  } else {
    exact(value.payload, ["draft", "title", "contentClass", "requestedProduct", "requestedVersion"]);
    text(value.payload.title, 512);
    requireThat(
      value.payload.contentClass === "OWNER_EDITORIAL_DRAFT_UNTRUSTED_NOT_SOURCE" &&
        value.payload.requestedProduct === "CERG-R(ASe)LDLOMLAN" &&
        value.payload.requestedVersion === "2.7.0",
      "P6_DRAFT_SCOPE_REJECTED",
    );
    const draft = reference(value.payload.draft);
    const expected = path.join(binding.vaultRoot, binding.draftNamespace) + path.sep;
    requireThat(draft.path.startsWith(expected), "P6_DRAFT_OUTSIDE_NAMESPACE");
    requireThat(path.extname(draft.path) === ".md", "P6_DRAFT_TYPE_REJECTED");
    readExactAbsolute(draft, binding.limits.maxDraftBytes);
  }
  return value;
}

function candidate(request, binding) {
  if (request.operation === "cerg_propose_run") {
    return {
      schema: "cerg.qm-run-proposal.v1",
      qm_scope_id: request.payload.qmScopeId,
      qm_principal: request.payload.qmPrincipal,
      qm_session_id: request.payload.qmSessionId,
      proposal_id: request.requestId,
      intent: request.payload.intent,
      requested_product: request.payload.requestedProduct,
      requested_version: request.payload.requestedVersion,
      activation_ref: binding.activation,
      candidate_refs: request.payload.candidateRefs,
      requested_effect: request.payload.requestedEffect,
      human_approval_ref: null,
      qm_cannot_authorize: true,
      cerg_run_id: null,
      status: "OWNER_ADMISSION_WAIT",
    };
  }
  return {
    schema: "cerg.obsidian-draft-candidate.v1",
    candidate_id: request.requestId,
    title: request.payload.title,
    requested_product: request.payload.requestedProduct,
    requested_version: request.payload.requestedVersion,
    draft_ref: request.payload.draft,
    raw_artifact_ref: null,
    content_class: request.payload.contentClass,
    canonical: false,
    admitted: false,
    status: "OWNER_ADMISSION_WAIT",
  };
}

export function inspectP6(request, { root = ROOT, now = Date.now(), binding = loadP6Binding(root) } = {}) {
  validateP6Binding(binding);
  validateP6Request(request, binding, { now });
  const value = candidate(request, binding);
  return {
    schema: "cerg.perimeter.p6-inspection.v1",
    status: "P6_VALIDATED_NO_WRITE",
    requestId: request.requestId,
    operation: request.operation,
    requestSha256: digest(canonical(request)),
    candidateSha256: digest(canonical(value)),
    terminalIfActed: "OWNER_ADMISSION_WAIT",
    effects: { network: 0, filesystem: 0, source: 0, registry: 0, core: 0, stores: 0, path1: 0 },
    green: false,
    live: false,
  };
}

function writeExclusive(file, bytes) {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function priorOrConflict(slot, requestSha256) {
  const receiptPath = path.join(slot, "RECEIPT.json");
  requireThat(fs.existsSync(receiptPath), "RECONCILING_UNKNOWN_EFFECT");
  const prior = parseStrict(fs.readFileSync(receiptPath));
  requireThat(prior.requestSha256 === requestSha256, "P6_IDEMPOTENCY_CONFLICT");
  return { ...prior, replay: "IDENTICAL_NOOP" };
}

export function executeP6(request, { root = ROOT, now = Date.now(), binding = loadP6Binding(root) } = {}) {
  validateP6Binding(binding);
  validateP6Request(request, binding, { now });
  const requestBytes = canonical(request);
  const requestSha256 = digest(requestBytes);
  const slot = path.join(binding.stateRoot, "p6", request.requestId);
  requireThat(slot.startsWith(binding.stateRoot + path.sep), "P6_TARGET_FORBIDDEN");
  fs.mkdirSync(path.dirname(slot), { recursive: true, mode: 0o700 });
  try {
    fs.mkdirSync(slot, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST") return priorOrConflict(slot, requestSha256);
    throw error;
  }
  try {
    writeExclusive(path.join(slot, "REQUEST.json"), requestBytes);
    const value = candidate(request, binding);
    let rawArtifactRef = null;
    if (request.operation === "EXPORT_OWNER_DRAFT") {
      const bytes = readExactAbsolute(request.payload.draft, binding.limits.maxDraftBytes);
      requireThat(
        !/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~-]{16,}|\b(?:api[_-]?key|secret|token)\s*[:=]\s*[A-Za-z0-9._~-]{20,})/i.test(bytes.toString("utf8")),
        "P6_SECRET_EXPOSURE_RISK",
      );
      const rawDir = path.join(binding.quarantineRoot, request.requestId, "raw");
      fs.mkdirSync(rawDir, { recursive: true, mode: 0o700 });
      const rawPath = path.join(rawDir, path.basename(request.payload.draft.path));
      writeExclusive(rawPath, bytes);
      rawArtifactRef = { path: rawPath, sha256: digest(bytes), bytes: bytes.length };
      value.raw_artifact_ref = rawArtifactRef;
    }
    const candidateBytes = canonical(value);
    const candidatePath = path.join(slot, "CANDIDATE.json");
    writeExclusive(candidatePath, candidateBytes);
    const receipt = {
      schema: "cerg.perimeter.p6-receipt.v1",
      status: "P6_TERMINAL_OWNER_ADMISSION_WAIT",
      requestId: request.requestId,
      operation: request.operation,
      requestSha256,
      requestRef: { path: path.join(slot, "REQUEST.json"), sha256: requestSha256, bytes: Buffer.byteLength(requestBytes) },
      candidateRef: { path: candidatePath, sha256: digest(candidateBytes), bytes: Buffer.byteLength(candidateBytes) },
      rawArtifactRef,
      ownerDirection: binding.ownerDirection,
      p5Closure: binding.p5Closure,
      activation: binding.activation,
      terminal: "OWNER_ADMISSION_WAIT",
      cergRunId: null,
      effects: {
        network: 0,
        source: 0,
        registry: 0,
        core: 0,
        stores: 0,
        path1: 0,
        localCreateOnceFiles: request.operation === "EXPORT_OWNER_DRAFT" ? 4 : 3,
      },
      audit: "P7_PENDING",
      registration: false,
      activationApplied: false,
      green: false,
      live: false,
    };
    writeExclusive(path.join(slot, "RECEIPT.json"), canonical(receipt));
    return receipt;
  } catch (error) {
    error.p6UnknownEffect = true;
    throw error;
  }
}
