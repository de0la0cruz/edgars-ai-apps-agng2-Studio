import { payloadDigest } from "../src/canonical.mjs";
import { CLASSES, FIXTURE_OPERATIONS } from "../src/contracts.mjs";
export const NOW = Date.parse("2026-09-17T23:00:00Z");
export function request(integration = "APIFY") {
  const payload = {
    fixture_ref: { path: "fixtures/apify.json", sha256: "1".repeat(64), bytes: 10 },
  };
  return {
    schema: "cerg.perimeter-envelope.v1",
    integration,
    operation: FIXTURE_OPERATIONS[integration],
    request_id: "synthetic-1",
    message_id: null,
    issued_at: "2026-09-17T00:00:00Z",
    issued_by: "fixture:operator",
    authority_class: CLASSES[integration],
    source_refs: [],
    owner_decision_ref: null,
    data_class: "PUBLIC_APPROVED",
    policy: {
      owner_admission_required: true,
      external_effect: false,
      source_mutation_allowed: false,
      registry_mutation_allowed: false,
      green_live_claim_allowed: false,
      g0_write_allowed: false,
    },
    payload,
    payload_sha256: payloadDigest(payload),
    expires_at: "2099-01-01T00:00:00Z",
    next_exact: "FIXTURE_ONLY",
    status: "DRY_RUN_VERIFIED",
  };
}
