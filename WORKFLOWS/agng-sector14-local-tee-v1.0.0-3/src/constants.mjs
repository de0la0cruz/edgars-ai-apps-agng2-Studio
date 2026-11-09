export const ASSURANCE_PROFILE =
  'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE';
export const CANONICALIZATION_PROFILE = 'AGNG_SORTED_JSON_UTF8_LF_V1';

export const ENVELOPE_SCHEMA = 'agng.sector14.hardware-attestation-envelope.v1';
export const EVIDENCE_SCHEMA = 'agng.sector14.evidence-manifest.v1';
export const STATE_SCHEMA = 'agng.sector14.attestation-state.v1';
export const GAP_SCHEMA = 'agng.sector14.gap-receipt.v1';
export const AGGREGATE_GAP_SCHEMA = 'agng.sector14.aggregate-gap-receipt.v1';
export const BOOT_TRANSITION_SCHEMA = 'agng.sector14.boot-transition.v1';
export const PUBLIC_COMMITMENT_SCHEMA = 'agng.sector14.public-commitment.v1';
export const PRECHECK_REQUEST_SCHEMA = 'agng.sector14.precheck-request.v1';
export const PRECHECK_RECEIPT_SCHEMA = 'agng.sector14.precheck-receipt.v1';
export const POSTCHECK_RECEIPT_SCHEMA = 'agng.sector14.postcheck-receipt.v1';
export const SIGNING_PROTOCOL = 'AGNG-SECTOR14-HARDWARE-BOUND-ATTESTATION/1.0';
export const SIGNING_PURPOSE = 'AEN_HOURLY_ROOT_ATTESTATION';
export const REQUIRED_ROOT_IDS = Object.freeze(['A0', 'C0', 'G0']);
export const GREEN_PRECHECK_STATE = 'PRECHECK_GREEN';
export const PRECHECK_STATES = Object.freeze([
  GREEN_PRECHECK_STATE,
  'PRECHECK_DEGRADED',
  'PRECHECK_RED',
]);
export const FINAL_CHAIN_STATE = 'CHAIN_FINAL_GREEN';

export const DEFAULT_POLICY = Object.freeze({
  schema: 'agng.sector14.policy.v1',
  assurance_profile: ASSURANCE_PROFILE,
  interval_ns: '3600000000000',
  allowed_early_ns: '30000000000',
  allowed_lateness_ns: '120000000000',
  max_root_loop_age_ns: '300000000000',
  require_chain_finality: true,
  production_signer_provider: 'APPLE_SECURE_ENCLAVE',
  required_root_ids: REQUIRED_ROOT_IDS,
});

export const HEX_64 = /^[0-9a-f]{64}$/;
export const DECIMAL_UINT = /^(0|[1-9][0-9]*)$/;
export const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export const PER_ROOT_PUBLIC_ALLOWLIST = Object.freeze([
  'schema', 'assurance_profile', 'attestation_digest', 'signed_request_digest',
  'signer_key_fingerprint', 'host_id_digest', 'host_binding_digest', 'boot_session_digest', 'slot_id',
  'root_id', 'sequence', 'observed_utc', 'local_state', 'postcheck_state',
  'policy_digest', 'evidence_manifest_digest', 'aen_epoch_id', 'aen_fence',
  'aen_event_head_sequence', 'aen_event_head_digest', 'predecessor_chain_anchor', 'commitment_digest',
]);

export const AGGREGATE_PUBLIC_ALLOWLIST = Object.freeze([
  'schema', 'assurance_profile', 'slot_id', 'sequence', 'boot_session_digest',
  'signer_key_fingerprint', 'host_binding_digest', 'aen_epoch_id', 'aen_fence',
  'aen_event_head_sequence', 'aen_event_head_digest', 'policy_digest',
  'evidence_manifest_digest', 'predecessor_chain_anchor', 'chain_state',
  'root_commitment_digests', 'aggregate_state', 'aggregate_commitment_digest',
]);
