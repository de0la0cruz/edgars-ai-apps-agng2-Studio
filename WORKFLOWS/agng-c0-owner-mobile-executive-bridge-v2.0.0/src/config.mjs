import { readFileSync, existsSync, lstatSync, realpathSync } from "node:fs";
import { resolve, dirname, relative } from "node:path";
import os from "node:os";
import { EFFECT_CLASSES, PACKAGE_ROOT, PROTOCOL_VERSION, ROUTES, SILENT_FOUR, TERMINAL_ID_RE } from "./constants.mjs";
import { parseStrictJson, assertExactKeys, assertNoSymlinkComponents, assertWithin } from "./security.mjs";
import { sha256, canonicalJson } from "./canonical.mjs";

const FORBIDDEN_ROUTE_PREFIXES = Object.freeze(["CUR0", "Cursor"]);

export function loadConfiguration(options = {}) {
  const hostPath = resolve(options.hostConfigPath || process.env.AGNG_BRIDGE_HOST_CONFIG || resolve(PACKAGE_ROOT, "config/host-bound.v2.0.json"));
  const policyPath = resolve(options.policyConfigPath || process.env.AGNG_BRIDGE_POLICY_CONFIG || resolve(PACKAGE_ROOT, "config/policy.v2.0.json"));
  const host = parseStrictJson(readFileSync(hostPath, "utf8"), "Host configuration");
  const policy = parseStrictJson(readFileSync(policyPath, "utf8"), "Policy configuration");
  validateHostConfig(host);
  validatePolicyConfig(policy);
  const worktree = resolve(process.env.AGNG_BRIDGE_WORKTREE || host.worktreeAbsPath);
  if (worktree !== host.worktreeAbsPath) throw new Error("AGNG_BRIDGE_WORKTREE does not equal the sealed host worktree.");
  const runtimeRoot = resolve(process.env.AGNG_BRIDGE_ROOT || host.bridgeRootAbsPath);
  assertWithin(worktree, runtimeRoot, "Bridge root");
  if (runtimeRoot !== host.bridgeRootAbsPath) throw new Error("AGNG_BRIDGE_ROOT_MUST_EQUAL_SEALED_BRIDGE_ROOT");
  return {
    host,
    policy,
    paths: { hostPath, policyPath, worktree, runtimeRoot, packageRoot: PACKAGE_ROOT },
    digests: { host: sha256(canonicalJson(host)), policy: sha256(canonicalJson(policy)) },
  };
}

function validateHostConfig(config) {
  assertExactKeys(
    config,
    ["protocol", "baseProtocol", "status", "host", "worktreeAbsPath", "bridgeRootAbsPath", "shortcutName", "trustedGateway", "trustedExecutor", "agentastic", "aen", "inboxes", "agentasticInboxes", "runtime"],
    [],
    "Host configuration",
  );
  if (config.protocol !== PROTOCOL_VERSION) throw new Error("Host configuration protocol mismatch.");
  if (config.status !== "EXECUTIVE_INSTALL_CANDIDATE_NOT_ACTIVE") throw new Error("Host configuration status is not the executive install-candidate state.");
  if (!config.worktreeAbsPath.startsWith("/Users/edgardelacruz/Desktop/Codex/2026-07-13/")) throw new Error("Host worktree binding is unexpected.");
  if (config.host.transport !== "OPENSSH_OVER_TAILSCALE") throw new Error("Only OPENSSH_OVER_TAILSCALE is admitted by this package.");
  if (config.trustedGateway.accountName !== "_agngmobile" || config.trustedGateway.hostTrustPath !== "/etc/agng-owner-mobile-bridge/host-trust.v2.json" ||
      config.trustedGateway.installedSourceRoot !== "/usr/local/libexec/agng-owner-mobile-executive-bridge-v2.0.0") {
    throw new Error("Trusted gateway binding is unexpected.");
  }
  if (config.trustedExecutor.accountName !== "edgardelacruz" || config.trustedExecutor.executionSpool !== "/var/db/agng-owner-mobile-bridge/executions" || config.trustedExecutor.effectRegistryPath !== "/etc/agng-owner-mobile-bridge/effect-registry.v2.json") throw new Error("Trusted executive broker binding is unexpected.");
  for (const [root, terminal] of Object.entries(config.agentastic.terminals)) {
    if (root === "OWNER_TUI") continue;
    if (!TERMINAL_ID_RE.test(terminal)) throw new Error(`Terminal binding for ${root} is malformed.`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(config.runtime?.minimumNode || "")) throw new Error("Runtime configuration is malformed.");
}

function validatePolicyConfig(policy) {
  assertExactKeys(policy, [
    "schemaVersion", "emptyRouteClasses", "routesByEffectClass", "forbiddenRouteFragments", "triadRoots", "a1IsRoot",
    "zeroEffectClasses", "providerGenerationEffectClassPresent", "statusProjectionAuthoritative", "automaticTrustRotation",
    "mobileApprovalMode", "mobileApprovalEstablishesExactE4", "automaticExecutionOnApprove", "ambientExternalEffectsAuthorized", "separatePermitBoundaries", "mobilePredicateTransfersCustody", "autoLoopExcludedDocumentClasses",
  ], [], "Policy configuration");
  if (policy.schemaVersion !== "2.0") throw new Error("Policy schemaVersion mismatch.");
  if (policy.a1IsRoot !== false || policy.mobileApprovalMode !== "EXECUTING_ONE_SHOT_OWNER_DELEGATION" || policy.mobileApprovalEstablishesExactE4 !== true || policy.automaticExecutionOnApprove !== true || policy.ambientExternalEffectsAuthorized !== false || policy.mobilePredicateTransfersCustody !== false) {
    throw new Error("Policy violates the non-root/non-authority invariants.");
  }
  if (JSON.stringify(policy.triadRoots) !== JSON.stringify(["A0", "C0", "G0"]) || JSON.stringify(policy.zeroEffectClasses) !== JSON.stringify(["OTHER"]) ||
      policy.providerGenerationEffectClassPresent !== true || policy.statusProjectionAuthoritative !== false || policy.automaticTrustRotation !== false ||
      JSON.stringify(policy.autoLoopExcludedDocumentClasses) !== JSON.stringify(["WORK_PACKAGE", "CUSTODY_ALLOCATION"])) {
    throw new Error("Policy constitutional metadata is invalid.");
  }
  if (JSON.stringify(policy.separatePermitBoundaries) !== JSON.stringify(["AEN_SIGN_REQUEST!=AEN_BROADCAST_REQUEST", "NETLIFY_PREVIEW_REQUEST!=NETLIFY_PROD_REQUEST", "MODEL_GENERATE_CANDIDATE_REQUEST!=CANDIDATE_ADMISSION"])) throw new Error("Policy mandatory permit separations are invalid.");
  if (JSON.stringify(Object.keys(policy.routesByEffectClass)) !== JSON.stringify(EFFECT_CLASSES)) throw new Error("Policy effect-class route matrix is incomplete or reordered.");
  for (const [effectClass, routes] of Object.entries(policy.routesByEffectClass)) {
    if (!Array.isArray(routes) || routes.length === 0 || new Set(routes).size !== routes.length || routes.some((route) => !ROUTES.includes(route))) throw new Error(`Policy routes for ${effectClass} are invalid.`);
  }
  const expectedForbiddenRouteFragments = [...FORBIDDEN_ROUTE_PREFIXES, ...SILENT_FOUR];
  if (JSON.stringify(policy.emptyRouteClasses) !== JSON.stringify(["LOCAL_DANGEROUS", "LOCAL_PUBLISH_PREP", "OWNER_TEXT_EDIT", "OTHER"]) ||
      !Array.isArray(policy.forbiddenRouteFragments) || JSON.stringify(policy.forbiddenRouteFragments) !== JSON.stringify(expectedForbiddenRouteFragments)) {
    throw new Error("Policy local-route or forbidden-fragment metadata is invalid.");
  }
}

export function assertRuntimePathSafety(configuration, { requireExistingRoot = false } = {}) {
  const { worktree, runtimeRoot } = configuration.paths;
  if (!existsSync(worktree)) throw new Error("WORKTREE_UNAVAILABLE");
  const realWorktree = realpathSync(worktree);
  if (realWorktree !== configuration.host.worktreeAbsPath) throw new Error("WORKTREE_REALPATH_MISMATCH");
  if (/(?:^|\/)\.?[^/]*-worktrees(?:\/|$)/.test(realWorktree)) throw new Error("SIBLING_WORKTREE_FORBIDDEN");
  assertNoSymlinkComponents(worktree, runtimeRoot);
  if (requireExistingRoot) {
    if (!existsSync(runtimeRoot)) throw new Error("BRIDGE_ROOT_UNAVAILABLE");
    if (lstatSync(runtimeRoot).isSymbolicLink() || realpathSync(runtimeRoot) !== runtimeRoot) throw new Error("BRIDGE_ROOT_SYMLINK_FORBIDDEN");
  }
  return { realWorktree, runtimeRoot, relativeRuntimeRoot: relative(worktree, runtimeRoot) };
}

export function assertC0Invocation(configuration, env = process.env) {
  if (env.AEN_ROOT_ID !== "C0") throw new Error("C0_LEAD_REQUIRED");
  if (env.AGENTASTIC_TERMINAL_ID !== configuration.host.agentastic.terminals.C0) throw new Error("C0_TERMINAL_ATTESTATION_MISMATCH");
  if (env.AGENTASTIC_APP_INSTANCE_ID !== configuration.host.agentastic.instanceId) throw new Error("AGENTASTIC_INSTANCE_ATTESTATION_MISMATCH");
}

export function hostIdentitySnapshot(configuration) {
  const configured = configuration.host.host;
  const observedHostname = os.hostname();
  const observedUser = os.userInfo().username;
  const normalizedHost = observedHostname.replace(/\.local$/i, "");
  return {
    configuredComputerName: configured.computerName,
    observedHostname,
    observedUser,
    hostMatches: normalizedHost === configured.computerName,
    userMatches: observedUser === configured.osUser,
  };
}

export function resolvePackageInstallPath(configuration) {
  const expectedParent = resolve(configuration.paths.worktree, "WORKFLOWS");
  const expected = resolve(expectedParent, "agng-c0-owner-mobile-executive-bridge-v2.0.0");
  const current = realpathSync(PACKAGE_ROOT);
  return {
    current,
    expected,
    expectedParent,
    underExpectedParent: current === expected,
  };
}
