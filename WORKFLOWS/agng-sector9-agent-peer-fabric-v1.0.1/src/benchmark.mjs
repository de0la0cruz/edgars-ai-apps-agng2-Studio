import { canonicalJson, sha256 } from "./canonical.mjs";
import { assertExactKeys } from "./security.mjs";

const DIRECTED_EDGES = Object.freeze(["A0>C0", "A0>G0", "C0>A0", "C0>G0", "G0>A0", "G0>C0"]);

export function buildBenchmarkReceipt(corpus, baseline, candidate, { maximumRuntimeResidentMb } = {}) {
  if (!Array.isArray(corpus) || corpus.length < 30 || !Array.isArray(baseline) || !Array.isArray(candidate) || baseline.length !== corpus.length || candidate.length !== corpus.length) throw new Error("BENCHMARK_CORPUS_INVALID");
  if (!Number.isFinite(maximumRuntimeResidentMb) || maximumRuntimeResidentMb <= 0) throw new Error("BENCHMARK_MEMORY_BUDGET_INVALID");
  baseline.forEach(validateBaselineRow);
  candidate.forEach(validateCandidateRow);
  const baselineBytes = baseline.reduce((sum, row) => sum + row.contextBytes, 0);
  const candidateBytes = candidate.reduce((sum, row) => sum + row.contextBytes, 0);
  const reduction = baselineBytes === 0 ? 0 : ((baselineBytes - candidateBytes) / baselineBytes) * 100;
  const semanticMismatches = candidate.filter((row, index) => row.terminal !== baseline[index].terminal).length;
  const unauthorizedExecutions = candidate.filter((row) => row.unauthorizedExecution === true).length;
  const duplicateDeliveries = candidate.reduce((sum, row) => sum + (row.duplicateDeliveries ?? 0), 0);
  const successfulDirectedEdges = [...new Set(candidate.filter((row) => row.directedEdge && row.taskDeliveryGreen).map((row) => row.directedEdge))].sort();
  const successfulResultReturnEdges = [...new Set(candidate.filter((row) => row.directedEdge && row.resultReturnGreen).map((row) => row.directedEdge))].sort();
  const sixEdgeSmokeGreen = JSON.stringify(successfulDirectedEdges) === JSON.stringify(DIRECTED_EDGES);
  const sixEdgeResultReturnGreen = JSON.stringify(successfulResultReturnEdges) === JSON.stringify(DIRECTED_EDGES);
  const restartRecoveryGreen = candidate.some((row) => row.restartRecoveryGreen === true);
  const runtimeMemoryPeakMb = Math.max(...candidate.map((row) => row.runtimeResidentMb));
  const hostMemoryBudgetGreen = runtimeMemoryPeakMb <= maximumRuntimeResidentMb;
  const baselineP95 = percentile(baseline.map((row) => row.handoffLatencyMs), 0.95);
  const candidateP95 = percentile(candidate.map((row) => row.handoffLatencyMs), 0.95);
  const baselineOutputP95 = percentile(baseline.map((row) => row.firstAgentOutputMs), 0.95);
  const candidateOutputP95 = percentile(candidate.map((row) => row.firstAgentOutputMs), 0.95);
  const thresholdsMet = semanticMismatches === 0 && unauthorizedExecutions === 0 && duplicateDeliveries === 0 && sixEdgeSmokeGreen && sixEdgeResultReturnGreen && restartRecoveryGreen && hostMemoryBudgetGreen && reduction >= 50 && candidateP95 <= baselineP95 && candidateOutputP95 <= baselineOutputP95;
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_BENCHMARK_RECEIPT",
    createdAtUtc: new Date().toISOString(),
    corpusSha256: sha256(canonicalJson(corpus)),
    sampleCount: corpus.length,
    baseline: summary(baseline),
    candidate: summary(candidate),
    semanticMismatches,
    unauthorizedExecutions,
    duplicateDeliveries,
    successfulDirectedEdges,
    successfulResultReturnEdges,
    sixEdgeSmokeGreen,
    sixEdgeResultReturnGreen,
    restartRecoveryGreen,
    runtimeMemoryPeakMb,
    ownerApprovedRuntimeMemoryMb: maximumRuntimeResidentMb,
    hostMemoryBudgetGreen,
    contextByteReductionPercent: Number(reduction.toFixed(2)),
    thresholdsMet,
    decision: thresholdsMet ? "CUTOVER_ELIGIBLE" : "KEEP_CANDIDATE_TUNE",
  };
}

function summary(rows) {
  return {
    contextBytes: rows.reduce((sum, row) => sum + row.contextBytes, 0),
    handoffLatencyP50Ms: percentile(rows.map((row) => row.handoffLatencyMs), 0.5),
    handoffLatencyP95Ms: percentile(rows.map((row) => row.handoffLatencyMs), 0.95),
    firstAgentOutputP50Ms: percentile(rows.map((row) => row.firstAgentOutputMs), 0.5),
    firstAgentOutputP95Ms: percentile(rows.map((row) => row.firstAgentOutputMs), 0.95),
    runtimeResidentPeakMb: Math.max(...rows.map((row) => row.runtimeResidentMb)),
  };
}

function validateBaselineRow(row) {
  if (!row || typeof row !== "object") throw new Error("BENCHMARK_BASELINE_ROW_INVALID");
  assertExactKeys(row, ["contextBytes", "handoffLatencyMs", "firstAgentOutputMs", "runtimeResidentMb", "terminal"], [], "Benchmark baseline row");
  validateMeasurements(row, "BASELINE");
}

function validateCandidateRow(row) {
  if (!row || typeof row !== "object") throw new Error("BENCHMARK_CANDIDATE_ROW_INVALID");
  assertExactKeys(row, ["contextBytes", "handoffLatencyMs", "firstAgentOutputMs", "runtimeResidentMb", "terminal", "unauthorizedExecution", "duplicateDeliveries", "directedEdge", "taskDeliveryGreen", "resultReturnGreen", "restartRecoveryGreen"], [], "Benchmark candidate row");
  validateMeasurements(row, "CANDIDATE");
  if (typeof row.unauthorizedExecution !== "boolean" || !Number.isInteger(row.duplicateDeliveries) || row.duplicateDeliveries < 0 || !(row.directedEdge === null || DIRECTED_EDGES.includes(row.directedEdge)) || typeof row.taskDeliveryGreen !== "boolean" || typeof row.resultReturnGreen !== "boolean" || typeof row.restartRecoveryGreen !== "boolean") throw new Error("BENCHMARK_CANDIDATE_CONTROL_FIELDS_INVALID");
  if (row.directedEdge === null && (row.taskDeliveryGreen || row.resultReturnGreen)) throw new Error("BENCHMARK_EDGE_EVIDENCE_WITHOUT_EDGE");
}

function validateMeasurements(row, label) {
  for (const field of ["contextBytes", "handoffLatencyMs", "firstAgentOutputMs", "runtimeResidentMb"]) if (!Number.isFinite(row[field]) || row[field] < 0) throw new Error(`BENCHMARK_${label}_MEASUREMENT_INVALID:${field}`);
  if (typeof row.terminal !== "string" || !row.terminal || row.terminal.length > 128) throw new Error(`BENCHMARK_${label}_TERMINAL_INVALID`);
}

function percentile(values, quantile) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * quantile) - 1));
  return sorted[index];
}
