import { generateKeyPairSync } from "node:crypto";
import { chmod, mkdtemp, writeFile, mkdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { commitGatewayDecision } from "../src/decision.mjs";
import { TERMINALS, EXTERNAL_EFFECT_CLASSES } from "../src/constants.mjs";

const packageRoot = resolve(new URL("..", import.meta.url).pathname);
const repositoryRoot = resolve(packageRoot, "..", "..");
const testScratchRoot = resolve(
  repositoryRoot,
  ".agng",
  "test-scratch",
  "owner-mobile-executive-bridge-v2.0.1",
);

export async function createTestScratch(prefix = "agng-mobile-test-") {
  await mkdir(testScratchRoot, { recursive: true, mode: 0o700 });
  await chmod(testScratchRoot, 0o700);
  return mkdtemp(resolve(testScratchRoot, prefix));
}

export async function testConfiguration() {
  const worktree = await createTestScratch();
  const host = JSON.parse(readFileSync(resolve(packageRoot, "config/host-bound.v2.0.json"), "utf8"));
  const policy = JSON.parse(readFileSync(resolve(packageRoot, "config/policy.v2.0.json"), "utf8"));
  host.worktreeAbsPath = worktree;
  host.bridgeRootAbsPath = resolve(worktree, ".agng/state/c0/owner-mobile-bridge");
  host.inboxes = { A0: ".agng/inbox/a0/incoming", G0: ".agng/inbox/g0/incoming" };
  host.agentasticInboxes = {
    A0: `.agentastic/inbox/${host.agentastic.terminals.A0}.md`,
    G0: `.agentastic/inbox/${host.agentastic.terminals.G0}.md`,
    A1: `.agentastic/inbox/${host.agentastic.terminals.A1}.md`,
  };
  await mkdir(resolve(worktree, ".agentastic"), { recursive: true });
  const requestSpool = resolve(worktree, "trusted-request-spool");
  const decisionSpool = resolve(worktree, "trusted-decision-spool");
  await mkdir(requestSpool, { recursive: true, mode: 0o2750 });
  await import("node:fs/promises").then(({ chmod }) => chmod(requestSpool, 0o2750));
  await mkdir(decisionSpool, { recursive: true, mode: 0o700 });
  const keys = generateKeyPairSync("ed25519", { publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const privateKeyPath = resolve(worktree, "gateway-private.pem");
  await writeFile(privateKeyPath, keys.privateKey, { mode: 0o600 });
  const configuration = {
    host,
    policy,
    paths: {
      worktree,
      runtimeRoot: host.bridgeRootAbsPath,
      packageRoot,
      hostPath: resolve(packageRoot, "config/host-bound.v2.0.json"),
      policyPath: resolve(packageRoot, "config/policy.v2.0.json"),
    },
    digests: { host: "a".repeat(64), policy: "b".repeat(64) },
  };
  configuration.trust = {
    requestSpool,
    decisionSpool,
    signingPrivateKeyPath: privateKeyPath,
    decisionPublicKeyPem: keys.publicKey,
    decisionPublicKeySha256: createHash("sha256").update(keys.publicKey).digest("hex"),
    policySha256: configuration.digests.policy,
    gatewayUid: process.getuid(),
    gatewayGid: process.getgid(),
    c0Uid: process.getuid(),
    mobileDelegationId: "omd_11111111111111111111111111111111",
    effectRegistrySha256: "e".repeat(64),
    executionSpool: resolve(worktree, "trusted-execution-spool"),
    sha256: "d".repeat(64),
  };
  await mkdir(configuration.trust.executionSpool, { recursive: true, mode: 0o700 });
  return configuration;
}

export function context(configuration, now = new Date()) {
  const expiresAtUtc = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
  const taskId = "task_mobile_test";
  const bind = (suffix, resource, mode, fence) => ({ tokenId: `ct_${suffix.padEnd(32, "0")}`, taskId, holderRoot: "C0", resource, mode, epochId: configuration.host.aen.expectedEpochId, fence, state: "ACCEPTED", expiresAtUtc });
  const tokens = [
    bind("01", `fs:${configuration.paths.runtimeRoot}`, "WRITE", 12),
    bind("02", `fs:${configuration.trust.requestSpool}`, "WRITE", 13),
    bind("03", "service:pushover", "EXECUTE", 7),
  ];
  let tokenSequence = 4;
  for (const [root, relativePath] of Object.entries(configuration.host.inboxes)) {
    tokens.push(bind(tokenSequence.toString(16).padStart(2, "0"), `fs:${resolve(configuration.paths.worktree, relativePath)}`, "WRITE", 100 + tokenSequence)); tokenSequence += 1;
  }
  for (const [root, relativePath] of Object.entries(configuration.host.agentasticInboxes)) {
    tokens.push(bind(tokenSequence.toString(16).padStart(2, "0"), `fs:${resolve(configuration.paths.worktree, relativePath)}`, "WRITE", 100 + tokenSequence)); tokenSequence += 1;
  }
  tokens.push(bind(tokenSequence.toString(16).padStart(2, "0"), `fs:${resolve(configuration.paths.runtimeRoot, "outbox/a1")}`, "WRITE", 100 + tokenSequence));
  return {
    schemaVersion: "2.0",
    documentClass: "AEN_C0_OPERATION_CONTEXT",
    rootId: "C0",
    endpointSubject: `agentastic://${configuration.host.agentastic.instanceId}/${configuration.host.agentastic.terminals.C0}/C0`,
    observedAtUtc: now.toISOString(),
    epochId: configuration.host.aen.expectedEpochId,
    fence: configuration.host.aen.expectedFence,
    aenStatusSha256: "a".repeat(64),
    authorityEvidenceState: "CLAIMED_NOT_ESTABLISHED_REQUIRES_AEN_MCP_READBACK",
    taskId,
    acceptedCustody: tokens,
    authorizedOperations: ["OPEN_MOBILE_REQUEST", "ADMIT_MOBILE_RESPONSE", "WRITE_BRIDGE_STATE", "PUSH_NOTIFICATION", "WRITE_INBOX:A0", "WRITE_INBOX:G0", "WRITE_INBOX:A1"],
  };
}

export function localSpec() {
  return {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_OPEN_SPEC",
    mode: "BINARY",
    effectClass: "LOCAL_DANGEROUS",
    subjectSummary: "Local dry test",
    allowedRoutes: ["", "ROUTE:A0"],
    suggestedRoute: "",
    priority: 0,
    pushSafe: false,
  };
}

export async function writeInputs(configuration, spec = localSpec(), now = new Date()) {
  const specPath = resolve(configuration.paths.worktree, "spec.json");
  const contextPath = resolve(configuration.paths.worktree, "context.json");
  await writeFile(specPath, `${JSON.stringify(spec)}\n`);
  await writeFile(contextPath, `${JSON.stringify(context(configuration, now))}\n`);
  return { specPath, contextPath };
}

export function encodeEnvelope(inspection, overrides = {}) {
  const envelope = {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_RESPONSE",
    requestId: inspection.requestId,
    requestSha256: inspection.requestSha256,
    requestNonce: inspection.requestNonce,
    status: "APPROVED",
    route: "",
    body: "",
    ...overrides,
  };
  return Buffer.from(JSON.stringify(envelope), "utf8").toString("base64url");
}

export function encodeRawEnvelope(text) {
  return Buffer.from(text, "utf8").toString("base64url");
}

export async function rewriteCommittedRequest(configuration, requestId, mutate) {
  const directory = resolve(configuration.trust.requestSpool, requestId);
  const requestPath = resolve(directory, "request.v2.json");
  const commitPath = resolve(directory, "request.commit.json");
  const request = JSON.parse(await readFile(requestPath, "utf8"));
  const commit = JSON.parse(await readFile(commitPath, "utf8"));
  const draft = structuredClone(request);
  const changed = mutate(draft) || draft;
  const requestBytes = canonicalJson(changed);
  commit.requestId = changed.requestId;
  commit.requestSha256 = sha256(requestBytes);
  await writeFile(requestPath, requestBytes, { mode: 0o640 });
  await writeFile(resolve(directory, "request.v2.sha256"), `${commit.requestSha256}  request.v2.json\n`, { mode: 0o640 });
  await writeFile(commitPath, canonicalJson(commit), { mode: 0o640 });
  return { directory, request: changed, commit };
}

export function decisionPaths(configuration, requestId) {
  const directory = resolve(configuration.trust.decisionSpool, requestId);
  return {
    directory,
    decision: resolve(directory, "decision.v2.json"),
    ready: resolve(directory, ".ready"),
  };
}

// Admission tests need a cryptographically valid, non-test decision without
// invoking the root-only production gateway. This helper signs only into the
// temporary test spools created by testConfiguration().
export async function commitSyntheticProductionDecision(configuration, inspection, overrides = {}) {
  const request = JSON.parse(await readFile(resolve(configuration.trust.requestSpool, inspection.requestId, "request.v2.json"), "utf8"));
  const response = {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_RESPONSE",
    requestId: inspection.requestId,
    requestSha256: inspection.requestSha256,
    requestNonce: inspection.requestNonce,
    status: "APPROVED",
    route: "",
    body: "",
    ...overrides,
  };
  const canonicalRoute = ["DENIED", "NEED_INFO"].includes(response.status) || response.route === ""
    ? "ROUTE:C0"
    : response.route;
  const responseBytes = Buffer.from(JSON.stringify(response), "utf8");
  const bodyBytes = Buffer.from(response.body, "utf8");
  const executing = response.status === "APPROVED" && EXTERNAL_EFFECT_CLASSES.has(request.effectClass);
  const payload = {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_SIGNED_DECISION_PAYLOAD",
    protocol: configuration.host.protocol,
    requestId: inspection.requestId,
    requestSha256: inspection.requestSha256,
    requestSnapshot: request,
    requestSnapshotSha256: inspection.requestSha256,
    requestNonce: inspection.requestNonce,
    policySha256: configuration.trust.policySha256,
    serverCommittedAtUtc: new Date().toISOString(),
    serverDeadlineUtc: inspection.expiresAtUtc,
    testOnly: false,
    status: response.status,
    terminal: TERMINALS[response.status],
    route: response.route,
    canonicalRoute,
    responseEnvelopeSha256: sha256(responseBytes),
    responseCanonicalSha256: sha256(canonicalJson(response)),
    response,
    bodySha256: sha256(bodyBytes),
    bodyBytes: bodyBytes.length,
    ownerMobileDecisionAuthenticated: true,
    executingPredicate: executing,
    ownerMobileDelegationId: request.ownerMobileDelegationId,
    e4Established: executing,
    oneShotExecutionAuthorized: executing,
    automaticDispatchRequired: executing,
    custodyTransferred: false,
    externalEffectAuthorized: executing,
    semanticOutcomeEstablished: false,
  };
  return commitGatewayDecision(configuration, payload, {
    privateKeyPem: await readFile(configuration.trust.signingPrivateKeyPath, "utf8"),
  });
}
