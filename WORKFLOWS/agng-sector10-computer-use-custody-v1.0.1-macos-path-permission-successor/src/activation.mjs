import { createPublicKey, verify } from "node:crypto";
import { resolve } from "node:path";

import { assertExactKeys, canonicalize, cloneJson, isSha256, sha256Bytes, sha256Json } from "./canonical.mjs";
import { CustodyEngine } from "./engine.mjs";
import { invariant } from "./errors.mjs";

function signatureBytes(value) {
  invariant(typeof value === "string" && /^[A-Za-z0-9_-]+$/u.test(value) && !value.includes("="), "ACTIVATION_SIGNATURE_INVALID", "Signature must be canonical unpadded base64url.");
  const bytes = Buffer.from(value, "base64url");
  invariant(bytes.length === 64 && bytes.toString("base64url") === value, "ACTIVATION_SIGNATURE_INVALID", "Expected one Ed25519 signature.");
  return bytes;
}

function verifyRootKey(entry, candidate) {
  assertExactKeys(entry, ["rootId", "endpointId", "keyId", "publicKeyPem", "selfSignatureBase64Url", "attestationEvidenceSha256"], "root key attestation");
  const expected = candidate.roots.find(({ rootId }) => rootId === entry.rootId);
  invariant(expected && expected.endpointId === entry.endpointId, "ROOT_KEY_ENDPOINT_MISMATCH", "Root key attestation endpoint is not the candidate endpoint.");
  invariant(typeof entry.keyId === "string" && /^[A-Za-z0-9._:-]{3,128}$/u.test(entry.keyId), "ROOT_KEY_ID_INVALID", "Root key ID is invalid.");
  invariant(typeof entry.publicKeyPem === "string" && entry.publicKeyPem.includes("BEGIN PUBLIC KEY") && entry.publicKeyPem.length <= 16_384, "ROOT_PUBLIC_KEY_INVALID", "Root public key is invalid.");
  invariant(isSha256(entry.attestationEvidenceSha256), "ROOT_KEY_EVIDENCE_INVALID", "Root key requires evidence digest.");
  let publicKey;
  let spkiDer;
  try { publicKey = createPublicKey(entry.publicKeyPem); }
  catch (error) { invariant(false, "ROOT_PUBLIC_KEY_INVALID", "Root public key could not be decoded as canonical SPKI.", { cause: error.message }); }
  invariant(publicKey.asymmetricKeyType === "ed25519", "ROOT_PUBLIC_KEY_NOT_ED25519", "Every accountable root key must be Ed25519.", { rootId: entry.rootId, asymmetricKeyType: publicKey.asymmetricKeyType });
  spkiDer = publicKey.export({ type: "spki", format: "der" });
  const signed = { rootId: entry.rootId, endpointId: entry.endpointId, keyId: entry.keyId, publicKeyPem: entry.publicKeyPem, attestationEvidenceSha256: entry.attestationEvidenceSha256, epochId: candidate.epochId };
  invariant(verify(null, Buffer.from(canonicalize(signed), "utf8"), publicKey, signatureBytes(entry.selfSignatureBase64Url)), "ROOT_KEY_SELF_SIGNATURE_INVALID", "Root did not prove possession of its private key.");
  return { ...entry, publicKeySpkiSha256: sha256Bytes(spkiDer) };
}

export function compileActiveConfiguration({ candidate, candidateConfigSha256, packageManifestSha256, ownerPublicKeyPem, authorizationRecord, now = new Date() }) {
  assertExactKeys(authorizationRecord, [
    "schemaVersion", "documentClass", "protocol", "ownerDecisionId", "candidateConfigSha256", "packageManifestSha256", "aenApprovalReceiptSha256",
    "ownerKeyId", "ownerPublicKeySpkiSha256", "issuedAtUtc", "expiresAtUtc", "authorizedResourceIds", "authorizedDynamicResources", "rootKeys", "enforcementByResource", "ownerSignatureBase64Url"
  ], "activation authorization");
  invariant(authorizationRecord.schemaVersion === "1.0" && authorizationRecord.documentClass === "SECTOR10_ACTIVE_RUNTIME_AUTHORIZATION" && authorizationRecord.protocol === candidate.protocol, "ACTIVATION_IDENTITY_INVALID", "Activation record identity is invalid.");
  invariant(authorizationRecord.candidateConfigSha256 === candidateConfigSha256 && authorizationRecord.packageManifestSha256 === packageManifestSha256, "ACTIVATION_PACKAGE_BINDING_MISMATCH", "Activation record does not bind exact candidate bytes.");
  invariant(isSha256(candidateConfigSha256) && isSha256(packageManifestSha256) && isSha256(authorizationRecord.aenApprovalReceiptSha256), "ACTIVATION_DIGEST_INVALID", "Activation record contains an invalid digest.");
  invariant(typeof authorizationRecord.ownerKeyId === "string" && /^[A-Za-z0-9][A-Za-z0-9._:@+-]{2,127}$/u.test(authorizationRecord.ownerKeyId), "OWNER_KEY_ID_INVALID", "Activation must bind a bounded procedural Owner key identifier.");
  let ownerPublicKey;
  let ownerSpkiDer;
  try { ownerPublicKey = createPublicKey(ownerPublicKeyPem); }
  catch (error) { invariant(false, "OWNER_PUBLIC_KEY_INVALID", "Supplied Owner public key could not be decoded as SPKI.", { cause: error.message }); }
  invariant(ownerPublicKey.asymmetricKeyType === "ed25519", "OWNER_PUBLIC_KEY_NOT_ED25519", "Owner activation key must be Ed25519.", { asymmetricKeyType: ownerPublicKey.asymmetricKeyType });
  ownerSpkiDer = ownerPublicKey.export({ type: "spki", format: "der" });
  const ownerPublicKeySpkiSha256 = sha256Bytes(ownerSpkiDer);
  invariant(authorizationRecord.ownerPublicKeySpkiSha256 === ownerPublicKeySpkiSha256, "OWNER_KEY_BINDING_MISMATCH", "Activation record does not bind the exact supplied Owner SPKI key bytes.");
  const issued = Date.parse(authorizationRecord.issuedAtUtc);
  const expires = Date.parse(authorizationRecord.expiresAtUtc);
  invariant(Number.isFinite(issued) && Number.isFinite(expires) && issued <= now.getTime() + 30_000 && expires > now.getTime() && expires - issued <= 86_400_000, "ACTIVATION_TIME_INVALID", "Activation record time window is invalid.");
  const availableResources = new Set(candidate.resourceCatalog.map(({ resourceId }) => resourceId));
  invariant(Array.isArray(authorizationRecord.authorizedResourceIds) && authorizationRecord.authorizedResourceIds.length > 0 && new Set(authorizationRecord.authorizedResourceIds).size === authorizationRecord.authorizedResourceIds.length, "ACTIVATION_RESOURCE_SET_INVALID", "Activation requires a unique non-empty resource set.");
  for (const resourceId of authorizationRecord.authorizedResourceIds) invariant(availableResources.has(resourceId) && !resourceId.endsWith(":*"), "ACTIVATION_RESOURCE_NOT_STATIC", "authorizedResourceIds may name only exact static candidate resources.", { resourceId });
  invariant(Array.isArray(authorizationRecord.authorizedDynamicResources), "ACTIVATION_DYNAMIC_RESOURCE_SET_INVALID", "Activation must include a closed authorizedDynamicResources array, which may be empty.");
  const dynamicCompiler = new CustodyEngine(candidate);
  const compiledDynamicResources = [];
  for (const entry of authorizationRecord.authorizedDynamicResources) {
    assertExactKeys(entry, [
      "resourceId", "templateId", "capacity", "allowedModes", "metadata", "registrationEvidenceSha256",
      "registrationRootId", "registrationEndpointId", "workOrderId", "taskId", "protocolEpoch", "aenBindingSha256"
    ], "authorized dynamic resource");
    invariant(entry.templateId === "FILESET:*", "ACTIVATION_DYNAMIC_TEMPLATE_NOT_ADMITTED", "Sector 10 v1 ACTIVE admits exact Owner-signed FILESET instances only; process groups and external effects remain parked.");
    const root = candidate.roots.find(({ rootId }) => rootId === entry.registrationRootId);
    invariant(root && root.endpointId === entry.registrationEndpointId, "ACTIVATION_DYNAMIC_ROOT_MISMATCH", "Authorized FILESET registration must bind one exact configured root endpoint.");
    invariant(entry.protocolEpoch === candidate.epochId, "ACTIVATION_DYNAMIC_EPOCH_MISMATCH", "Authorized FILESET registration must bind the active protocol epoch.");
    invariant(typeof entry.workOrderId === "string" && /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,191}$/u.test(entry.workOrderId) && typeof entry.taskId === "string" && /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,191}$/u.test(entry.taskId) && isSha256(entry.aenBindingSha256), "ACTIVATION_DYNAMIC_AEN_BINDING_INVALID", "Authorized FILESET registration requires exact work-order, task, and AEN evidence binding.");
    dynamicCompiler.registerResourceInstance({
      resourceId: entry.resourceId,
      templateId: entry.templateId,
      capacity: entry.capacity,
      allowedModes: entry.allowedModes,
      metadata: cloneJson(entry.metadata),
      registrationEvidenceSha256: entry.registrationEvidenceSha256
    });
    const compiled = cloneJson(dynamicCompiler.resources.get(entry.resourceId));
    compiledDynamicResources.push({
      resourceId: compiled.resourceId,
      kind: compiled.kind,
      capacity: compiled.capacity,
      allowedModes: compiled.allowedModes,
      templateId: entry.templateId,
      metadata: compiled.metadata,
      registrationDigest: compiled.registrationDigest,
      registrationAuthority: {
        rootId: entry.registrationRootId,
        endpointId: entry.registrationEndpointId,
        workOrderId: entry.workOrderId,
        taskId: entry.taskId,
        protocolEpoch: entry.protocolEpoch,
        aenBindingSha256: entry.aenBindingSha256
      }
    });
  }
  invariant(new Set(compiledDynamicResources.map(({ resourceId }) => resourceId)).size === compiledDynamicResources.length, "ACTIVATION_DYNAMIC_RESOURCE_SET_INVALID", "Authorized dynamic resource IDs must be unique.");
  const exactAuthorizedResourceIds = [...authorizationRecord.authorizedResourceIds, ...compiledDynamicResources.map(({ resourceId }) => resourceId)];
  invariant(new Set(exactAuthorizedResourceIds).size === exactAuthorizedResourceIds.length, "ACTIVATION_RESOURCE_SET_INVALID", "Static and exact dynamic authorization resource IDs must not overlap.");
  invariant(Array.isArray(authorizationRecord.enforcementByResource) && authorizationRecord.enforcementByResource.length === exactAuthorizedResourceIds.length, "ACTIVATION_ENFORCEMENT_MATRIX_INVALID", "Activation requires exactly one enforcement entry per static or exact dynamic resource.");
  const enforcementIds = new Set();
  for (const entry of authorizationRecord.enforcementByResource) {
    assertExactKeys(entry, ["resourceId", "level", "bypassCount", "evidenceSha256"], "resource enforcement entry");
    invariant(exactAuthorizedResourceIds.includes(entry.resourceId) && !enforcementIds.has(entry.resourceId), "ACTIVATION_ENFORCEMENT_MATRIX_INVALID", "Enforcement matrix must match the authorized resource set exactly and uniquely.", { resourceId: entry.resourceId });
    enforcementIds.add(entry.resourceId);
    invariant(["COOPERATIVE_FENCED", "MEDIATED"].includes(entry.level), "ACTIVATION_LEVEL_INVALID", "Sector 10 v1 activation supports cooperative or proved mediated status only.");
    invariant(Number.isSafeInteger(entry.bypassCount) && entry.bypassCount >= 0, "BYPASS_COUNT_INVALID", "Per-resource bypass count is invalid.");
    invariant(isSha256(entry.evidenceSha256), "ACTIVATION_DIGEST_INVALID", "Every resource enforcement entry requires an evidence digest.");
    if (entry.level === "MEDIATED") invariant(entry.bypassCount === 0, "MEDIATED_WITH_BYPASS", "Mediated status requires per-resource bypassCount=0 evidence.");
  }
  invariant(enforcementIds.size === exactAuthorizedResourceIds.length, "ACTIVATION_ENFORCEMENT_MATRIX_INVALID", "Enforcement matrix does not cover every authorized resource.");
  const enforcementByResource = cloneJson(authorizationRecord.enforcementByResource).sort((a, b) => a.resourceId.localeCompare(b.resourceId));
  const weakestEnforcementLevel = enforcementByResource.some(({ level }) => level === "COOPERATIVE_FENCED") ? "COOPERATIVE_FENCED" : "MEDIATED";
  invariant(Array.isArray(authorizationRecord.rootKeys) && authorizationRecord.rootKeys.length === 3, "ROOT_KEY_SET_INVALID", "Activation requires three root key attestations.");
  const rootKeys = authorizationRecord.rootKeys.map((entry) => verifyRootKey(entry, candidate));
  invariant(JSON.stringify(rootKeys.map(({ rootId }) => rootId).sort()) === JSON.stringify(["A0", "C0", "G0"]), "ROOT_KEY_SET_INVALID", "Root key set must be exactly A0/C0/G0.");
  invariant(new Set(rootKeys.map(({ keyId }) => keyId)).size === 3, "ROOT_KEY_SEPARATION_INVALID", "A0/C0/G0 must use three distinct key IDs.");
  invariant(new Set(rootKeys.map(({ publicKeySpkiSha256 }) => publicKeySpkiSha256)).size === 3, "ROOT_KEY_SEPARATION_INVALID", "A0/C0/G0 must use three cryptographically distinct Ed25519 public keys.");
  invariant(!rootKeys.some(({ publicKeySpkiSha256 }) => publicKeySpkiSha256 === ownerPublicKeySpkiSha256), "OWNER_ROOT_KEY_ALIAS_FORBIDDEN", "Owner and accountable roots must use four cryptographically distinct Ed25519 SPKIs.");
  const unsigned = { ...authorizationRecord };
  delete unsigned.ownerSignatureBase64Url;
  invariant(typeof ownerPublicKeyPem === "string" && ownerPublicKeyPem.includes("BEGIN PUBLIC KEY"), "OWNER_PUBLIC_KEY_INVALID", "Owner public key is invalid.");
  invariant(verify(null, Buffer.from(canonicalize(unsigned), "utf8"), ownerPublicKey, signatureBytes(authorizationRecord.ownerSignatureBase64Url)), "OWNER_ACTIVATION_SIGNATURE_INVALID", "Owner activation signature did not verify.");
  const recordSha256 = sha256Json(authorizationRecord);
  const verification = {
    recordSha256,
    candidateConfigSha256,
    packageManifestSha256,
    aenApprovalReceiptSha256: authorizationRecord.aenApprovalReceiptSha256,
    ownerKeyId: authorizationRecord.ownerKeyId,
    ownerPublicKeySpkiSha256,
    rootKeyIds: rootKeys.map(({ rootId, keyId, publicKeySpkiSha256 }) => ({ rootId, keyId, publicKeySpkiSha256 })),
    authorizedResourceIds: exactAuthorizedResourceIds,
    authorizedDynamicResourcesSha256: sha256Json(authorizationRecord.authorizedDynamicResources),
    enforcementByResource,
    weakestEnforcementLevel,
    // Configuration compilation must be reproducible at materialization and
    // cutover. The live verification clock is used above for freshness, but
    // volatile local wall time is never embedded in the compiled bytes.
    authorizationIssuedAtUtc: authorizationRecord.issuedAtUtc
  };
  const active = cloneJson(candidate);
  active.runtimeMode = "ACTIVE";
  active.allowActivation = true;
  // ACTIVE never consumes the candidate/shadow engine journal. The successor
  // gets a content-addressed journal namespace bound to the exact Owner
  // authorization; same-config restarts preserve pending/unknown state there,
  // while cross-config state can never be reinterpreted as newly authorized.
  active.journalDirectory = resolve(candidate.worktreeAbsPath, ".agng/state/sector10/journal-active", recordSha256);
  active.ownerActivationPublicKeyPem = ownerPublicKeyPem;
  active.roots = active.roots.map((root) => ({ ...root, publicKeyPem: rootKeys.find((entry) => entry.rootId === root.rootId).publicKeyPem }));
  // v1 activation strips every ambient template. It then materializes only
  // the exact FILESET definitions carried in the Owner-signed authorization,
  // each bound to a root/task/epoch/AEN record and an enforcement row.
  active.resourceCatalog = active.resourceCatalog.filter(({ resourceId, kind }) => kind !== "DYNAMIC_TEMPLATE" && authorizationRecord.authorizedResourceIds.includes(resourceId));
  active.resourceCatalog.push(...compiledDynamicResources);
  active.activation = {
    recordSha256,
    verificationReceiptSha256: sha256Json(verification),
    activatedAtUtc: authorizationRecord.issuedAtUtc,
    authorizationStrength: "PROCEDURAL_OWNER_KEY_SIGNATURE_OPAQUE_AEN_RECEIPT_DIGEST",
    ownerKeyId: authorizationRecord.ownerKeyId,
    ownerPublicKeySpkiSha256,
    enforcementByResource,
    weakestEnforcementLevel,
    aenApprovalReceiptSha256: authorizationRecord.aenApprovalReceiptSha256
  };
  return { activeConfiguration: active, verification };
}
