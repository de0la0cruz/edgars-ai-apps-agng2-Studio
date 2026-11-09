#!/usr/bin/env node
import { timingSafeEqual } from "node:crypto";
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  writeFileSync
} from "node:fs";
import { canonicalLine, sha256Hex } from "./src/canonical.mjs";
import { verifyEnvelopeCryptography } from "./src/crypto.mjs";
import { runPrecheck } from "./src/precheck.mjs";

const INPUT = "/input/attestation.json";
const OUTPUT_DIRECTORY = "/output";
const MAXIMUM_INPUT_BYTES = 512 * 1024;
const DIGEST = /^[0-9a-f]{64}$/u;
const IMAGE_BINDING = /^sha256:[0-9a-f]{64}$/u;

function fail(code, detail = "") {
  const error = new Error(code);
  error.code = code;
  error.detail = detail;
  throw error;
}

function exactKeys(value, expected, code) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(code);
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) fail(code);
}

function readInput() {
  const before = lstatSync(INPUT);
  if (!before.isFile() || before.isSymbolicLink()) fail("INPUT_REGULAR_FILE_REQUIRED");
  if (before.size <= 0 || before.size > MAXIMUM_INPUT_BYTES) fail("INPUT_SIZE_OUT_OF_BOUNDS");
  const descriptor = openSync(INPUT, "r");
  try {
    const after = fstatSync(descriptor);
    if (!after.isFile() || after.size !== before.size) fail("INPUT_CHANGED_DURING_OPEN");
    return readFileSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

function parseCanonicalInput(raw) {
  let value;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    fail("INPUT_JSON_INVALID");
  }
  const expected = Buffer.from(canonicalLine(value), "utf8");
  if (raw.length !== expected.length || !timingSafeEqual(raw, expected)) {
    fail("INPUT_CANONICAL_JSON_WITH_SINGLE_LF_REQUIRED");
  }
  return value;
}

function environment() {
  const mode = process.env.SECTOR14_VERIFIER_MODE;
  if (!["precheck", "postcheck"].includes(mode)) fail("VERIFIER_MODE_INVALID");
  const expectedKeyFingerprint = process.env.SECTOR14_EXPECTED_KEY_FINGERPRINT ?? "";
  if (!DIGEST.test(expectedKeyFingerprint)) fail("EXPECTED_KEY_FINGERPRINT_INVALID");
  const imageBinding = process.env.SECTOR14_VERIFIER_IMAGE_BINDING ?? "";
  if (!IMAGE_BINDING.test(imageBinding)) fail("VERIFIER_IMAGE_BINDING_INVALID");
  return { mode, expectedKeyFingerprint, imageBinding };
}

function runIsolatedPrecheck(value, env) {
  exactKeys(
    value,
    ["evidence_manifest", "host_binding_document", "policy_document", "precheck_request", "runtime_document"],
    "PRECHECK_INPUT_EXACT_KEYS_REQUIRED"
  );
  if (value.evidence_manifest?.verifier?.image_digest !== env.imageBinding) {
    fail("PRECHECK_IMAGE_BINDING_MISMATCH");
  }
  if (value.host_binding_document?.secure_enclave?.public_key_fingerprint_sha256 !== env.expectedKeyFingerprint) {
    fail("PRECHECK_HOST_KEY_BINDING_MISMATCH");
  }
  return runPrecheck(value.precheck_request, value.evidence_manifest, {
    hostBindingDocument: value.host_binding_document,
    policyDocument: value.policy_document,
    runtimeDocument: value.runtime_document,
    verifierRuntime: "DOCKER_DESKTOP_ISOLATED_VERIFIER"
  });
}

function runIsolatedPostcheck(value, env) {
  exactKeys(
    value,
    ["envelope", "host_binding_document", "policy_document", "runtime_document"],
    "POSTCHECK_INPUT_EXACT_KEYS_REQUIRED"
  );
  const envelope = value.envelope;
  if (envelope?.evidence_manifest?.verifier?.image_digest !== env.imageBinding) {
    fail("POSTCHECK_IMAGE_BINDING_MISMATCH");
  }
  if (value.host_binding_document?.secure_enclave?.public_key_fingerprint_sha256 !== env.expectedKeyFingerprint) {
    fail("POSTCHECK_HOST_KEY_BINDING_MISMATCH");
  }
  return verifyEnvelopeCryptography(envelope, {
    allowTestSigners: false,
    hostBindingDocument: value.host_binding_document,
    policyDocument: value.policy_document,
    runtimeDocument: value.runtime_document,
    verifierRuntime: "DOCKER_DESKTOP_ISOLATED_VERIFIER"
  });
}

function safeSlotID(receipt) {
  const value = typeof receipt.slot_id === "string" ? receipt.slot_id : "unknown-slot";
  return value.replaceAll(/[^A-Za-z0-9._-]/gu, "_").slice(0, 160);
}

function writeReceipt(receipt, mode, rootID, sequence) {
  const bytes = Buffer.from(canonicalLine(receipt), "utf8");
  const receiptDigest = sha256Hex(bytes);
  if (!["A0", "C0", "G0"].includes(rootID)) fail("ROOT_ID_INVALID_FOR_RECEIPT_PATH");
  if (typeof sequence !== "string" || !/^[1-9][0-9]*$/u.test(sequence)) fail("SEQUENCE_INVALID_FOR_RECEIPT_PATH");
  if (receipt.root_id !== undefined && receipt.root_id !== rootID) fail("RECEIPT_ROOT_ID_MISMATCH");
  if (receipt.sequence !== undefined && receipt.sequence !== sequence) fail("RECEIPT_SEQUENCE_MISMATCH");
  const subjectDigest = mode === "precheck"
    ? receipt.precheck_request_digest
    : receipt.attestation_digest;
  if (!DIGEST.test(subjectDigest)) fail("RECEIPT_SUBJECT_DIGEST_INVALID");
  const output = `${OUTPUT_DIRECTORY}/${safeSlotID(receipt)}.${rootID}.seq-${sequence}.${subjectDigest}.${mode}.receipt.json`;
  try {
    writeFileSync(output, bytes, { flag: "wx", mode: 0o600 });
    return { output, receiptDigest, resumedExisting: false };
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const metadata = lstatSync(output);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size !== bytes.length) {
      fail("RECEIPT_RESUME_CONFLICT");
    }
    const existing = readFileSync(output);
    if (existing.length !== bytes.length || !timingSafeEqual(existing, bytes) || sha256Hex(existing) !== receiptDigest) {
      fail("RECEIPT_RESUME_CONFLICT");
    }
    return { output, receiptDigest, resumedExisting: true };
  }
}

function publicError(error) {
  return String(error?.code ?? error?.message ?? error).replaceAll(/[\r\n\t]/gu, " ").slice(0, 300);
}

try {
  const env = environment();
  const input = parseCanonicalInput(readInput());
  const receipt = env.mode === "precheck"
    ? runIsolatedPrecheck(input, env)
    : runIsolatedPostcheck(input, env);
  const rootID = env.mode === "precheck"
    ? input.precheck_request?.root_id
    : input.envelope?.signed_request?.root_id;
  const sequence = env.mode === "precheck"
    ? input.precheck_request?.sequence
    : input.envelope?.signed_request?.sequence;
  const written = writeReceipt(receipt, env.mode, rootID, sequence);
  process.stdout.write(`${JSON.stringify({
    state: "SECTOR14_ISOLATED_VERIFIER_RECEIPT_WRITTEN",
    mode: env.mode,
    image_binding: env.imageBinding,
    output: written.output,
    receipt_sha256: written.receiptDigest,
    resumed_existing: written.resumedExisting
  })}\n`);
} catch (error) {
  process.stderr.write(`${JSON.stringify({
    state: "SECTOR14_ISOLATED_VERIFIER_FAILED",
    error: publicError(error)
  })}\n`);
  process.exitCode = 1;
}
