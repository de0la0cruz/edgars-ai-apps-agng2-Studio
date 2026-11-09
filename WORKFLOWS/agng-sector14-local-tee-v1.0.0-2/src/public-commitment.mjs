import {
  AGGREGATE_PUBLIC_ALLOWLIST,
  ASSURANCE_PROFILE,
  PER_ROOT_PUBLIC_ALLOWLIST,
  PUBLIC_COMMITMENT_SCHEMA,
} from './constants.mjs';
import { canonicalLine, digestCanonical } from './canonical.mjs';
import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { sha256Hex } from './canonical.mjs';
import { assertExternalPostcheck } from './crypto.mjs';
import { expectedLocalState, isChainFinalGreen } from './validation.mjs';

const FORBIDDEN_PUBLIC_KEYS = new Set([
  'endpoint_subject_digest', 'session_binding_digest', 'runner_executable_digest',
  'runner_config_digest', 'attestor_executable_digest', 'coordinator_executable_digest',
  'watchdog_executable_digest', 'runtime_config_digest', 'attested_component_tree_digest',
  'package_manifest_digest', 'public_key_spki_der_base64', 'value_base64',
  'hardware_model', 'os_build', 'boot_session_id',
]);
const HEX64 = /^[0-9a-f]{64}$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const CHAIN_ID = /^[A-Za-z0-9._-]{1,160}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

function requireDigest(value, label) {
  if (typeof value !== 'string' || !HEX64.test(value)) throw new Error(`${label} must be 64 lowercase hex`);
}

export function validateRootPublicCommitment(commitment) {
  assertExactPublicFields(commitment, PER_ROOT_PUBLIC_ALLOWLIST, 'per-root commitment');
  const { commitment_digest: claimed, ...body } = commitment;
  if (commitment.schema !== PUBLIC_COMMITMENT_SCHEMA || commitment.assurance_profile !== ASSURANCE_PROFILE ||
      digestCanonical(body) !== claimed || !['A0', 'C0', 'G0'].includes(commitment.root_id) ||
      !DECIMAL.test(commitment.sequence) || !DECIMAL.test(commitment.aen_fence) ||
      !DECIMAL.test(commitment.aen_event_head_sequence) ||
      commitment.local_state !== 'LOCAL_HW_GREEN' || commitment.postcheck_state !== 'LOCAL_HW_GREEN') {
    throw new Error('Per-root public commitment is not an exact locally-green Sector14 commitment');
  }
  for (const key of [
    'attestation_digest', 'signed_request_digest', 'signer_key_fingerprint', 'host_id_digest',
    'host_binding_digest', 'boot_session_digest', 'policy_digest', 'evidence_manifest_digest',
    'aen_event_head_digest', 'commitment_digest',
  ]) requireDigest(commitment[key], `commitment.${key}`);
  assertExactPublicFields(commitment.predecessor_chain_anchor, ['state', 'chain_id', 'height', 'block_hash'], 'predecessor chain anchor');
  if (commitment.predecessor_chain_anchor.state !== 'PREDECESSOR_CHAIN_FINAL_GREEN' ||
      !DECIMAL.test(commitment.predecessor_chain_anchor.height)) {
    throw new Error('Publishable root commitment requires a green finalized predecessor anchor');
  }
  requireDigest(commitment.predecessor_chain_anchor.block_hash, 'predecessor_chain_anchor.block_hash');
  return commitment;
}

export function validateAggregatePublicCommitment(aggregate) {
  assertExactPublicFields(aggregate, AGGREGATE_PUBLIC_ALLOWLIST, 'aggregate commitment');
  const { aggregate_commitment_digest: claimed, ...body } = aggregate;
  if (aggregate.schema !== 'agng.sector14.aggregate-public-commitment.v1' ||
      aggregate.assurance_profile !== ASSURANCE_PROFILE || digestCanonical(body) !== claimed ||
      aggregate.chain_state !== 'CHAIN_PENDING' ||
      aggregate.aggregate_state !== 'AEN_HOURLY_ATTESTATION_LOCAL_GREEN_CHAIN_PENDING' ||
      !DECIMAL.test(aggregate.sequence) || !DECIMAL.test(aggregate.aen_fence) ||
      !DECIMAL.test(aggregate.aen_event_head_sequence)) {
    throw new Error('Aggregate is not an exact locally-green chain-pending Sector14 commitment');
  }
  for (const key of ['boot_session_digest', 'signer_key_fingerprint', 'host_binding_digest', 'policy_digest', 'evidence_manifest_digest', 'aen_event_head_digest', 'aggregate_commitment_digest']) {
    requireDigest(aggregate[key], `aggregate.${key}`);
  }
  if (!Array.isArray(aggregate.root_commitment_digests) || aggregate.root_commitment_digests.length !== 3) {
    throw new Error('Aggregate root membership must contain exactly three roots');
  }
  const roots = [...aggregate.root_commitment_digests].sort((a, b) => a.root_id.localeCompare(b.root_id));
  if (roots.map((item) => item.root_id).join('|') !== 'A0|C0|G0') throw new Error('Aggregate root membership must be exact A0/C0/G0');
  for (const item of roots) {
    assertExactPublicFields(item, ['root_id', 'commitment_digest', 'local_state'], 'aggregate root member');
    requireDigest(item.commitment_digest, `aggregate.root.${item.root_id}.commitment_digest`);
    if (item.local_state !== 'LOCAL_HW_GREEN') throw new Error('Aggregate root membership must be locally green');
  }
  assertExactPublicFields(aggregate.predecessor_chain_anchor, ['state', 'chain_id', 'height', 'block_hash'], 'aggregate predecessor chain anchor');
  if (aggregate.predecessor_chain_anchor.state !== 'PREDECESSOR_CHAIN_FINAL_GREEN' ||
      !DECIMAL.test(aggregate.predecessor_chain_anchor.height)) throw new Error('Aggregate predecessor chain anchor is not final green');
  requireDigest(aggregate.predecessor_chain_anchor.block_hash, 'aggregate.predecessor_chain_anchor.block_hash');
  assertProjectionSize(aggregate, 8192);
  return aggregate;
}

export function createPublicCommitment(envelope, options = {}) {
  const receipt = assertExternalPostcheck(envelope, options.postcheckReceipt, options);
  const request = envelope.signed_request;
  const chain = envelope.evidence_manifest.chain_finality;
  const commitment = {
    schema: PUBLIC_COMMITMENT_SCHEMA,
    assurance_profile: ASSURANCE_PROFILE,
    attestation_digest: receipt.attestation_digest,
    signed_request_digest: receipt.signed_request_digest,
    signer_key_fingerprint: receipt.signer_key_fingerprint,
    host_id_digest: digestCanonical(envelope.evidence_manifest.host.host_id),
    host_binding_digest: request.host_binding_digest,
    boot_session_digest: digestCanonical(request.boot_session_id),
    slot_id: request.slot_id,
    root_id: request.root_id,
    sequence: request.sequence,
    observed_utc: request.observed_utc,
    local_state: receipt.state,
    postcheck_state: receipt.state,
    policy_digest: request.policy_digest,
    evidence_manifest_digest: request.evidence_manifest_digest,
    aen_epoch_id: request.aen_epoch_id,
    aen_fence: request.aen_fence,
    aen_event_head_sequence: request.aen_event_head_sequence,
    aen_event_head_digest: request.aen_event_head_digest,
    predecessor_chain_anchor: {
      state: isChainFinalGreen(chain) ? 'PREDECESSOR_CHAIN_FINAL_GREEN' : 'PREDECESSOR_CHAIN_FINAL_RED',
      chain_id: request.chain_id,
      height: request.finalized_height,
      block_hash: request.finalized_block_hash,
    },
  };
  const complete = { ...commitment, commitment_digest: digestCanonical(commitment) };
  assertPublicCommitmentRedacted(complete);
  assertExactPublicFields(complete, PER_ROOT_PUBLIC_ALLOWLIST, 'per-root commitment');
  assertPrivateProjectionSafety(complete, envelope, options.policy);
  return complete;
}

export function createAggregatePublicCommitment(rootCommitments) {
  if (!Array.isArray(rootCommitments) || rootCommitments.length !== 3) {
    throw new Error('Aggregate commitment requires exactly three root commitments');
  }
  const sorted = [...rootCommitments].sort((a, b) => a.root_id.localeCompare(b.root_id));
  sorted.forEach(validateRootPublicCommitment);
  const expected = ['A0', 'C0', 'G0'];
  if (sorted.some((item, index) => item.root_id !== expected[index])) {
    throw new Error('Aggregate commitment requires A0, C0, and G0 exactly once');
  }
  const first = sorted[0];
  const commonFields = [
    'slot_id', 'sequence', 'boot_session_digest', 'aen_epoch_id', 'aen_fence',
    'aen_event_head_sequence', 'aen_event_head_digest',
    'signer_key_fingerprint', 'host_binding_digest', 'policy_digest', 'evidence_manifest_digest',
  ];
  for (const field of commonFields) {
    if (sorted.some((item) => item[field] !== first[field])) {
      throw new Error(`Aggregate root commitments must share ${field}`);
    }
  }
  const chainFields = ['chain_id', 'height', 'block_hash', 'state'];
  for (const field of chainFields) {
    if (sorted.some((item) => item.predecessor_chain_anchor[field] !== first.predecessor_chain_anchor[field])) {
      throw new Error(`Aggregate root commitments must share predecessor_chain_anchor.${field}`);
    }
  }
  if (sorted.some((item) => item.postcheck_state !== 'LOCAL_HW_GREEN')) {
    throw new Error('Aggregate root commitments require LOCAL_HW_GREEN postcheck for every root');
  }
  const aggregate = {
    schema: 'agng.sector14.aggregate-public-commitment.v1',
    assurance_profile: ASSURANCE_PROFILE,
    slot_id: first.slot_id,
    sequence: first.sequence,
    boot_session_digest: first.boot_session_digest,
    signer_key_fingerprint: first.signer_key_fingerprint,
    host_binding_digest: first.host_binding_digest,
    aen_epoch_id: first.aen_epoch_id,
    aen_fence: first.aen_fence,
    aen_event_head_sequence: first.aen_event_head_sequence,
    aen_event_head_digest: first.aen_event_head_digest,
    policy_digest: first.policy_digest,
    evidence_manifest_digest: first.evidence_manifest_digest,
    predecessor_chain_anchor: first.predecessor_chain_anchor,
    chain_state: 'CHAIN_PENDING',
    root_commitment_digests: sorted.map((item) => ({
      root_id: item.root_id,
      commitment_digest: item.commitment_digest,
      local_state: item.local_state,
    })),
    aggregate_state: sorted.every((item) => item.local_state === 'LOCAL_HW_GREEN')
      ? 'AEN_HOURLY_ATTESTATION_LOCAL_GREEN_CHAIN_PENDING'
      : 'AEN_HOURLY_ATTESTATION_LOCAL_RED_CHAIN_PENDING',
  };
  const complete = { ...aggregate, aggregate_commitment_digest: digestCanonical(aggregate) };
  return validateAggregatePublicCommitment(complete);
}

export function finalizeAggregate(aggregate, finalityReceipt, sector12Validation, options = {}) {
  validateAggregatePublicCommitment(aggregate);
  const required = [
    'schema', 'aggregate_commitment_digest', 'status', 'chain_id', 'height',
    'block_hash', 'app_hash', 'tx_hash', 'committed_code',
    'application_readback_verified', 'header_app_hash_verified', 'sector12_5_observed_at_utc',
    'sector12_5_binding_digest', 'sector12_5_full_finality_receipt_digest',
    'sector12_5_validation_bundle_digest', 'sector12_5_release_digest',
    'sector12_5_attempt_digest',
  ];
  if (!finalityReceipt || typeof finalityReceipt !== 'object' || Array.isArray(finalityReceipt) ||
      Object.keys(finalityReceipt).sort().join('|') !== [...required].sort().join('|')) {
    throw new Error('Current-slot finality receipt has missing or extra fields');
  }
  if (finalityReceipt.schema !== 'agng.sector14.aggregate-chain-finality-receipt.v1' ||
      finalityReceipt.aggregate_commitment_digest !== aggregate.aggregate_commitment_digest) {
    throw new Error('Current-slot finality receipt does not bind the aggregate commitment');
  }
  for (const key of [
    'aggregate_commitment_digest', 'block_hash', 'app_hash', 'tx_hash',
    'sector12_5_binding_digest', 'sector12_5_full_finality_receipt_digest',
    'sector12_5_validation_bundle_digest', 'sector12_5_release_digest',
    'sector12_5_attempt_digest',
  ]) requireDigest(finalityReceipt[key], `finalityReceipt.${key}`);
  if (!CHAIN_ID.test(finalityReceipt.chain_id) || !DECIMAL.test(finalityReceipt.height) ||
      BigInt(finalityReceipt.height) < 1n || !UTC.test(finalityReceipt.sector12_5_observed_at_utc) ||
      !Number.isFinite(Date.parse(finalityReceipt.sector12_5_observed_at_utc)) ||
      finalityReceipt.status !== 'CHAIN_FINAL_GREEN' || finalityReceipt.committed_code !== 0 ||
      finalityReceipt.application_readback_verified !== true ||
      finalityReceipt.header_app_hash_verified !== true) {
    throw new Error('Current-slot finality receipt is not strict typed CHAIN_FINAL_GREEN evidence');
  }
  const validationKeys = ['schema', 'payload', 'signer', 'signature'];
  if (!sector12Validation || typeof sector12Validation !== 'object' ||
      Object.keys(sector12Validation).sort().join('|') !== [...validationKeys].sort().join('|') ||
      sector12Validation.schema !== 'agng.sector12_5.signed-finality-validation.v1') {
    throw new Error('Bound Sector 12.5 finality validation is required');
  }
  const hostBinding = options.hostBindingDocument;
  if (!hostBinding || digestCanonical(hostBinding) !== aggregate.host_binding_digest) {
    throw new Error('Finality validation requires the exact aggregate-bound host binding');
  }
  const admission = options.aggregateAdmissionProof;
  const admissionKeys = ['schema', 'payload', 'signer', 'signature'];
  if (!admission || Object.keys(admission).sort().join('|') !== [...admissionKeys].sort().join('|') ||
      admission.schema !== 'agng.sector14.g0-aggregate-admission-proof.v1') {
    throw new Error('Signed authenticated G0 aggregate-admission proof is required');
  }
  const admissionPayloadKeys = [
    'protocol', 'state', 'aggregate_commitment_digest', 'host_binding_digest',
    'slot_id', 'sequence', 'root_commitment_digests', 'aen_epoch_id', 'aen_fence',
    'aen_event_head_sequence', 'aen_event_head_digest', 'aen_admission_event_digest',
    'g0_writer_binding_digest', 'admission_receipt_digest',
  ];
  const admissionPayload = admission.payload;
  if (!admissionPayload || Object.keys(admissionPayload).sort().join('|') !== [...admissionPayloadKeys].sort().join('|') ||
      admissionPayload.protocol !== 'AGNG-SECTOR14-G0-AGGREGATE-ADMISSION/1.0' ||
      admissionPayload.state !== 'G0_AGGREGATE_ADMITTED' ||
      admissionPayload.aggregate_commitment_digest !== aggregate.aggregate_commitment_digest ||
      admissionPayload.host_binding_digest !== aggregate.host_binding_digest ||
      admissionPayload.slot_id !== aggregate.slot_id || admissionPayload.sequence !== aggregate.sequence ||
      admissionPayload.aen_epoch_id !== aggregate.aen_epoch_id || admissionPayload.aen_fence !== aggregate.aen_fence ||
      admissionPayload.aen_event_head_sequence !== aggregate.aen_event_head_sequence ||
      admissionPayload.aen_event_head_digest !== aggregate.aen_event_head_digest ||
      digestCanonical(admissionPayload.root_commitment_digests) !== digestCanonical(aggregate.root_commitment_digests) ||
      admissionPayload.g0_writer_binding_digest !== hostBinding.aen?.g0_writer_binding_digest_sha256) {
    throw new Error('G0 aggregate-admission payload does not join the canonical aggregate and root membership');
  }
  for (const key of ['aen_admission_event_digest', 'admission_receipt_digest']) {
    if (!/^[0-9a-f]{64}$/.test(admissionPayload[key])) throw new Error(`G0 admission ${key} is invalid`);
  }
  const g0Binding = (hostBinding.aen?.root_endpoints ?? []).find((item) => item.root_id === 'MINI/G0');
  const admissionSigner = admission.signer;
  const admissionSignature = admission.signature;
  const admissionSignerKeys = ['algorithm', 'public_key_pem_base64', 'public_key_fingerprint_sha256'];
  const admissionSignatureKeys = ['state', 'canonicalization', 'signed_payload_digest', 'value_base64'];
  if (!admissionSigner || Object.keys(admissionSigner).sort().join('|') !== [...admissionSignerKeys].sort().join('|') ||
      admissionSigner.algorithm !== 'ED25519' ||
      !admissionSignature || Object.keys(admissionSignature).sort().join('|') !== [...admissionSignatureKeys].sort().join('|') ||
      admissionSignature.state !== 'SIGNED' || admissionSignature.canonicalization !== 'AGNG_SORTED_JSON_UTF8_LF_V1' ||
      admissionSignature.signed_payload_digest !== digestCanonical(admissionPayload)) {
    throw new Error('G0 aggregate-admission signature wrapper is invalid');
  }
  const admissionPem = Buffer.from(admissionSigner.public_key_pem_base64, 'base64');
  if (sha256Hex(admissionPem) !== admissionSigner.public_key_fingerprint_sha256 ||
      g0Binding?.receipt_verification_public_key_fingerprint_sha256 !== admissionSigner.public_key_fingerprint_sha256) {
    throw new Error('G0 aggregate-admission signer is not host-bound');
  }
  let admissionPublicKey;
  try { admissionPublicKey = createPublicKey(admissionPem); }
  catch { throw new Error('G0 aggregate-admission public key is invalid'); }
  if (g0Binding?.receipt_verification_algorithm !== 'ED25519' || admissionPublicKey.asymmetricKeyType !== 'ed25519' ||
      !verifySignature(null, Buffer.from(canonicalLine(admissionPayload)), admissionPublicKey, Buffer.from(admissionSignature.value_base64, 'base64'))) {
    throw new Error('G0 aggregate-admission signature failed');
  }
  const chainBinding = hostBinding.chain ?? {};
  const payloadKeys = [
    'protocol', 'state', 'aggregate_commitment_digest', 'finality_projection_digest',
    'sector12_5_binding_digest', 'sector12_5_full_finality_receipt_digest',
    'sector12_5_validation_bundle_digest', 'validator_implementation_digest',
    'validator_configuration_digest',
  ];
  const payload = sector12Validation.payload;
  if (!payload || Object.keys(payload).sort().join('|') !== [...payloadKeys].sort().join('|') ||
      payload.protocol !== 'AGNG-SECTOR12.5-FINALITY-VALIDATION/1.0' ||
      payload.state !== 'VALIDATED_CHAIN_FINAL_GREEN' ||
      payload.aggregate_commitment_digest !== aggregate.aggregate_commitment_digest ||
      payload.finality_projection_digest !== digestCanonical(finalityReceipt) ||
      payload.sector12_5_binding_digest !== finalityReceipt.sector12_5_binding_digest ||
      payload.sector12_5_full_finality_receipt_digest !== finalityReceipt.sector12_5_full_finality_receipt_digest ||
      payload.sector12_5_validation_bundle_digest !== finalityReceipt.sector12_5_validation_bundle_digest) {
    throw new Error('Signed Sector 12.5 validation payload does not join the aggregate/finality projection');
  }
  if (chainBinding.sector12_5_binding_digest_sha256 !== payload.sector12_5_binding_digest ||
      chainBinding.sector12_5_finality_adapter_executable_digest_sha256 !== payload.validator_implementation_digest ||
      chainBinding.sector12_5_finality_adapter_configuration_digest_sha256 !== payload.validator_configuration_digest) {
    throw new Error('Sector 12.5 validation implementation/configuration is not host-bound');
  }
  const signerKeys = ['algorithm', 'public_key_spki_der_base64', 'public_key_fingerprint_sha256'];
  if (!sector12Validation.signer || Object.keys(sector12Validation.signer).sort().join('|') !== signerKeys.sort().join('|') ||
      sector12Validation.signer.algorithm !== 'ECDSA_P256_SHA256_DER') {
    throw new Error('Unsupported Sector 12.5 validation signer');
  }
  const publicDer = Buffer.from(sector12Validation.signer.public_key_spki_der_base64, 'base64');
  if (sha256Hex(publicDer) !== sector12Validation.signer.public_key_fingerprint_sha256 ||
      chainBinding.finality_receipt_verification_key_fingerprint_sha256 !== sector12Validation.signer.public_key_fingerprint_sha256) {
    throw new Error('Sector 12.5 validation key is not host-bound');
  }
  const signatureKeys = ['state', 'canonicalization', 'signed_payload_digest', 'value_base64'];
  if (!sector12Validation.signature || Object.keys(sector12Validation.signature).sort().join('|') !== signatureKeys.sort().join('|') ||
      sector12Validation.signature.state !== 'SIGNED' ||
      sector12Validation.signature.canonicalization !== 'AGNG_SORTED_JSON_UTF8_LF_V1' ||
      sector12Validation.signature.signed_payload_digest !== digestCanonical(payload)) {
    throw new Error('Sector 12.5 validation signature wrapper is invalid');
  }
  let publicKey;
  try { publicKey = createPublicKey({ key: publicDer, format: 'der', type: 'spki' }); }
  catch { throw new Error('Sector 12.5 validation public key is invalid'); }
  if (publicKey.asymmetricKeyType !== 'ec' || publicKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1' ||
      !verifySignature('sha256', Buffer.from(canonicalLine(payload)), publicKey, Buffer.from(sector12Validation.signature.value_base64, 'base64'))) {
    throw new Error('Sector 12.5 validation signature failed');
  }
  if (finalityReceipt.chain_id !== aggregate.predecessor_chain_anchor.chain_id ||
      BigInt(finalityReceipt.height) <= BigInt(aggregate.predecessor_chain_anchor.height)) {
    throw new Error('Current-slot finality must advance the bound predecessor chain');
  }
  if (finalityReceipt.status !== 'CHAIN_FINAL_GREEN' || finalityReceipt.committed_code !== 0 ||
      finalityReceipt.application_readback_verified !== true ||
      finalityReceipt.header_app_hash_verified !== true) {
    throw new Error('Current-slot finality proof is not green');
  }
  const finalized = {
    ...aggregate,
    chain_state: 'CHAIN_FINAL_GREEN',
    aggregate_state: aggregate.aggregate_state === 'AEN_HOURLY_ATTESTATION_LOCAL_GREEN_CHAIN_PENDING'
      ? 'AEN_HOURLY_ATTESTATION_GREEN'
      : 'AEN_HOURLY_ATTESTATION_RED',
    current_slot_finality: finalityReceipt,
    sector12_5_validation: sector12Validation,
    g0_aggregate_admission_proof: admission,
    g0_aggregate_admission_proof_digest: digestCanonical(admission),
  };
  return { ...finalized, finalized_aggregate_digest: digestCanonical(finalized) };
}

export function assertPublicCommitmentRedacted(value, path = '$') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertPublicCommitmentRedacted(item, `${path}[${index}]`));
    return true;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (FORBIDDEN_PUBLIC_KEYS.has(key)) throw new Error(`Forbidden public field at ${path}.${key}`);
      assertPublicCommitmentRedacted(child, `${path}.${key}`);
    }
  }
  return true;
}

export function assertExactPublicFields(value, allowlist, label) {
  const actual = Object.keys(value).sort();
  const expected = [...allowlist].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error(`${label} fields drifted from the constitutional allowlist`);
  }
  return true;
}

export function assertProjectionSize(value, maximumCanonicalBytes = 8192) {
  const bytes = Buffer.byteLength(canonicalLine(value), 'utf8');
  if (bytes > maximumCanonicalBytes) throw new Error(`Public projection exceeds ${maximumCanonicalBytes} canonical bytes`);
  return true;
}

export function assertPrivateProjectionSafety(commitment, envelope, policy = {}) {
  const maximum = policy?.public_projection?.maximum_canonical_bytes ?? 8192;
  assertProjectionSize(commitment, maximum);
  const privateValues = [
    envelope.evidence_manifest.host.host_id,
    envelope.signed_request.boot_session_id,
    envelope.signed_request.challenge_nonce,
    envelope.signer.key_id,
    envelope.signer.public_key_spki_der_base64,
    envelope.signature.value_base64,
    ...envelope.evidence_manifest.roots.flatMap((root) => [root.endpoint_subject_digest, root.session_binding_digest]),
  ].filter((value) => typeof value === 'string' && value.length >= 4);
  const serialized = canonicalLine(commitment);
  for (const value of privateValues) {
    if (serialized.includes(value)) throw new Error('Public projection contains a known private value');
  }
  const patterns = [
    /\/(?:Users|home|Volumes)\//,
    /-----BEGIN (?:EC |RSA )?PRIVATE KEY-----/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /"challenge_nonce"/,
  ];
  if (patterns.some((pattern) => pattern.test(serialized))) {
    throw new Error('Public projection failed the private-value negative scan');
  }
  return true;
}
