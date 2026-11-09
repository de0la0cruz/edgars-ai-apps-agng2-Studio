import { describe, expect, it } from "vitest";

import * as packageRoot from "../src/index.js";

describe("AEN operator package-root boundary", () => {
  it("exports the fixed observed controller without test, collector, or brand internals", () => {
    const exports = packageRoot as Record<string, unknown>;
    expect(exports.verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse).toBeTypeOf("function");
    expect(exports.runD1AController).toBeTypeOf("function");

    for (const forbidden of [
      "verifyAndMaterializeA2PrelaunchCandidateAtPointOfUseForTestOnly",
      "assertAuthenticA2PrelaunchPointOfUseMaterialization",
      "assertAuthenticA2PrelaunchPointOfUseMaterializationStable",
      "assertMaterializationActivationBindingForTestOnly",
      "assertProvisionReceiptBindingsForTestOnly",
      "superviseInheritedD1AFixtureForTestOnly",
      "superviseInheritedD1ANode",
      "superviseInheritedD1ANodeWithFixedLiveObservation",
      "collectD1ALoopbackFinalizedHead",
      "collectD1ALoopbackRpcEvidenceAfter",
      "bindExpectedDarwinProcessIdentity",
    ]) {
      expect(exports).not.toHaveProperty(forbidden);
    }
  });
});
