import { canonicalJson, sha256 } from "./canonical.mjs";
import { assertExactKeys, assertSafeText } from "./security.mjs";

export const PROTOCOL = "AGNG-SECTOR11-DUAL-HOST-MIRROR/1.0.0";
export const ROOTS = Object.freeze(["A0", "C0", "G0"]);
export const HOSTS = Object.freeze(["MINI", "AIR"]);
export const LOGICAL_ID_RE = /^[ACG][0-9]+$/;
export const ENDPOINT_RE = /^(MINI|AIR)\/([ACG][0-9]+)$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const BINDING_KEYS = ["schemaVersion", "documentClass", "protocol", "status", "hostRole", "computerName", "osUser", "worktreeAbsPath", "worktreeMode", "roleMapRelativePath", "roleMapSha256", "agentasticInstanceSubject", "transport", "sessions"];
const SESSION_KEYS = ["logicalId", "terminalId", "endpointSubject", "providerLabelNonAuthoritative", "expectedAenRootId"];

export function endpointId(host, logicalId) {
  if (!HOSTS.includes(host) || !LOGICAL_ID_RE.test(logicalId)) throw new Error("ENDPOINT_COMPONENT_INVALID");
  return `${host}/${logicalId}`;
}

export function parseEndpoint(value) {
  const match = ENDPOINT_RE.exec(value ?? "");
  if (!match) throw new Error("ENDPOINT_ID_INVALID");
  return { host: match[1], logicalId: match[2] };
}

export function counterpart(value) {
  const { host, logicalId } = parseEndpoint(value);
  return `${host === "MINI" ? "AIR" : "MINI"}/${logicalId}`;
}

export function validateHostBinding(binding, expectedHost = undefined) {
  assertExactKeys(binding, BINDING_KEYS, [], "host binding");
  if (binding.schemaVersion !== "1.0" || binding.documentClass !== "SECTOR11_HOST_BINDING" || binding.protocol !== PROTOCOL) throw new Error("HOST_BINDING_IDENTITY_INVALID");
  if (!HOSTS.includes(binding.hostRole) || (expectedHost && binding.hostRole !== expectedHost)) throw new Error("HOST_BINDING_ROLE_INVALID");
  if (!["BINDING_DRAFT_NOT_ACTIVE", "HOST_PROVED_NOT_ACTIVE"].includes(binding.status)) throw new Error("HOST_BINDING_STATUS_INVALID");
  assertSafeText(binding.computerName, "computerName", 255);
  if (!/^[A-Za-z_][A-Za-z0-9._-]{0,63}$/.test(binding.osUser)) throw new Error("HOST_BINDING_USER_INVALID");
  if (typeof binding.worktreeAbsPath !== "string" || !binding.worktreeAbsPath.startsWith("/") || /[\r\n]/.test(binding.worktreeAbsPath) || binding.worktreeAbsPath.includes("/../")) throw new Error("HOST_BINDING_WORKTREE_INVALID");
  const expectedMode = binding.hostRole === "MINI" ? "CANONICAL" : "DISPOSABLE_REPLICA";
  if (binding.worktreeMode !== expectedMode) throw new Error("HOST_BINDING_WORKTREE_MODE_INVALID");
  if (binding.roleMapRelativePath !== ".agentastic/role-map.v5-triad.json" || !SHA256_RE.test(binding.roleMapSha256)) throw new Error("HOST_BINDING_ROLE_MAP_INVALID");
  assertSafeText(binding.agentasticInstanceSubject, "agentasticInstanceSubject", 512);
  assertExactKeys(binding.transport, ["sshTarget", "sshPort", "preferredLink", "fallbackLink"], [], "host transport");
  if (!/^[A-Za-z0-9._-]+@[A-Za-z0-9._:-]+$/.test(binding.transport.sshTarget) || !Number.isInteger(binding.transport.sshPort) || binding.transport.sshPort < 1 || binding.transport.sshPort > 65535) throw new Error("HOST_BINDING_SSH_INVALID");
  if (binding.transport.preferredLink !== "THUNDERBOLT_IP_OR_PRIVATE_WIRED_LAN" || binding.transport.fallbackLink !== "TAILSCALE_DIRECT") throw new Error("HOST_BINDING_LINK_POLICY_INVALID");
  if (!Array.isArray(binding.sessions) || binding.sessions.length !== 9) throw new Error("HOST_BINDING_REQUIRES_EXACTLY_NINE_SESSIONS");
  const ids = new Set();
  const terminals = new Set();
  for (const session of binding.sessions) {
    assertExactKeys(session, SESSION_KEYS, [], "host session");
    if (!LOGICAL_ID_RE.test(session.logicalId) || ids.has(session.logicalId)) throw new Error("HOST_SESSION_LOGICAL_ID_INVALID_OR_DUPLICATE");
    if (!UUID_RE.test(session.terminalId) || terminals.has(session.terminalId)) throw new Error("HOST_SESSION_TERMINAL_INVALID_OR_DUPLICATE");
    if (typeof session.endpointSubject !== "string" || session.endpointSubject.length < 1 || session.endpointSubject.length > 1024 || !session.endpointSubject.includes(session.terminalId) || !session.endpointSubject.endsWith(`/${session.logicalId}`)) throw new Error("HOST_SESSION_SUBJECT_BINDING_INVALID");
    assertSafeText(session.providerLabelNonAuthoritative, "provider label", 64);
    const expectedRoot = binding.hostRole === "MINI" && ROOTS.includes(session.logicalId) ? session.logicalId : null;
    if (session.expectedAenRootId !== expectedRoot) throw new Error(`HOST_SESSION_AEN_ROOT_BOUNDARY_INVALID:${session.logicalId}`);
    ids.add(session.logicalId);
    terminals.add(session.terminalId);
  }
  for (const root of ROOTS) if (!ids.has(root)) throw new Error(`HOST_BINDING_ROOT_MISSING:${root}`);
  const children = [...ids].filter((id) => !ROOTS.includes(id)).sort();
  if (children.length !== 6 || children.some((id) => /0$/.test(id))) throw new Error("HOST_BINDING_REQUIRES_EXACTLY_SIX_CHILDREN");
  return { binding, children, logicalIds: [...ROOTS, ...children] };
}

export function bindTopology(miniInput, airInput) {
  const mini = validateHostBinding(miniInput, "MINI");
  const air = validateHostBinding(airInput, "AIR");
  if (JSON.stringify(mini.children) !== JSON.stringify(air.children)) throw new Error("HOST_CHILD_SETS_DO_NOT_MATCH");
  const logicalIds = [...ROOTS, ...mini.children];
  const pairs = logicalIds.map((logicalId) => ({ logicalId, mini: `MINI/${logicalId}`, air: `AIR/${logicalId}`, responsibleForCounterpartLiveness: true }));
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR11_BOUND_TOPOLOGY",
    protocol: PROTOCOL,
    status: "BOUND_NOT_ACTIVE",
    canonicalHost: "MINI",
    mirrorHost: "AIR",
    requiredRoots: [...ROOTS],
    children: [...mini.children],
    hosts: { MINI: mini.binding, AIR: air.binding },
    pairs,
    activation: { phase: "NOT_ACTIVE", initiallyEligibleLogicalIds: [...ROOTS], childActivationRequiresSeparateAenAdoption: true },
    authority: {
      aenRoots: ROOTS.map((id) => `MINI/${id}`),
      approvers: ROOTS.map((id) => `MINI/${id}`),
      airDirectPublish: false,
      airApprove: false,
      miniChildCandidatePublishRequiresSeparateCurrentAenAdoption: true,
      miniChildApprove: false,
      relayMintsAuthority: false
    }
  };
}

export function validateTopology(topology) {
  assertExactKeys(topology, ["schemaVersion", "documentClass", "protocol", "status", "canonicalHost", "mirrorHost", "requiredRoots", "children", "hosts", "pairs", "activation", "authority"], [], "bound topology");
  if (topology.schemaVersion !== "1.0" || topology.documentClass !== "SECTOR11_BOUND_TOPOLOGY" || topology.protocol !== PROTOCOL || topology.canonicalHost !== "MINI" || topology.mirrorHost !== "AIR") throw new Error("TOPOLOGY_IDENTITY_INVALID");
  if (!["BOUND_NOT_ACTIVE", "ROOTS_ACTIVE", "ALL_ENDPOINTS_ACTIVE", "SUSPENDED"].includes(topology.status)) throw new Error("TOPOLOGY_STATUS_INVALID");
  if (JSON.stringify(topology.requiredRoots) !== JSON.stringify(ROOTS)) throw new Error("TOPOLOGY_ROOT_SET_INVALID");
  const mini = validateHostBinding(topology.hosts?.MINI, "MINI");
  const air = validateHostBinding(topology.hosts?.AIR, "AIR");
  if (JSON.stringify(mini.children) !== JSON.stringify(air.children) || JSON.stringify(topology.children) !== JSON.stringify(mini.children)) throw new Error("TOPOLOGY_CHILD_SET_INVALID");
  const expected = bindTopology(mini.binding, air.binding);
  if (canonicalJson(topology.pairs) !== canonicalJson(expected.pairs) || canonicalJson(topology.authority) !== canonicalJson(expected.authority)) throw new Error("TOPOLOGY_PAIR_OR_AUTHORITY_MAP_INVALID");
  if (topology.activation?.childActivationRequiresSeparateAenAdoption !== true || canonicalJson(topology.activation.initiallyEligibleLogicalIds) !== canonicalJson(ROOTS)) throw new Error("TOPOLOGY_ACTIVATION_POLICY_INVALID");
  return topology;
}

export function topologySha256(topology) {
  validateTopology(topology);
  return sha256(canonicalJson(topology));
}

export function sessionFor(topology, endpoint) {
  validateTopology(topology);
  const { host, logicalId } = parseEndpoint(endpoint);
  const session = topology.hosts[host].sessions.find((item) => item.logicalId === logicalId);
  if (!session) throw new Error("TOPOLOGY_ENDPOINT_NOT_BOUND");
  return session;
}
