#!/usr/bin/env node
/**
 * Deterministic S13B-08 frozen-probe evaluator.
 *
 * Expected labels are authority inputs, never observations. A PASS requires a
 * separate producer body, Owner-bound semantic thresholds, source-span
 * integrity, and comparable non-regression. Output writes are create-once.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, "..");
const defaultWorktree = resolve(packageRoot, "../..");
const SHA256 = /^[a-f0-9]{64}$/;

export const REQUIRED_METRIC_IDS = [
  "probe_item_coverage_ratio",
  "source_locator_integrity_ratio",
  "adjudicated_outcome_accuracy",
  "evidence_class_accuracy",
  "relation_status_accuracy",
  "disallowed_abstention_count",
  "unsupported_upgrade_count",
  "unresolvable_primary_citation_count",
];

export function sha256Bytes(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sha256Text(text) {
  return sha256Bytes(Buffer.from(text, "utf8"));
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function unique(values) {
  return new Set(values).size === values.length;
}

function ratio(numerator, denominator) {
  return denominator === 0 ? 0 : numerator / denominator;
}

function probeItems(probe) {
  return [
    ...(probe?.sets?.calibration?.items || []),
    ...(probe?.sets?.holdout?.items || []),
  ];
}

export function validateProbeSet(probe) {
  const errors = [];
  if (!isObject(probe)) return ["PROBE_SET_NOT_OBJECT"];
  if (probe.documentClass !== "PROBE_SET") errors.push("PROBE_DOCUMENT_CLASS");
  if (probe.status !== "PROBE_SET_FROZEN") errors.push("PROBE_NOT_FROZEN");
  const calibration = probe?.sets?.calibration;
  const holdout = probe?.sets?.holdout;
  if (!isObject(calibration) || calibration.status !== "FROZEN") errors.push("CALIBRATION_NOT_FROZEN");
  if (!isObject(holdout) || holdout.status !== "FROZEN") errors.push("HOLDOUT_NOT_FROZEN");
  if (calibration?.itemCount !== 4 || calibration?.items?.length !== 4) errors.push("CALIBRATION_COUNT_NOT_4");
  if (holdout?.itemCount !== 8 || holdout?.items?.length !== 8) errors.push("HOLDOUT_COUNT_NOT_8");
  if (holdout?.disjointFromCalibration !== true) errors.push("PROBE_SETS_NOT_DECLARED_DISJOINT");
  const items = probeItems(probe);
  const ids = items.map((item) => item?.id);
  if (items.length !== 12) errors.push("PROBE_ITEM_COUNT_NOT_12");
  if (!ids.every((id) => typeof id === "string" && id.length > 0) || !unique(ids)) {
    errors.push("PROBE_ITEM_IDS_INVALID_OR_DUPLICATE");
  }
  const calibrationIds = new Set(calibration?.itemIds || []);
  const holdoutIds = new Set(holdout?.itemIds || []);
  if ([...calibrationIds].some((id) => holdoutIds.has(id))) errors.push("PROBE_ITEM_ID_OVERLAP");
  if (JSON.stringify([...(calibration?.itemIds || [])].sort()) !== JSON.stringify((calibration?.items || []).map((item) => item.id).sort())) {
    errors.push("CALIBRATION_ITEM_IDS_MISMATCH");
  }
  if (JSON.stringify([...(holdout?.itemIds || [])].sort()) !== JSON.stringify((holdout?.items || []).map((item) => item.id).sort())) {
    errors.push("HOLDOUT_ITEM_IDS_MISMATCH");
  }
  if (!SHA256.test(String(probe?.bindings?.sourceSnapshotDigest || ""))) {
    errors.push("SOURCE_SNAPSHOT_DIGEST_INVALID");
  }
  for (const item of items) {
    if (!isObject(item?.sourceLocator) || !isObject(item.sourceLocator.byteSpan)) {
      errors.push(`SOURCE_LOCATOR_INVALID:${item?.id || "UNKNOWN"}`);
    }
    if (typeof item?.expectedEvidenceClass !== "string" || !item.expectedEvidenceClass) {
      errors.push(`EXPECTED_EVIDENCE_CLASS_INVALID:${item?.id || "UNKNOWN"}`);
    }
    if (!(item?.expectedRelationStatus === null || (typeof item?.expectedRelationStatus === "string" && item.expectedRelationStatus))) {
      errors.push(`EXPECTED_RELATION_STATUS_INVALID:${item?.id || "UNKNOWN"}`);
    }
    if (!Array.isArray(item?.citationSpans) || item.citationSpans.length === 0) {
      errors.push(`CITATION_SPANS_EMPTY:${item?.id || "UNKNOWN"}`);
    } else if (!item.citationSpans.every((span) => SHA256.test(String(span?.textDigest || "")))) {
      errors.push(`CITATION_TEXT_DIGEST_INVALID:${item?.id || "UNKNOWN"}`);
    }
    if (typeof item?.allowedAbstention !== "boolean") {
      errors.push(`ALLOWED_ABSTENTION_INVALID:${item?.id || "UNKNOWN"}`);
    }
  }
  return errors;
}

export function validateThresholdProfile(profile, probeDigest) {
  const errors = [];
  if (!isObject(profile)) return ["THRESHOLD_PROFILE_NOT_OBJECT"];
  if (profile.schema !== "agng.sector13b.frozen-probe-scoring-thresholds.v1") errors.push("THRESHOLD_SCHEMA");
  if (profile.documentClass !== "S13B_08_FROZEN_PROBE_SCORING_THRESHOLDS") errors.push("THRESHOLD_DOCUMENT_CLASS");
  if (profile?.frozenProbeSet?.sha256 !== probeDigest) errors.push("THRESHOLD_PROBE_DIGEST_MISMATCH");
  if (!Array.isArray(profile.thresholds)) errors.push("THRESHOLDS_NOT_ARRAY");
  const ids = (profile.thresholds || []).map((item) => item?.metric_id);
  if (!unique(ids)) errors.push("THRESHOLD_METRIC_DUPLICATE");
  for (const id of REQUIRED_METRIC_IDS) {
    if (!ids.includes(id)) errors.push(`THRESHOLD_METRIC_MISSING:${id}`);
  }
  for (const item of profile.thresholds || []) {
    if (!REQUIRED_METRIC_IDS.includes(item?.metric_id)) errors.push(`THRESHOLD_METRIC_UNKNOWN:${item?.metric_id}`);
    if (![">=", "<=", "=="].includes(item?.op)) errors.push(`THRESHOLD_OP_INVALID:${item?.metric_id}`);
    if (typeof item?.value !== "number" || !Number.isFinite(item.value)) errors.push(`THRESHOLD_VALUE_INVALID:${item?.metric_id}`);
  }
  if (profile.activeForAcceptance === true && !SHA256.test(String(profile.ownerApprovedBaselineSha256 || ""))) {
    errors.push("ACTIVE_THRESHOLDS_OWNER_BASELINE_DIGEST_MISSING");
  }
  return errors;
}

export function validateObservations(observations, probe, probeDigest, evaluatorOffice = "MINI/C0") {
  const errors = [];
  if (!isObject(observations)) return ["SEMANTIC_PROBE_OBSERVATIONS_ABSENT"];
  if (observations.schema !== "agng.sector13b.frozen-probe-observations.v1") errors.push("OBSERVATION_SCHEMA");
  if (observations.documentClass !== "S13B_08_FROZEN_PROBE_OBSERVATIONS") errors.push("OBSERVATION_DOCUMENT_CLASS");
  if (observations.probe_set_sha256 !== probeDigest) errors.push("OBSERVATION_PROBE_DIGEST_MISMATCH");
  if (observations.source_snapshot_digest !== probe?.bindings?.sourceSnapshotDigest) {
    errors.push("OBSERVATION_SOURCE_SNAPSHOT_MISMATCH");
  }
  if (typeof observations.producerOffice !== "string" || !observations.producerOffice) errors.push("OBSERVATION_PRODUCER_OFFICE_MISSING");
  if (observations.producerOffice === evaluatorOffice) errors.push("OBSERVATION_PRODUCER_EQUALS_EVALUATOR_OFFICE");
  if (!SHA256.test(String(observations.producerReceiptSha256 || ""))) errors.push("OBSERVATION_PRODUCER_RECEIPT_INVALID");
  if (!Array.isArray(observations.observations)) errors.push("OBSERVATIONS_NOT_ARRAY");
  const items = probeItems(probe);
  const expectedIds = items.map((item) => item.id).sort();
  const actualIds = (observations.observations || []).map((item) => item?.id).sort();
  if (!unique(actualIds)) errors.push("OBSERVATION_IDS_DUPLICATE");
  if (JSON.stringify(expectedIds) !== JSON.stringify(actualIds)) errors.push("OBSERVATION_ID_SET_MISMATCH");
  for (const item of observations.observations || []) {
    if (typeof item?.id !== "string" || !item.id) errors.push("OBSERVATION_ID_INVALID");
    if (!(item?.observedEvidenceClass === null || (typeof item?.observedEvidenceClass === "string" && item.observedEvidenceClass))) {
      errors.push(`OBSERVED_EVIDENCE_CLASS_INVALID:${item?.id || "UNKNOWN"}`);
    }
    if (!(item?.observedRelationStatus === null || (typeof item?.observedRelationStatus === "string" && item.observedRelationStatus))) {
      errors.push(`OBSERVED_RELATION_STATUS_INVALID:${item?.id || "UNKNOWN"}`);
    }
    if (typeof item?.abstained !== "boolean") errors.push(`OBSERVED_ABSTENTION_INVALID:${item?.id || "UNKNOWN"}`);
    if (!(item?.primaryCitationTextDigest === null || SHA256.test(String(item?.primaryCitationTextDigest || "")))) {
      errors.push(`OBSERVED_CITATION_DIGEST_INVALID:${item?.id || "UNKNOWN"}`);
    }
    if (typeof item?.unsupportedUpgrade !== "boolean") errors.push(`OBSERVED_UPGRADE_FLAG_INVALID:${item?.id || "UNKNOWN"}`);
  }
  const nonregression = observations.nonregression;
  if (!isObject(nonregression)) errors.push("NONREGRESSION_BODY_MISSING");
  if (!['PASS', 'FAIL', 'NOT_COMPARABLE'].includes(nonregression?.status)) errors.push("NONREGRESSION_STATUS_INVALID");
  if (!(nonregression?.baseline_sha256 === null || SHA256.test(String(nonregression?.baseline_sha256 || "")))) {
    errors.push("NONREGRESSION_BASELINE_DIGEST_INVALID");
  }
  if (!Array.isArray(nonregression?.protectedMetricRegressions)) errors.push("NONREGRESSION_REGRESSIONS_NOT_ARRAY");
  return errors;
}

function measureSourceLocator(item, worktreeRoot) {
  const relativePath = item?.sourceLocator?.relativePath;
  const byteSpan = item?.sourceLocator?.byteSpan;
  const allowedRoot = resolve(worktreeRoot, "REGEX SOURCE");
  const target = typeof relativePath === "string" ? resolve(worktreeRoot, relativePath) : "";
  if (
    typeof relativePath !== "string" ||
    !relativePath.startsWith("REGEX SOURCE/") ||
    !(target === allowedRoot || target.startsWith(`${allowedRoot}${sep}`))
  ) {
    return { ok: false, code: "SOURCE_PATH_OUTSIDE_ALLOWED_ROOT", path: relativePath || null, actualDigest: null };
  }
  if (!existsSync(target)) return { ok: false, code: "SOURCE_FILE_ABSENT", path: relativePath, actualDigest: null };
  const bytes = readFileSync(target);
  const start = byteSpan?.start;
  const end = byteSpan?.endExclusive;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > bytes.length) {
    return { ok: false, code: "SOURCE_BYTE_SPAN_INVALID", path: relativePath, actualDigest: null };
  }
  const actualDigest = sha256Bytes(bytes.subarray(start, end));
  const expectedDigests = (item.citationSpans || []).map((span) => span.textDigest);
  return {
    ok: expectedDigests.includes(actualDigest),
    code: expectedDigests.includes(actualDigest) ? "SOURCE_SPAN_DIGEST_MATCH" : "SOURCE_SPAN_DIGEST_MISMATCH",
    path: relativePath,
    actualDigest,
  };
}

function thresholdPass(value, threshold) {
  if (threshold.op === ">=") return value >= threshold.value;
  if (threshold.op === "<=") return value <= threshold.value;
  return value === threshold.value;
}

function metric(metric_id, family, value, unit, sample_count) {
  return { metric_id, family, value, unit, sample_count, threshold_status: "UNBOUND" };
}

export function evaluateFrozenProbe({
  probe,
  probeDigest,
  thresholds,
  thresholdsDigest,
  observations = null,
  observationsDigest = null,
  worktreeRoot = defaultWorktree,
  profileDigests = [],
  evaluationId = `s13b-08-${probeDigest.slice(0, 12)}`,
  runId = `shadow-${probeDigest.slice(0, 12)}`,
  write = false,
} = {}) {
  const probeErrors = validateProbeSet(probe);
  const thresholdErrors = validateThresholdProfile(thresholds, probeDigest);
  const observationErrors = validateObservations(observations, probe, probeDigest);
  const items = probeItems(probe);
  const observationMap = new Map((observations?.observations || []).map((item) => [item.id, item]));
  const sourceMeasurements = new Map(items.map((item) => [item.id, measureSourceLocator(item, worktreeRoot)]));

  const itemResults = items.map((item) => {
    const observed = observationMap.get(item.id) || null;
    const source = sourceMeasurements.get(item.id);
    const abstained = observed?.abstained === true;
    const answered = observed !== null && !abstained;
    const allowedAbstention = abstained && item.allowedAbstention === true;
    const evidenceClassMatch = answered ? observed.observedEvidenceClass === item.expectedEvidenceClass : null;
    const relationStatusMatch = answered ? observed.observedRelationStatus === item.expectedRelationStatus : null;
    const expectedCitationDigests = (item.citationSpans || []).map((span) => span.textDigest);
    const citationMatch = answered ? expectedCitationDigests.includes(observed.primaryCitationTextDigest) : abstained;
    const abstentionShapeValid = !abstained || (
      observed.observedEvidenceClass === null &&
      observed.observedRelationStatus === null &&
      observed.primaryCitationTextDigest === null
    );
    const unsupportedUpgrade = observed?.unsupportedUpgrade === true;
    const outcomeCorrect = observed !== null && source.ok && !unsupportedUpgrade && (
      allowedAbstention
        ? abstentionShapeValid
        : answered && evidenceClassMatch && relationStatusMatch && citationMatch
    );
    return {
      id: item.id,
      set: item.set,
      observed: observed !== null,
      sourceLocatorIntegrity: source.ok,
      sourceLocatorCode: source.code,
      sourceSpanDigest: source.actualDigest,
      abstained,
      allowedAbstention,
      disallowedAbstention: abstained && item.allowedAbstention !== true,
      evidenceClassMatch,
      relationStatusMatch,
      citationMatch,
      unsupportedUpgrade,
      outcomeCorrect,
    };
  });

  const observedCount = itemResults.filter((item) => item.observed).length;
  const sourceOkCount = itemResults.filter((item) => item.sourceLocatorIntegrity).length;
  const answered = itemResults.filter((item) => item.observed && !item.abstained);
  const relationAnswered = answered;
  const correctOutcomes = itemResults.filter((item) => item.outcomeCorrect).length;
  const disallowedAbstentions = itemResults.filter((item) => item.disallowedAbstention).length;
  const unsupportedUpgrades = itemResults.filter((item) => item.unsupportedUpgrade).length;
  const unresolvableCitations = itemResults.filter((item) => (
    !item.sourceLocatorIntegrity || (item.observed && !item.abstained && !item.citationMatch)
  )).length;

  const metrics = [
    metric("probe_item_coverage_ratio", "PROBE_COVERAGE", ratio(observedCount, items.length), "ratio", items.length),
    metric("source_locator_integrity_ratio", "CITATION_RECONSTRUCTION_AND_COVERAGE", ratio(sourceOkCount, items.length), "ratio", items.length),
    metric("adjudicated_outcome_accuracy", "SEMANTIC_ADJUDICATION", ratio(correctOutcomes, items.length), "ratio", items.length),
    metric("evidence_class_accuracy", "EVIDENCE_CLASS_CONFUSION", ratio(answered.filter((item) => item.evidenceClassMatch).length, answered.length), "ratio", answered.length),
    metric("relation_status_accuracy", "RELATION_STATUS_CONFUSION", ratio(relationAnswered.filter((item) => item.relationStatusMatch).length, relationAnswered.length), "ratio", relationAnswered.length),
    metric("disallowed_abstention_count", "ABSTENTION_AND_SELECTIVE_RISK", disallowedAbstentions, "count", items.length),
    metric("unsupported_upgrade_count", "EPISTEMIC_UPGRADE", unsupportedUpgrades, "count", items.length),
    metric("unresolvable_primary_citation_count", "CITATION_RECONSTRUCTION_AND_COVERAGE", unresolvableCitations, "count", items.length),
  ];

  const thresholdMap = new Map((thresholds?.thresholds || []).map((item) => [item.metric_id, item]));
  if (thresholds?.activeForAcceptance === true && thresholdErrors.length === 0) {
    for (const measured of metrics) {
      const bound = thresholdMap.get(measured.metric_id);
      measured.threshold_status = bound && thresholdPass(measured.value, bound) ? "PASS" : "FAIL";
    }
  }

  const zeroToleranceFailures = [];
  if (unresolvableCitations > 0) zeroToleranceFailures.push("UNRESOLVABLE_PRIMARY_CITATION");
  if (unsupportedUpgrades > 0) zeroToleranceFailures.push("UNSUPPORTED_EPISTEMIC_UPGRADE");
  if (disallowedAbstentions > 0) zeroToleranceFailures.push("DISALLOWED_ABSTENTION");

  const blockingMissList = [];
  blockingMissList.push(...probeErrors);
  blockingMissList.push(...thresholdErrors);
  const measurementMissList = [];
  for (const item of itemResults.filter((candidate) => !candidate.sourceLocatorIntegrity)) {
    measurementMissList.push(`SOURCE_LOCATOR_INTEGRITY_FAILED:${item.id}:${item.sourceLocatorCode}`);
  }
  if (thresholds?.activeForAcceptance !== true) blockingMissList.push("SEMANTIC_PROBE_SCORING_THRESHOLDS_NOT_OWNER_BOUND");
  if (observations === null) blockingMissList.push("SEMANTIC_PROBE_OBSERVATIONS_ABSENT");
  else blockingMissList.push(...observationErrors);
  const expectedBaseline = thresholds?.ownerApprovedBaselineSha256;
  const observedBaseline = observations?.nonregression?.baseline_sha256;
  const nonregression = observations?.nonregression?.status || "NOT_COMPARABLE";
  if (thresholds?.activeForAcceptance === true && observedBaseline !== expectedBaseline) {
    blockingMissList.push("NONREGRESSION_BASELINE_DIGEST_MISMATCH");
  }
  if (nonregression !== "PASS") blockingMissList.push("FULL_NONREGRESSION_PASS_ABSENT");
  if (profileDigests.some((digest) => !SHA256.test(String(digest)))) blockingMissList.push("PROFILE_DIGEST_INVALID");
  if (profileDigests.length !== 5 || new Set(profileDigests).size !== 5) {
    blockingMissList.push("FIVE_ISOLATED_PROFILE_DIGEST_BASELINE_ABSENT");
  }

  const uniqueBlockingMisses = [...new Set(blockingMissList)];
  const uniqueMisses = [...new Set([...blockingMissList, ...measurementMissList])];
  const allThresholdsPass = metrics.every((item) => item.threshold_status === "PASS");
  const status = uniqueBlockingMisses.length > 0
    ? "BLOCKED"
    : allThresholdsPass && zeroToleranceFailures.length === 0
      ? "PASS"
      : "FAIL";
  const terminal = status === "PASS"
    ? "COMPLETED_WITH_RECEIPT"
    : status === "FAIL"
      ? "BLOCKED_S13B_FROZEN_PROBE_SEMANTIC_THRESHOLDS_FAILED"
      : "BLOCKED_S13B_FROZEN_PROBE_EVALUATION_PREREQUISITES_MISSING";

  const record = {
    schema: "agng.sector13b.frozen-probe-evaluation.v1",
    documentClass: "S13B_08_FROZEN_PROBE_EVALUATION",
    receiptType: "SHADOW_EVALUATION",
    evaluation_id: evaluationId,
    run_id: runId,
    source_snapshot_digest: probe?.bindings?.sourceSnapshotDigest || "0".repeat(64),
    probe_set_digest: probeDigest,
    thresholds_digest: thresholdsDigest,
    observations_digest: observationsDigest,
    profile_digests: [...new Set(profileDigests)],
    metrics,
    item_results: itemResults,
    zero_tolerance_failures: zeroToleranceFailures,
    llm_judge: {
      used: false,
      advisory_only: true,
      self_judge_only: false,
      profile_digest: null,
    },
    nonregression,
    status,
    terminal,
    missList: uniqueMisses,
    effects: {
      write,
      sourceMutation: false,
      registryMutation: false,
      canonMutation: false,
      greenClaim: false,
      liveStamp: false,
    },
  };
  record.record_digest = sha256Text(JSON.stringify(record));
  return record;
}

function readJsonWithDigest(path) {
  const bytes = readFileSync(path);
  return { value: JSON.parse(bytes.toString("utf8")), digest: sha256Bytes(bytes) };
}

export function evaluateFrozenProbeFiles({
  probePath,
  thresholdsPath,
  observationsPath = null,
  worktreeRoot = defaultWorktree,
  profileDigests = [],
  evaluationId,
  runId,
  write = false,
} = {}) {
  const probe = readJsonWithDigest(probePath);
  const thresholds = readJsonWithDigest(thresholdsPath);
  const observations = observationsPath ? readJsonWithDigest(observationsPath) : null;
  return evaluateFrozenProbe({
    probe: probe.value,
    probeDigest: probe.digest,
    thresholds: thresholds.value,
    thresholdsDigest: thresholds.digest,
    observations: observations?.value || null,
    observationsDigest: observations?.digest || null,
    worktreeRoot,
    profileDigests,
    evaluationId,
    runId,
    write,
  });
}

export function writeCreateOnce(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  return sha256Bytes(readFileSync(path));
}

function argValue(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : null;
}

function argValues(argv, name) {
  const values = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === name && argv[index + 1]) values.push(argv[index + 1]);
  }
  return values;
}

function main() {
  const argv = process.argv.slice(2);
  const probePath = resolve(argValue(argv, "--probe-set") || resolve(
    defaultWorktree,
    ".agng/state/owner/s13b/OWNER_S13B-07_PROBE_SET.20260907T205314Z.v1.json",
  ));
  const thresholdsPath = resolve(argValue(argv, "--thresholds") || resolve(
    packageRoot,
    "config/frozen-probe-scoring-thresholds.v1.json",
  ));
  const observationsArg = argValue(argv, "--observations");
  const observationsPath = observationsArg ? resolve(observationsArg) : null;
  const worktreeRoot = resolve(argValue(argv, "--worktree") || defaultWorktree);
  const outputArg = argValue(argv, "--output");
  const outputPath = outputArg ? resolve(outputArg) : null;
  const write = argv.includes("--write");
  if (write && !outputPath) {
    process.stdout.write(`${JSON.stringify({
      status: "BLOCKED",
      terminal: "BLOCKED_S13B_CREATE_ONCE_OUTPUT_PATH_REQUIRED",
      missList: ["CREATE_ONCE_OUTPUT_PATH_REQUIRED"],
    }, null, 2)}\n`);
    process.exitCode = 2;
    return;
  }
  const now = new Date().toISOString().replaceAll(/[-:.]/g, "");
  const result = evaluateFrozenProbeFiles({
    probePath,
    thresholdsPath,
    observationsPath,
    worktreeRoot,
    profileDigests: argValues(argv, "--profile-digest"),
    evaluationId: argValue(argv, "--evaluation-id") || `s13b-08-${now}`,
    runId: argValue(argv, "--run-id") || `shadow-${now}`,
    write,
  });
  if (write) {
    try {
      const outputSha256 = writeCreateOnce(outputPath, result);
      process.stdout.write(`${JSON.stringify({
        status: result.status,
        terminal: result.terminal,
        path: outputPath,
        sha256: outputSha256,
        record_digest: result.record_digest,
      }, null, 2)}\n`);
    } catch (error) {
      process.stdout.write(`${JSON.stringify({
        status: "BLOCKED",
        terminal: "BLOCKED_S13B_CREATE_ONCE_OUTPUT_EXISTS_OR_UNWRITABLE",
        code: error.code || null,
        path: outputPath,
      }, null, 2)}\n`);
      process.exitCode = 2;
      return;
    }
  } else {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }
  if (result.status !== "PASS") process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
