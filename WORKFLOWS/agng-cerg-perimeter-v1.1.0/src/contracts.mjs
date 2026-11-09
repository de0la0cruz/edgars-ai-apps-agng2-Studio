import { fileURLToPath } from "node:url";
import { parseStrict, payloadDigest } from "./canonical.mjs";
import { readBounded, safeRelative } from "./refs.mjs";
import { validateShape, isUtc } from "./schema.mjs";
import { requireThat } from "./errors.mjs";
export const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SCHEMAS = Object.fromEntries(
  ["envelope", "apify", "obsidian", "yc-qm", "qm-tasks", "voyage"].map((n) => [
    n,
    parseStrict(readBounded(ROOT, "schemas/" + n + ".schema.json")),
  ]),
);
export const ADAPTER_SCHEMAS = {
  APIFY: "apify",
  OBSIDIAN: "obsidian",
  YC_QM: "yc-qm",
  QM_TASKS: "qm-tasks",
  VOYAGE: "voyage",
};
export const FIXTURE_OPERATIONS = {
  APIFY: "FREEZE_CANDIDATE",
  OBSIDIAN: "BUILD_PROJECTION",
  YC_QM: "cerg_propose_run",
  QM_TASKS: "READ_DELIVERY_VIEW",
  VOYAGE: "COMPARE_BASELINE",
};
export const CLASSES = {
  APIFY: "CANDIDATE",
  OBSIDIAN: "PROJECTION",
  YC_QM: "PROPOSAL",
  QM_TASKS: "OBSERVATION",
  VOYAGE: "SHADOW",
};
const payloadSchema = {
  type: "object",
  additionalProperties: false,
  required: ["fixture_ref"],
  properties: {
    fixture_ref: {
      type: "object",
      additionalProperties: false,
      required: ["path", "sha256", "bytes"],
      properties: {
        path: { type: "string", minLength: 1 },
        sha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
        bytes: { type: "integer", minimum: 1, maximum: 1048576 },
      },
    },
  },
};
export function validateRequest(value, { now = Date.now() } = {}) {
  validateShape(SCHEMAS.envelope, value);
  validateShape(payloadSchema, value.payload);
  requireThat(value.payload_sha256 === payloadDigest(value.payload), "PAYLOAD_DIGEST_MISMATCH");
  requireThat(value.authority_class === CLASSES[value.integration], "AUTHORITY_COLLISION");
  requireThat(value.policy.external_effect === false, "EXTERNAL_EFFECT_NOT_AUTHORIZED", 3);
  requireThat(
    value.issued_by.startsWith("fixture:") && value.issued_by.length > 8,
    "AUTH_UNKNOWN",
    3,
  );
  requireThat(
    !value.source_refs.length && value.owner_decision_ref === null,
    "OFFLINE_FIXTURE_ONLY",
    3,
  );
  requireThat(value.data_class === "PUBLIC_APPROVED", "POLICY_HOLD", 3);
  requireThat(value.status === "DRY_RUN_VERIFIED", "OFFLINE_FIXTURE_ONLY", 3);
  requireThat(isUtc(value.issued_at) && Date.parse(value.issued_at) <= now, "TIME_BINDING_INVALID");
  requireThat(value.expires_at !== null && Date.parse(value.expires_at) > now, "AUTH_EXPIRED", 3);
  requireThat(
    value.operation === FIXTURE_OPERATIONS[value.integration],
    "OPERATION_NOT_IMPLEMENTED_OFFLINE",
    3,
  );
  safeRelative(value.payload.fixture_ref.path);
  requireThat(
    /^fixtures\/[a-z0-9-]+\.json$/.test(value.payload.fixture_ref.path),
    "FIXTURE_PATH_NOT_ALLOWED",
  );
  return value;
}
export function validateRecord(integration, value) {
  return validateShape(SCHEMAS[ADAPTER_SCHEMAS[integration]], value);
}
export function objectKeys(value, keys) {
  requireThat(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
    "FIXTURE_SCHEMA_REJECTED",
  );
}
