import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  REQUIRED_METRIC_IDS,
  evaluateFrozenProbe,
  sha256Bytes,
  writeCreateOnce,
} from "../scripts/frozen-probe-evaluator.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HEX_A = "a".repeat(64);
const HEX_B = "b".repeat(64);
const HEX_C = "c".repeat(64);
const HEX_D = "d".repeat(64);
const HEX_E = "e".repeat(64);

function fixture() {
  const worktreeRoot = mkdtempSync(resolve(tmpdir(), "s13b-frozen-probe-"));
  const sourceRoot = resolve(worktreeRoot, "REGEX SOURCE");
  mkdirSync(sourceRoot, { recursive: true });
  const sourceBytes = Buffer.from("twelve-item-semantic-source", "utf8");
  writeFileSync(resolve(sourceRoot, "fixture.txt"), sourceBytes);
  const textDigest = sha256Bytes(sourceBytes);
  const makeItem = (id, set) => ({
    id,
    set,
    coverageSlots: ["fixture"],
    sourceLocator: {
      relativePath: "REGEX SOURCE/fixture.txt",
      byteSpan: { start: 0, endExclusive: sourceBytes.length, offsetUnit: "UTF8_BYTE" },
    },
    expectedEvidenceClass: "SOURCE_EXPLICIT_CONCEPT_RELATION",
    expectedRelationStatus: "SOURCE_EXPLICIT_MAPPING",
    citationSpans: [{
      start: 0,
      endExclusive: sourceBytes.length,
      offsetUnit: "UTF8_BYTE",
      textDigest,
    }],
    allowedAbstention: false,
    adjudicatorOffice: "OWNER",
  });
  const calibrationIds = Array.from({ length: 4 }, (_, index) => `CAL-${index + 1}`);
  const holdoutIds = Array.from({ length: 8 }, (_, index) => `HOLD-${index + 1}`);
  const probe = {
    documentClass: "PROBE_SET",
    status: "PROBE_SET_FROZEN",
    bindings: { sourceSnapshotDigest: HEX_A },
    sets: {
      calibration: {
        status: "FROZEN",
        itemCount: 4,
        itemIds: calibrationIds,
        items: calibrationIds.map((id) => makeItem(id, "calibration")),
      },
      holdout: {
        status: "FROZEN",
        itemCount: 8,
        itemIds: holdoutIds,
        disjointFromCalibration: true,
        items: holdoutIds.map((id) => makeItem(id, "holdout")),
      },
    },
  };
  const thresholds = {
    schema: "agng.sector13b.frozen-probe-scoring-thresholds.v1",
    documentClass: "S13B_08_FROZEN_PROBE_SCORING_THRESHOLDS",
    activeForAcceptance: true,
    ownerApprovedBaselineSha256: HEX_C,
    frozenProbeSet: { sha256: HEX_A },
    thresholds: REQUIRED_METRIC_IDS.map((metric_id) => ({
      metric_id,
      op: metric_id.endsWith("_count") ? "<=" : ">=",
      value: metric_id.endsWith("_count") ? 0 : 1,
    })),
  };
  const observations = {
    schema: "agng.sector13b.frozen-probe-observations.v1",
    documentClass: "S13B_08_FROZEN_PROBE_OBSERVATIONS",
    probe_set_sha256: HEX_A,
    source_snapshot_digest: HEX_A,
    producerOffice: "MINI/A0",
    producerReceiptSha256: HEX_B,
    observations: [...calibrationIds, ...holdoutIds].map((id) => ({
      id,
      observedEvidenceClass: "SOURCE_EXPLICIT_CONCEPT_RELATION",
      observedRelationStatus: "SOURCE_EXPLICIT_MAPPING",
      abstained: false,
      primaryCitationTextDigest: textDigest,
      unsupportedUpgrade: false,
    })),
    nonregression: {
      baseline_sha256: HEX_C,
      status: "PASS",
      protectedMetricRegressions: [],
    },
  };
  return { worktreeRoot, probe, thresholds, observations };
}

function evaluate(current, overrides = {}) {
  return evaluateFrozenProbe({
    probe: current.probe,
    probeDigest: HEX_A,
    thresholds: current.thresholds,
    thresholdsDigest: HEX_B,
    observations: current.observations,
    observationsDigest: HEX_C,
    worktreeRoot: current.worktreeRoot,
    profileDigests: [HEX_A, HEX_B, HEX_C, HEX_D, HEX_E],
    ...overrides,
  });
}

test("separate observations can pass exact semantic thresholds", () => {
  const result = evaluate(fixture());
  assert.equal(result.status, "PASS");
  assert.equal(result.terminal, "COMPLETED_WITH_RECEIPT");
  assert.equal(result.item_results.length, 12);
  assert.ok(result.metrics.every((item) => item.threshold_status === "PASS"));
  assert.deepEqual(result.missList, []);
  assert.equal(result.effects.sourceMutation, false);
  assert.equal(result.effects.greenClaim, false);
});

test("inactive semantic thresholds block rather than borrowing inventory thresholds", () => {
  const current = fixture();
  current.thresholds.activeForAcceptance = false;
  current.thresholds.ownerApprovedBaselineSha256 = null;
  const result = evaluate(current);
  assert.equal(result.status, "BLOCKED");
  assert.ok(result.missList.includes("SEMANTIC_PROBE_SCORING_THRESHOLDS_NOT_OWNER_BOUND"));
  assert.ok(result.metrics.every((item) => item.threshold_status === "UNBOUND"));
});

test("missing observation body is a typed blocker, never self-scored from expected labels", () => {
  const current = fixture();
  const result = evaluate(current, { observations: null, observationsDigest: null });
  assert.equal(result.status, "BLOCKED");
  assert.ok(result.missList.includes("SEMANTIC_PROBE_OBSERVATIONS_ABSENT"));
  assert.ok(result.missList.includes("FULL_NONREGRESSION_PASS_ABSENT"));
  assert.equal(result.metrics.find((item) => item.metric_id === "probe_item_coverage_ratio").value, 0);
});

test("wrong semantic class fails strict scoring", () => {
  const current = fixture();
  current.observations.observations[0].observedEvidenceClass = "RELATION_UNKNOWN";
  const result = evaluate(current);
  assert.equal(result.status, "FAIL");
  assert.equal(result.terminal, "BLOCKED_S13B_FROZEN_PROBE_SEMANTIC_THRESHOLDS_FAILED");
  assert.equal(result.metrics.find((item) => item.metric_id === "evidence_class_accuracy").threshold_status, "FAIL");
});

test("source-span drift fails zero-tolerance citation integrity", () => {
  const current = fixture();
  writeFileSync(resolve(current.worktreeRoot, "REGEX SOURCE/fixture.txt"), "drifted");
  const result = evaluate(current);
  assert.equal(result.status, "FAIL");
  assert.ok(result.zero_tolerance_failures.includes("UNRESOLVABLE_PRIMARY_CITATION"));
  assert.ok(result.missList.some((item) => item.startsWith("SOURCE_LOCATOR_INTEGRITY_FAILED:")));
});

test("C0 cannot be both observation producer and evaluator", () => {
  const current = fixture();
  current.observations.producerOffice = "MINI/C0";
  const result = evaluate(current);
  assert.equal(result.status, "BLOCKED");
  assert.ok(result.missList.includes("OBSERVATION_PRODUCER_EQUALS_EVALUATOR_OFFICE"));
});

test("create-once writer refuses a second write", () => {
  const directory = mkdtempSync(resolve(tmpdir(), "s13b-create-once-"));
  const path = resolve(directory, "receipt.json");
  const digest = writeCreateOnce(path, { status: "BLOCKED" });
  assert.equal(digest, sha256Bytes(readFileSync(path)));
  assert.throws(() => writeCreateOnce(path, { status: "PASS" }), (error) => error.code === "EEXIST");
});

test("shadow runner requires explicit successor output and forbids the legacy fixed output", () => {
  const source = readFileSync(resolve(root, "scripts/meta-control-run.mjs"), "utf8");
  assert.match(source, /writeCreateOnce\(outputPath, record\)/);
  assert.match(source, /LEGACY_FIXED_SHADOW_OUTPUT_FORBIDDEN/);
  assert.match(source, /basename\(outputPath\) === "META_CONTROL_RUN\.shadow\.json"/);
  assert.doesNotMatch(source, /writeFileSync\(outPath/);
  assert.doesNotMatch(source, /resolve\(outDir, `META_CONTROL_RUN\.\$\{mode\}\.json`\)/);
});
