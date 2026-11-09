import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { canonicalize, parseJsonStrict, sha256Bytes, sha256Json } from "../src/canonical.mjs";
import { validateConfigObject } from "../src/config.mjs";

function deepEqual(left, right) { return canonicalize(left) === canonicalize(right); }

const SUPPORTED_SCHEMA_KEYWORDS = new Set([
  "$schema", "$id", "$ref", "$defs", "title", "description",
  "type", "const", "enum", "allOf", "anyOf", "oneOf", "not", "if", "then", "else",
  "minLength", "maxLength", "pattern", "format", "contentEncoding",
  "minimum", "maximum", "minItems", "maxItems", "uniqueItems", "items", "contains",
  "minProperties", "required", "properties", "additionalProperties"
]);

function assertSupportedSchemaVocabulary(schema, context, path = "$") {
  if (schema === true || schema === false) return;
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) throw new Error(`SCHEMA_NODE_INVALID:${context}:${path}`);
  for (const key of Object.keys(schema)) if (!SUPPORTED_SCHEMA_KEYWORDS.has(key)) throw new Error(`SCHEMA_KEYWORD_UNSUPPORTED:${context}:${path}:${key}`);
  for (const [key, child] of Object.entries(schema.properties ?? {})) assertSupportedSchemaVocabulary(child, context, `${path}/properties/${key}`);
  for (const [key, child] of Object.entries(schema.$defs ?? {})) assertSupportedSchemaVocabulary(child, context, `${path}/$defs/${key}`);
  for (const keyword of ["additionalProperties", "items", "contains", "not", "if", "then", "else"]) {
    if (schema[keyword] && typeof schema[keyword] === "object") assertSupportedSchemaVocabulary(schema[keyword], context, `${path}/${keyword}`);
  }
  for (const keyword of ["allOf", "anyOf", "oneOf"]) (schema[keyword] ?? []).forEach((child, index) => assertSupportedSchemaVocabulary(child, context, `${path}/${keyword}/${index}`));
}

function pointer(root, reference, registry) {
  let current = root;
  let fragment = reference;
  if (!reference.startsWith("#")) {
    const [name, suffix = ""] = reference.split("#", 2);
    current = registry?.get(name);
    if (!current) throw new Error(`SCHEMA_EXTERNAL_REF_UNRESOLVED:${reference}`);
    fragment = suffix ? `#${suffix}` : "#";
  }
  if (fragment === "#") return current;
  if (!fragment.startsWith("#/")) throw new Error(`SCHEMA_REF_FORBIDDEN:${reference}`);
  for (const raw of fragment.slice(2).split("/")) {
    const key = raw.replaceAll("~1", "/").replaceAll("~0", "~");
    if (current === null || typeof current !== "object" || !(key in current)) throw new Error(`SCHEMA_REF_UNRESOLVED:${reference}`);
    current = current[key];
  }
  return current;
}

function typeMatches(value, type) {
  if (type === "null") return value === null;
  if (type === "array") return Array.isArray(value);
  if (type === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
  if (type === "integer") return Number.isSafeInteger(value);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  return typeof value === type;
}

function validateNode(schema, value, root, path, errors, registry) {
  if (schema === true) return;
  if (schema === false) { errors.push(`${path}:false-schema`); return; }
  if (schema.$ref) {
    const target = pointer(root, schema.$ref, registry);
    const targetRoot = schema.$ref.startsWith("#") ? root : (registry.get(schema.$ref.split("#", 1)[0]) ?? target);
    return validateNode(target, value, targetRoot, path, errors, registry);
  }
  if (schema.const !== undefined && !deepEqual(value, schema.const)) errors.push(`${path}:const`);
  if (schema.enum && !schema.enum.some((entry) => deepEqual(value, entry))) errors.push(`${path}:enum`);
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => typeMatches(value, type))) { errors.push(`${path}:type:${types.join("|")}`); return; }
  }
  if (schema.allOf) for (const branch of schema.allOf) validateNode(branch, value, root, path, errors, registry);
  if (schema.anyOf) {
    const matches = schema.anyOf.filter((branch) => matchesNode(branch, value, root, registry)).length;
    if (matches < 1) errors.push(`${path}:anyOf`);
  }
  if (schema.oneOf) {
    const matches = schema.oneOf.filter((branch) => matchesNode(branch, value, root, registry)).length;
    if (matches !== 1) errors.push(`${path}:oneOf:${matches}`);
  }
  if (schema.not && matchesNode(schema.not, value, root, registry)) errors.push(`${path}:not`);
  if (schema.if) {
    const conditionMatches = matchesNode(schema.if, value, root, registry);
    if (conditionMatches && schema.then) validateNode(schema.then, value, root, path, errors, registry);
    if (!conditionMatches && schema.else) validateNode(schema.else, value, root, path, errors, registry);
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && [...value].length < schema.minLength) errors.push(`${path}:minLength`);
    if (schema.maxLength !== undefined && [...value].length > schema.maxLength) errors.push(`${path}:maxLength`);
    if (schema.pattern !== undefined && !(new RegExp(schema.pattern, "u")).test(value)) errors.push(`${path}:pattern`);
    if (schema.format === "date-time" && (!/^\d{4}-\d{2}-\d{2}T/u.test(value) || Number.isNaN(Date.parse(value)))) errors.push(`${path}:date-time`);
    if (schema.contentEncoding === "base64") {
      try { if (Buffer.from(value, "base64").toString("base64").replace(/=+$/u, "") !== value.replace(/=+$/u, "")) errors.push(`${path}:base64`); }
      catch { errors.push(`${path}:base64`); }
    }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}:minimum`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}:maximum`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path}:minItems`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path}:maxItems`);
    if (schema.uniqueItems && new Set(value.map(canonicalize)).size !== value.length) errors.push(`${path}:uniqueItems`);
    if (schema.items) value.forEach((item, index) => validateNode(schema.items, item, root, `${path}/${index}`, errors, registry));
    if (schema.contains && !value.some((item) => matchesNode(schema.contains, item, root, registry))) errors.push(`${path}:contains`);
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (schema.minProperties !== undefined && keys.length < schema.minProperties) errors.push(`${path}:minProperties`);
    for (const required of schema.required ?? []) if (!(required in value)) errors.push(`${path}:required:${required}`);
    for (const [key, item] of Object.entries(value)) {
      if (schema.properties?.[key]) validateNode(schema.properties[key], item, root, `${path}/${key}`, errors, registry);
      else if (schema.additionalProperties === false) errors.push(`${path}:additionalProperty:${key}`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") validateNode(schema.additionalProperties, item, root, `${path}/${key}`, errors, registry);
    }
  }
}

function matchesNode(schema, value, root, registry) {
  const errors = [];
  validateNode(schema, value, root, "$", errors, registry);
  return errors.length === 0;
}

export function validateAgainstSchema(schema, value, context = "fixture", registry = new Map()) {
  const errors = [];
  validateNode(schema, value, schema, "$", errors, registry);
  if (errors.length) throw new Error(`SCHEMA_FIXTURE_MISMATCH:${context}:${errors.slice(0, 20).join(",")}`);
  return true;
}

function requireSchemaRejection(schema, value, context, registry) {
  try { validateAgainstSchema(schema, value, context, registry); }
  catch (error) {
    if (String(error?.message ?? "").startsWith("SCHEMA_FIXTURE_MISMATCH:")) return;
    throw error;
  }
  throw new Error(`SCHEMA_NEGATIVE_REGRESSION_FALSE_PASS:${context}`);
}

function fixtureFor(name) {
  if (name === "host-configuration") return "config/host-bound.v1.0.json";
  if (name === "policy") return "config/policy.v1.0.json";
  if (name === "owner-authorization") return "machine/owner-authorization-draft.json";
  if (name === "active-runtime-authorization") return "examples/active-runtime-authorization.non-authority.example.json";
  return `examples/${name}.example.json`;
}

export async function validateAllSchemaFixtures(root) {
  const schemaNames = (await readdir(resolve(root, "schemas"))).filter((name) => name.endsWith(".schema.json")).sort();
  const registry = new Map();
  for (const filename of schemaNames) {
    const schema = parseJsonStrict(await readFile(resolve(root, "schemas", filename), "utf8"), filename);
    assertSupportedSchemaVocabulary(schema, filename);
    registry.set(filename, schema);
  }
  const results = [];
  for (const filename of schemaNames) {
    const name = filename.slice(0, -".schema.json".length);
    const schema = registry.get(filename);
    if (schema.$schema !== "https://json-schema.org/draft/2020-12/schema" || typeof schema.$id !== "string") throw new Error(`SCHEMA_IDENTITY_INVALID:${filename}`);
    const fixturePath = fixtureFor(name);
    const fixture = parseJsonStrict(await readFile(resolve(root, fixturePath), "utf8"), fixturePath);
    validateAgainstSchema(schema, fixture, `${filename}->${fixturePath}`, registry);
    results.push({ schema: filename, fixture: fixturePath });
  }
  const host = parseJsonStrict(await readFile(resolve(root, "config/host-bound.v1.0.json"), "utf8"), "host config");
  validateConfigObject(host);
  const claim = parseJsonStrict(await readFile(resolve(root, "examples/custody-claim.example.json"), "utf8"), "claim example");
  const { payloadSha256, ...claimBody } = claim;
  if (payloadSha256 !== sha256Json(claimBody)) throw new Error("CLAIM_EXAMPLE_PAYLOAD_DIGEST_MISMATCH");
  const command = parseJsonStrict(await readFile(resolve(root, "examples/broker-command.example.json"), "utf8"), "broker command example");
  if (command.payloadSha256 !== sha256Json(command.payload)) throw new Error("BROKER_COMMAND_EXAMPLE_PAYLOAD_DIGEST_MISMATCH");
  const registration = parseJsonStrict(await readFile(resolve(root, "examples/resource-registration.example.json"), "utf8"), "resource registration example");
  if (registration.templateId === "FILESET:*" && registration.resourceId !== `FILESET:${sha256Json(registration.metadata)}`) throw new Error("RESOURCE_REGISTRATION_EXAMPLE_DIGEST_MISMATCH");
  const actionPath = resolve(root, "examples/computer-use-action.example.json");
  const action = parseJsonStrict(await readFile(actionPath, "utf8"), "computer-use action example");
  const operationIntent = {
    schemaVersion: "1.0",
    documentClass: "AGNG_COMPUTER_USE_OPERATION_INTENT",
    actionId: action.actionId,
    requestedMode: action.requestedMode,
    expectedFocus: action.expectedFocus,
    action: action.action
  };
  if (action.operationIntentSha256 !== sha256Json(operationIntent)) throw new Error("COMPUTER_USE_ACTION_OPERATION_INTENT_DIGEST_MISMATCH");
  const actuation = parseJsonStrict(await readFile(resolve(root, "examples/actuation-request.example.json"), "utf8"), "actuation request example");
  if (actuation.operationIntentSha256 !== action.operationIntentSha256 || actuation.actionEnvelopeSha256 !== sha256Json(action) || actuation.actionPayloadDigestSha256 !== sha256Json(action.action) || actuation.expectedFocusDigestSha256 !== sha256Json(action.expectedFocus)) throw new Error("ACTUATION_REQUEST_CROSS_RUNTIME_VECTOR_MISMATCH");
  const validationResponse = parseJsonStrict(await readFile(resolve(root, "examples/actuation-validation-response.example.json"), "utf8"), "actuation validation response example");
  const { validationReceiptSha256, ...validationResponseCore } = validationResponse;
  for (const key of ["actionAuthorizationId", "actionId", "leaseId", "epochId", "fence", "scopeDigestSha256", "operationIntentSha256", "actionEnvelopeSha256", "actionPayloadDigestSha256", "expectedFocusDigestSha256", "actionType", "requestedMode", "batchIndex", "batchCount", "eventCount", "challengeNonce"]) if (validationResponse[key] !== actuation[key]) throw new Error(`ACTUATION_VALIDATION_RESPONSE_BINDING_MISMATCH:${key}`);
  if (validationReceiptSha256 !== sha256Json(validationResponseCore)) throw new Error("ACTUATION_VALIDATION_RESPONSE_DIGEST_MISMATCH");
  const report = parseJsonStrict(await readFile(resolve(root, "examples/actuation-report-request.example.json"), "utf8"), "actuation report request example");
  const reportResponse = parseJsonStrict(await readFile(resolve(root, "examples/actuation-report-response.example.json"), "utf8"), "actuation report response example");
  const { reportReceiptSha256, ...reportResponseCore } = reportResponse;
  if (report.actionAuthorizationId !== actuation.actionAuthorizationId || report.actionId !== actuation.actionId || report.leaseId !== actuation.leaseId || report.epochId !== actuation.epochId || report.fence !== actuation.fence || report.operationIntentSha256 !== actuation.operationIntentSha256 || report.actionEnvelopeSha256 !== actuation.actionEnvelopeSha256 || report.expectedFocusDigestSha256 !== actuation.expectedFocusDigestSha256 || report.batchIndex !== actuation.batchIndex || report.batchCount !== actuation.batchCount || report.eventCount !== actuation.eventCount || report.challengeNonce !== actuation.challengeNonce || report.reservationId !== validationResponse.reservationId || report.validationReceiptSha256 !== validationResponse.validationReceiptSha256) throw new Error("ACTUATION_REPORT_VALIDATION_BINDING_MISMATCH");
  if (reportResponse.actionAuthorizationId !== report.actionAuthorizationId || reportResponse.actionId !== report.actionId || reportResponse.leaseId !== report.leaseId || reportResponse.reservationId !== report.reservationId || reportResponse.operationIntentSha256 !== report.operationIntentSha256 || reportResponse.actionEnvelopeSha256 !== report.actionEnvelopeSha256 || reportResponse.expectedFocusDigestSha256 !== report.expectedFocusDigestSha256 || reportResponse.fence !== report.fence || reportResponse.batchIndex !== report.batchIndex || reportResponse.batchCount !== report.batchCount || reportResponse.eventCount !== report.eventCount || reportResponse.eventsPosted !== report.eventsPosted || reportResponse.challengeNonce !== report.challengeNonce || reportReceiptSha256 !== sha256Json(reportResponseCore)) throw new Error("ACTUATION_REPORT_RESPONSE_BINDING_OR_DIGEST_MISMATCH");

  const recoverySchema = registry.get("active-cutover-recovery-receipt.schema.json");
  const recovery = parseJsonStrict(await readFile(resolve(root, "examples/active-cutover-recovery-receipt.example.json"), "utf8"), "active cutover recovery example");
  requireSchemaRejection(recoverySchema, { ...recovery, bootstrapAttempted: false, activeProcessMayHaveStarted: true }, "active-cutover-recovery-else-branch", registry);
  requireSchemaRejection(recoverySchema, { ...recovery, bootstrapAttempted: true, activeProcessMayHaveStarted: false }, "active-cutover-recovery-then-branch", registry);

  const ownerAuthorizationSchema = registry.get("owner-authorization.schema.json");
  const ownerDraft = parseJsonStrict(await readFile(resolve(root, "machine/owner-authorization-draft.json"), "utf8"), "Owner authorization draft");
  requireSchemaRejection(ownerAuthorizationSchema, { ...ownerDraft, executable: true }, "owner-draft-cannot-execute", registry);
  requireSchemaRejection(ownerAuthorizationSchema, { ...ownerDraft, status: "UNSUPPORTED_SEALED_PRE_W1", executable: true }, "unsupported-pre-w1-sealed-record-forbidden", registry);

  const w6Schema = registry.get("w6-host-proof-receipt.schema.json");
  const w6 = parseJsonStrict(await readFile(resolve(root, "examples/w6-host-proof-receipt.example.json"), "utf8"), "W6 host proof example");
  requireSchemaRejection(w6Schema, { ...w6, failedCount: 1 }, "w6-green-cannot-carry-failure", registry);

  return { terminal: "SECTOR10_SCHEMA_FIXTURES_VALID", schemaCount: results.length, negativeRegressionCount: 5, mappingSha256: sha256Bytes(Buffer.from(canonicalize(results))) };
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  const root = resolve(new URL("..", import.meta.url).pathname);
  process.stdout.write(`${canonicalize(await validateAllSchemaFixtures(root))}\n`);
}
