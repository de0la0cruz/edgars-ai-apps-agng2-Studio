import { lstatSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, sha256 } from "./canonical.mjs";
import { HANDOFF_FLAGS, SHA256_RE } from "./constants.mjs";
import { routeTargets } from "./handoff.mjs";
import { assertExactKeys, parseStrictJson } from "./security.mjs";
import { verifySignedDecisionObject } from "./trust.mjs";

export async function verifyHandoffDirectory(configuration, directory, expectedRecipient) {
  if (!configuration.trust) throw new Error("GATEWAY_TRUST_BOUNDARY_UNAVAILABLE");
  if (!['A0', 'G0', 'A1'].includes(expectedRecipient)) throw new Error("EXPECTED_RECIPIENT_REQUIRED");
  const handoffPath = resolve(directory, "handoff.v2.json");
  const readyPath = resolve(directory, ".ready");
  for (const path of [directory, handoffPath, readyPath]) {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || (path === directory ? !stat.isDirectory() : !stat.isFile()) || (path !== directory && (stat.nlink !== 1 || stat.uid !== configuration.trust.c0Uid))) throw new Error("HANDOFF_PROVENANCE_INVALID");
  }
  const bytes = await readFile(handoffPath);
  if (bytes.length > 131072) throw new Error("HANDOFF_OVERSIZE");
  const digest = sha256(bytes);
  if ((await readFile(readyPath, "utf8")).trim() !== digest) throw new Error("HANDOFF_READY_DIGEST_MISMATCH");
  const handoff = parseStrictJson(bytes.toString("utf8"), "Owner mobile handoff");
  assertExactKeys(handoff, [
    "schemaVersion", "documentClass", "protocol", "requestId", "correlationId", "originEndpoint", "accountableRoot", "recipientEndpoint",
    "effectClass", "ownerMobileTerminal", "route", "subjectSummary", "subjectSha256", "targetScopeSha256", "exactTarget", "aenRequestId",
    "a1PenBinding", "a1PenBindingSha256", "responseBody", "responseBodySha256", "mobileDecisionProof", "artifacts", "externalEffectStillRequires",
    "modifiedBytesRequireNewRequest", ...Object.keys(HANDOFF_FLAGS),
  ], [], "Owner mobile handoff");
  if (handoff.schemaVersion !== "2.0" || handoff.accountableRoot !== "C0" || handoff.recipientEndpoint !== expectedRecipient || handoff.requestId !== handoff.correlationId || handoff.ownerMobileTerminal !== "OWNER_MOBILE_DECISION_APPROVED") throw new Error("HANDOFF_IDENTITY_OR_TERMINAL_INVALID");
  for (const [key, value] of Object.entries(HANDOFF_FLAGS)) if (handoff[key] !== value) throw new Error("HANDOFF_AUTHORITY_FLAGS_INVALID");
  const proof = handoff.mobileDecisionProof;
  assertExactKeys(proof, ["signedDecision", "signedDecisionSha256", "signerPublicKeySha256", "rootTrustSha256", "verificationRequiredBeforeClassification"], [], "Mobile decision proof");
  if (!SHA256_RE.test(proof.signedDecisionSha256) || sha256(canonicalJson(proof.signedDecision)) !== proof.signedDecisionSha256 || proof.signedDecisionSha256 !== handoff.artifacts.signedDecisionSha256 || proof.signerPublicKeySha256 !== configuration.trust.decisionPublicKeySha256 || proof.rootTrustSha256 !== configuration.trust.sha256 || proof.verificationRequiredBeforeClassification !== true) throw new Error("HANDOFF_DECISION_PROOF_BINDING_INVALID");
  const verified = verifySignedDecisionObject(proof.signedDecision, configuration, configuration.trust, { requestId: handoff.requestId, requestSha256: handoff.artifacts.requestSha256 });
  if (verified.payload.testOnly || verified.payload.status !== "APPROVED" || verified.payload.terminal !== handoff.ownerMobileTerminal || verified.payload.canonicalRoute !== handoff.route || !routeTargets(handoff.route).includes(expectedRecipient)) throw new Error("HANDOFF_SIGNED_ROUTE_NOT_APPROVED_FOR_RECIPIENT");
  const request = verified.request;
  const expectedClass = handoff.route === "ROUTE:TRIAD" ? "C0_TO_TRIAD_OWNER_MOBILE_ROUTED_HANDOFF" : ({ A0: "C0_TO_A0_OWNER_MOBILE_ROUTED_HANDOFF", G0: "C0_TO_G0_OWNER_MOBILE_ROUTED_HANDOFF", A1: "C0_TO_A1_OWNER_MOBILE_ROUTED_HANDOFF" })[expectedRecipient];
  const expectedOrigin = `agentastic://${configuration.host.agentastic.instanceId}/${configuration.host.agentastic.terminals.C0}/C0`;
  const remaining = ["fresh aen_status and current custody", "all exact surface E-gates", "interactive untagged Owner TUI approval when applicable", "independent readback"];
  assertExactKeys(handoff.artifacts, ["requestSha256", "responseSha256", "signedDecisionSha256", "rootTrustSha256", "admissionContextSha256"], [], "Handoff artifacts");
  if (handoff.documentClass !== expectedClass || handoff.protocol !== configuration.host.protocol || handoff.originEndpoint !== expectedOrigin || request.effectClass !== handoff.effectClass || request.subjectSummary !== handoff.subjectSummary || request.subjectSha256 !== handoff.subjectSha256 || request.targetScopeSha256 !== handoff.targetScopeSha256 || request.exactTarget !== handoff.exactTarget || request.aenRequestId !== handoff.aenRequestId || verified.payload.response.body !== handoff.responseBody || verified.payload.bodySha256 !== handoff.responseBodySha256 || handoff.artifacts.responseSha256 !== sha256(canonicalJson(verified.payload.response)) || handoff.artifacts.rootTrustSha256 !== configuration.trust.sha256 || !SHA256_RE.test(handoff.artifacts.admissionContextSha256) || canonicalJson(handoff.externalEffectStillRequires) !== canonicalJson(remaining) || handoff.modifiedBytesRequireNewRequest !== false) throw new Error("HANDOFF_SIGNED_CONTENT_MISMATCH");
  if (request.a1) {
    if (sha256(canonicalJson(request.a1)) !== handoff.a1PenBindingSha256 || canonicalJson(request.a1) !== canonicalJson(handoff.a1PenBinding)) throw new Error("HANDOFF_A1_PEN_BINDING_INVALID");
  } else if (handoff.a1PenBinding !== null || handoff.a1PenBindingSha256 !== null) throw new Error("HANDOFF_UNEXPECTED_A1_PEN_BINDING");
  return {
    terminal: "MOBILE_HANDOFF_SIGNATURE_VERIFIED_NONAUTHORITATIVE",
    requestId: handoff.requestId,
    recipient: expectedRecipient,
    handoffSha256: digest,
    signedDecisionSha256: proof.signedDecisionSha256,
    localHandoffOnly: true,
    requiresFreshAenStatusAndCustody: true,
    externalEffectsAuthorized: false,
    e4Established: false,
    custodyTransferred: false,
    semanticOutcomeEstablished: false,
  };
}
