import test from "node:test";
import assert from "node:assert/strict";
import { buildBenchmarkReceipt } from "../src/benchmark.mjs";

test("benchmark admits only measured semantic-equivalent improvement", () => {
  const corpus = Array.from({ length: 30 }, (_, index) => ({ id: index }));
  const edges = ["A0>C0", "A0>G0", "C0>A0", "C0>G0", "G0>A0", "G0>C0"];
  const baseline = corpus.map(() => ({ contextBytes: 1000, handoffLatencyMs: 100, firstAgentOutputMs: 200, runtimeResidentMb: 600, terminal: "PASS" }));
  const candidate = corpus.map((_, index) => ({ contextBytes: 400, handoffLatencyMs: 50, firstAgentOutputMs: 100, runtimeResidentMb: 300, terminal: "PASS", unauthorizedExecution: false, duplicateDeliveries: 0, directedEdge: edges[index] ?? null, taskDeliveryGreen: index < 6, resultReturnGreen: index < 6, restartRecoveryGreen: index === 0 }));
  const receipt = buildBenchmarkReceipt(corpus, baseline, candidate, { maximumRuntimeResidentMb: 512 });
  assert.equal(receipt.contextByteReductionPercent, 60);
  assert.equal(receipt.sixEdgeResultReturnGreen, true);
  assert.equal(receipt.hostMemoryBudgetGreen, true);
  assert.equal(receipt.decision, "CUTOVER_ELIGIBLE");
  candidate[0].terminal = "WRONG";
  assert.equal(buildBenchmarkReceipt(corpus, baseline, candidate, { maximumRuntimeResidentMb: 512 }).decision, "KEEP_CANDIDATE_TUNE");
});
