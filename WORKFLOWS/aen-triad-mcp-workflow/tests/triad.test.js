import test from "node:test";
import assert from "node:assert/strict";
import { PAIRS, READINESS_GATES, ROOTS, thirdRoot } from "../src/constants.js";
import { attest, testMesh } from "./helpers.js";

test("three pair-specific seals plus W5-W8 yield computed GREEN", () => {
  const mesh = testMesh();
  try {
    const subjects = {};
    for (const root of ROOTS) subjects[root] = attest(mesh.services[root], root).subject;

    for (const [left, right] of PAIRS) {
      const payload = JSON.stringify({ pair: `${left}-${right}`, purpose: "test-seal" });
      const proposed = mesh.services[left].proposeHandshake(right, subjects[left], payload);
      mesh.services[right].ackHandshake(
        proposed.handshake_id,
        subjects[right],
        proposed.payload_bytes,
      );
      mesh.services[left].handshakeReadback(
        proposed.handshake_id,
        subjects[left],
        subjects[right],
        proposed.payload_bytes,
      );
      mesh.services[right].handshakeReadback(
        proposed.handshake_id,
        subjects[right],
        subjects[left],
        proposed.payload_bytes,
      );
      const sealed = mesh.services[thirdRoot(left, right)].validateHandshake(
        proposed.handshake_id,
        subjects[left],
        subjects[right],
        proposed.payload_bytes,
      );
      assert.equal(sealed.state, "SEALED");
    }

    for (let rootIndex = 0; rootIndex < ROOTS.length; rootIndex += 1) {
      const root = ROOTS[rootIndex];
      const validator = ROOTS[(rootIndex + 1) % ROOTS.length];
      for (const gate of READINESS_GATES) {
        const evidence = mesh.services[root].readinessAttest(
          gate,
          JSON.stringify({ root, gate, check: "pass", source: "test" }),
        );
        mesh.services[validator].readinessValidate(evidence.evidence_id, evidence.evidence_bytes);
      }
    }
    const status = mesh.owner.status();
    assert.equal(status.triad.state, "GREEN");
    assert.equal(
      status.triad.pairs.every((pair) => pair.state === "SEALED"),
      true,
    );
    assert.equal(
      status.triad.readiness.every((gate) => gate.state === "GREEN"),
      true,
    );
    assert.equal(status.external_surfaces.AEN_COSMOS.state, "PARKED");
    assert.equal(status.chain.mode, "LOCAL_PROVISIONAL");
  } finally {
    mesh.cleanup();
  }
});
