import { generateEndpointKeyPair } from "../src/canonical.mjs";
import { bindTopology, ROOTS, topologySha256 } from "../src/contract.mjs";
import { createUnsignedActivation, signActivation } from "../src/activation.mjs";

export const SYNTHETIC_CHILDREN = ["A1", "A2", "A3", "C1", "G1", "G4"];

function uuid(hostIndex, itemIndex) {
  const tail = `${hostIndex}${itemIndex}`.padStart(12, "0");
  return `00000000-0000-4000-8000-${tail}`;
}

export function hostBinding(hostRole, children = SYNTHETIC_CHILDREN) {
  const logicalIds = [...ROOTS, ...children];
  const hostIndex = hostRole === "MINI" ? 1 : 2;
  const instance = `synthetic-${hostRole.toLowerCase()}-instance`;
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR11_HOST_BINDING",
    protocol: "AGNG-SECTOR11-DUAL-HOST-MIRROR/1.0.0",
    status: "HOST_PROVED_NOT_ACTIVE",
    hostRole,
    computerName: hostRole === "MINI" ? "Synthetic-Mini" : "Synthetic-Air",
    osUser: "agng_test",
    worktreeAbsPath: hostRole === "MINI" ? "/tmp/agng-test-mini" : "/tmp/agng-test-air",
    worktreeMode: hostRole === "MINI" ? "CANONICAL" : "DISPOSABLE_REPLICA",
    roleMapRelativePath: ".agentastic/role-map.v5-triad.json",
    roleMapSha256: `${hostIndex}`.repeat(64),
    agentasticInstanceSubject: instance,
    transport: { sshTarget: hostRole === "MINI" ? "relay@mini.test" : "relay@air.test", sshPort: 22, preferredLink: "THUNDERBOLT_IP_OR_PRIVATE_WIRED_LAN", fallbackLink: "TAILSCALE_DIRECT" },
    sessions: logicalIds.map((logicalId, index) => {
      const terminalId = uuid(hostIndex, index + 1);
      return { logicalId, terminalId, endpointSubject: `agentastic://${instance}/${terminalId}/${logicalId}`, providerLabelNonAuthoritative: logicalId.startsWith("A") ? "claude" : logicalId.startsWith("C") ? "codex" : "grok", expectedAenRootId: hostRole === "MINI" && ROOTS.includes(logicalId) ? logicalId : null };
    })
  };
}

export function topology() { return bindTopology(hostBinding("MINI"), hostBinding("AIR")); }

export function keysAndRegistry(bound, all = false) {
  const logicalIds = all ? [...bound.requiredRoots, ...bound.children] : bound.requiredRoots;
  const privateKeys = {};
  const keys = {};
  for (const host of ["MINI", "AIR"]) for (const logicalId of logicalIds) {
    const endpoint = `${host}/${logicalId}`;
    const key = generateEndpointKeyPair(endpoint);
    privateKeys[endpoint] = key;
    keys[endpoint] = { keyId: key.keyId, publicKeySha256: key.publicKeySha256, publicKeyPem: key.publicKeyPem };
  }
  return { privateKeys, registry: { schemaVersion: "1.0", documentClass: "SECTOR11_TRUST_REGISTRY", protocol: bound.protocol, status: "AEN_ADMITTED", topologySha256: topologySha256(bound), aenAdmissionPublicationId: "publication_synthetic_trust", aenAdmissionPublicationSha256: "c".repeat(64), keys } };
}

export function activation(bound, registry, privateKeys, now = new Date("2030-01-01T00:00:00.000Z"), phase = "ROOTS_ONLY") {
  const unsigned = createUnsignedActivation({ topology: bound, phase, aenActivationPublicationId: "publication_sector11_synthetic_test", aenActivationPublicationSha256: "a".repeat(64), ownerAuthorizationSha256: "b".repeat(64), ttlSeconds: 86_400, now });
  const signatures = ROOTS.map((root) => {
    const endpointId = `MINI/${root}`;
    return signActivation(unsigned, endpointId, privateKeys[endpointId], bound, { now });
  });
  return { ...unsigned, signatures };
}
