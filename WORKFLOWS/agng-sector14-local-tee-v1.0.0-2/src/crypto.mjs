import { verify as verifySignature } from 'node:crypto';
import { ASSURANCE_PROFILE, POSTCHECK_RECEIPT_SCHEMA } from './constants.mjs';
import { canonicalLine, digestCanonical, digestCanonicalLine } from './canonical.mjs';
import { fail } from './errors.mjs';
import { expectedLocalState, validateEnvelopeShape } from './validation.mjs';
import { validatePrecheckJoin } from './precheck.mjs';
import { normalizedPolicy } from './policy.mjs';
import { deriveRuntimeBindingDigest, validateRuntimeConfig } from './runtime-config.mjs';
import { assertHostBindingPolicy, validateHostBindingDocument } from './host-binding.mjs';

export function verifyEnvelopeCryptography(envelope, options = {}) {
  const { publicKey } = validateEnvelopeShape(envelope);
  const precheck = validatePrecheckJoin(envelope);
  const requestDigest = digestCanonicalLine(envelope.signed_request);
  if (requestDigest !== envelope.signature.signed_request_digest) {
    fail('SIGNED_REQUEST_DIGEST_MISMATCH', 'Signed request digest mismatch');
  }
  const ok = verifySignature(
    'sha256',
    Buffer.from(canonicalLine(envelope.signed_request), 'utf8'),
    publicKey,
    Buffer.from(envelope.signature.value_base64, 'base64'),
  );
  if (!ok) fail('SIGNATURE_INVALID', 'P-256 signature verification failed');

  const policyDocument = options.policyDocument ?? options.policy;
  const hostBindingDocument = options.hostBindingDocument;
  const runtimeDocument = options.runtimeDocument;
  const trusted = new Set(options.trustedPublicKeyFingerprints ?? []);
  if (envelope.signer.test_only) {
    if (!options.allowTestSigners) fail('TEST_SIGNER_FORBIDDEN', 'MOCK_TEST_ONLY signer is forbidden in production');
    if (envelope.signer.provider !== 'MOCK_TEST_ONLY' || envelope.signer.assurance !== 'TEST_SOFTWARE_KEY_ONLY') {
      fail('TEST_SIGNER_MISLABELED', 'Test signer must be explicitly labeled');
    }
  } else {
    if (!policyDocument || !hostBindingDocument || !runtimeDocument) {
      fail('POSTCHECK_BOUND_DOCUMENTS_REQUIRED', 'Production POSTCHECK requires exact policy, host-binding, and runtime documents');
    }
    if (digestCanonical(policyDocument) !== envelope.signed_request.policy_digest ||
        digestCanonical(hostBindingDocument) !== envelope.signed_request.host_binding_digest) {
      fail('POSTCHECK_BOUND_DOCUMENT_DIGEST_MISMATCH', 'POSTCHECK policy/host-binding bytes differ from signed digests');
    }
    validateHostBindingDocument(hostBindingDocument);
    assertHostBindingPolicy(hostBindingDocument, policyDocument);
    validateRuntimeConfig(runtimeDocument);
    const runtimeDigest = deriveRuntimeBindingDigest(runtimeDocument);
    const runtimeBinding = runtimeDocument.binding;
    const requestFence = BigInt(envelope.signed_request.aen_fence);
    const minimumFence = BigInt(runtimeBinding.minimum_aen_fence_anchor);
    const requestHead = BigInt(envelope.signed_request.aen_event_head_sequence);
    const initialHead = BigInt(runtimeBinding.initial_aen_event_head_sequence);
    const requestHeight = BigInt(envelope.signed_request.finalized_height);
    const minimumHeight = BigInt(runtimeBinding.trusted_minimum_height);
    if (runtimeDigest !== envelope.signed_request.runtime_binding_digest ||
        runtimeDigest !== envelope.evidence_manifest.measurements.runtime_config_digest ||
        runtimeDocument.policy_digest !== envelope.signed_request.policy_digest ||
        runtimeDocument.host_binding_digest !== envelope.signed_request.host_binding_digest ||
        runtimeBinding.adopted_aen_epoch_id !== envelope.signed_request.aen_epoch_id ||
        requestFence < minimumFence || requestHead < initialHead ||
        (requestHead === initialHead && runtimeBinding.initial_aen_event_head_digest !== envelope.signed_request.aen_event_head_digest) ||
        runtimeBinding.chain_id !== envelope.signed_request.chain_id ||
        requestHeight < minimumHeight ||
        (requestHeight === minimumHeight && runtimeBinding.trusted_minimum_block_hash !== envelope.signed_request.finalized_block_hash) ||
        runtimeBinding.signer_key_fingerprint !== envelope.signer.public_key_spki_sha256) {
      fail('POSTCHECK_RUNTIME_BINDING_MISMATCH', 'Runtime document does not join the signed current AEN/chain state');
    }
    const boundKey = hostBindingDocument.secure_enclave?.public_key_fingerprint_sha256;
    if (boundKey) trusted.add(boundKey);
    if (!boundKey || boundKey !== envelope.signer.public_key_spki_sha256) {
      fail('HOST_BOUND_SIGNER_MISMATCH', 'Envelope signer differs from the adopted host Secure Enclave key');
    }
    const expectedKeyId = `${hostBindingDocument.secure_enclave.key_application_tag}:sha256:${boundKey}`;
    if (envelope.signer.key_id !== expectedKeyId) {
      fail('HOST_BOUND_SIGNER_KEY_ID_MISMATCH', 'Envelope signer key_id does not bind the adopted Secure Enclave application tag and SPKI digest');
    }
    if (envelope.signer.provider !== 'APPLE_SECURE_ENCLAVE' ||
        envelope.signer.assurance !== 'NON_EXPORTABLE_P256_KEY_OPERATION') {
      fail('PRODUCTION_SIGNER_REQUIRED', 'Production attestation requires the enrolled Secure Enclave key');
    }
    if (!trusted.has(envelope.signer.public_key_spki_sha256)) {
      fail('UNTRUSTED_HARDWARE_KEY', 'Secure Enclave public key fingerprint is not in the active host binding');
    }
    if (envelope.precheck_receipt.verifier_runtime !== 'DOCKER_DESKTOP_ISOLATED_VERIFIER' ||
        envelope.evidence_manifest.verifier.runtime !== 'DOCKER_DESKTOP_ISOLATED_VERIFIER') {
      fail('DOCKER_PRECHECK_REQUIRED', 'Production evidence requires the isolated Docker PRECHECK and verifier manifest');
    }
  }
  const attestationDigest = digestCanonical(envelope);
  return {
    schema: POSTCHECK_RECEIPT_SCHEMA,
    assurance_profile: ASSURANCE_PROFILE,
    verifier_runtime: options.verifierRuntime ?? 'IN_PROCESS_TEST_ONLY',
    state: expectedLocalState(envelope.evidence_manifest, envelope.signed_request, normalizedPolicy(policyDocument)),
    precheck_receipt_digest: precheck.precheck_receipt_digest,
    signed_request_digest: requestDigest,
    attestation_digest: attestationDigest,
    signer_key_fingerprint: envelope.signer.public_key_spki_sha256,
    sequence: envelope.signed_request.sequence,
    slot_id: envelope.signed_request.slot_id,
    root_id: envelope.signed_request.root_id,
  };
}

export function assertExternalPostcheck(envelope, postcheckReceipt, options = {}) {
  if (!postcheckReceipt || typeof postcheckReceipt !== 'object') {
    fail('POSTCHECK_REQUIRED', 'AEN admission requires an external POSTCHECK receipt');
  }
  const runtime = postcheckReceipt.verifier_runtime;
  if (runtime !== 'DOCKER_DESKTOP_ISOLATED_VERIFIER' && runtime !== 'IN_PROCESS_TEST_ONLY') {
    fail('POSTCHECK_RUNTIME', 'Unsupported POSTCHECK verifier runtime');
  }
  if (!options.allowTestSigners && runtime !== 'DOCKER_DESKTOP_ISOLATED_VERIFIER') {
    fail('DOCKER_POSTCHECK_REQUIRED', 'Production POSTCHECK must come from the isolated Docker verifier');
  }
  const expected = verifyEnvelopeCryptography(envelope, { ...options, verifierRuntime: runtime });
  if (digestCanonical(expected) !== digestCanonical(postcheckReceipt)) {
    fail('POSTCHECK_SUBSTITUTION', 'External POSTCHECK receipt does not equal the independently recomputed result');
  }
  return expected;
}
