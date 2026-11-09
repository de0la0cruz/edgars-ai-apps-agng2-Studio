import { sign, verify } from "node:crypto";
import { canonicalJson, jcsCanonical, sha256 } from "./canonical.mjs";
import { PROTOCOL, ROOTS } from "./constants.mjs";
import { assertExactKeys, parseStrictJson } from "./security.mjs";

export function buildAgentCard(root, hostConfig, key) {
  if (!ROOTS.includes(root)) throw new Error("CARD_ROOT_INVALID");
  const peer = hostConfig.agentastic.roots[root];
  const url = `http://127.0.0.1:${peer.peerPort}/a2a`;
  const unsigned = {
    name: `AEN ${root} Sector 9 Peer`,
    description: `Digest-oriented local task peer for ${root}; carries no AEN custody or external-effect authority.`,
    version: "1.0.0",
    supportedInterfaces: [{ url, protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extensions: [{
        uri: "urn:agng:sector9:digest-reference:1.0",
        description: "Carries canonical task envelopes and Brotli content-addressed capsule references.",
        required: true,
        params: {
          protocol: PROTOCOL,
          rootId: root,
          endpointSubject: peer.endpointSubject,
          worktreeSha256: sha256(hostConfig.host.worktreeAbsPath),
          aenAuthorityGranted: false,
        }
      }],
      extendedAgentCard: false,
    },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: [{
      id: "agng-sector9-tasking",
      name: "AEN-bound compact peer tasking",
      description: "Accepts already-admitted AEN tasks and content-addressed context references.",
      tags: ["a2a", "aen", "software-development", "digest-context"]
    }],
  };
  const protectedHeader = Buffer.from(jcsCanonical({ alg: "EdDSA", kid: key.keyId, typ: "JOSE" })).toString("base64url");
  const payload = Buffer.from(jcsCanonical(unsigned)).toString("base64url");
  const signingInput = `${protectedHeader}.${payload}`;
  const signature = sign(null, Buffer.from(signingInput, "ascii"), key.privatePem).toString("base64url");
  return { ...unsigned, signatures: [{ protected: protectedHeader, signature }] };
}

export function verifyAgentCard(card, publicPem, expectedKeyId = null) {
  assertExactKeys(card, ["name", "description", "version", "supportedInterfaces", "capabilities", "defaultInputModes", "defaultOutputModes", "skills", "signatures"], [], "Agent card");
  assertExactKeys(card.capabilities, ["streaming", "pushNotifications", "extensions", "extendedAgentCard"], [], "Agent card capabilities");
  if (card.capabilities.streaming !== false || card.capabilities.pushNotifications !== false || card.capabilities.extendedAgentCard !== false || !Array.isArray(card.capabilities.extensions) || card.capabilities.extensions.length !== 1) throw new Error("CARD_CAPABILITIES_INVALID");
  agentCardEndpoint(card);
  if (!Array.isArray(card.signatures) || card.signatures.length !== 1) throw new Error("CARD_SIGNATURE_SET_INVALID");
  const { signatures, ...unsigned } = card;
  const cardSignature = signatures[0];
  assertExactKeys(cardSignature, ["protected", "signature"], [], "Agent card signature");
  if (!/^[A-Za-z0-9_-]{1,512}$/.test(cardSignature.protected) || !/^[A-Za-z0-9_-]{86}$/.test(cardSignature.signature)) throw new Error("CARD_SIGNATURE_ENCODING_INVALID");
  const protectedBytes = Buffer.from(cardSignature.protected, "base64url");
  if (protectedBytes.toString("base64url") !== cardSignature.protected) throw new Error("CARD_PROTECTED_HEADER_ENCODING_INVALID");
  const header = parseStrictJson(protectedBytes.toString("utf8"), "Agent Card JWS protected header");
  assertExactKeys(header, ["alg", "kid", "typ"], [], "Agent Card JWS protected header");
  if (header.alg !== "EdDSA" || header.typ !== "JOSE" || !/^sector9-(?:C0|A0|G0)-[0-9a-f]{16}$/.test(header.kid) || (expectedKeyId !== null && header.kid !== expectedKeyId)) throw new Error("CARD_PROTECTED_HEADER_INVALID");
  const payload = Buffer.from(jcsCanonical(unsigned)).toString("base64url");
  const signingInput = `${cardSignature.protected}.${payload}`;
  if (!verify(null, Buffer.from(signingInput, "ascii"), publicPem, Buffer.from(cardSignature.signature, "base64url"))) throw new Error("CARD_SIGNATURE_INVALID");
  return true;
}

export function agentCardEndpoint(card) {
  if (!Array.isArray(card.supportedInterfaces) || card.supportedInterfaces.length !== 1) throw new Error("CARD_INTERFACE_SET_INVALID");
  const descriptor = card.supportedInterfaces[0];
  assertExactKeys(descriptor, ["url", "protocolBinding", "protocolVersion"], [], "Agent card interface");
  if (descriptor.protocolBinding !== "JSONRPC" || descriptor.protocolVersion !== "1.0") throw new Error("CARD_INTERFACE_PROTOCOL_INVALID");
  let url;
  try { url = new URL(descriptor.url); } catch { throw new Error("CARD_INTERFACE_URL_INVALID"); }
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.pathname !== "/a2a" || url.username || url.password || url.search || url.hash) throw new Error("CARD_INTERFACE_NOT_STRICT_LOOPBACK");
  return url.href;
}

export function buildPeerRegistry(cards, keys) {
  const peers = {};
  for (const root of ROOTS) peers[root] = {
    keyId: keys[root].keyId,
    publicKeySha256: keys[root].publicKeySha256,
    publicKeyPem: keys[root].publicPem,
    cardSha256: sha256(canonicalJson(cards[root])),
    url: agentCardEndpoint(cards[root]),
  };
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_PEER_TRUST_REGISTRY",
    protocol: PROTOCOL,
    createdAtUtc: new Date().toISOString(),
    authorityGranted: false,
    peers,
  };
}
