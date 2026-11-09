import test from "node:test";
import assert from "node:assert/strict";
import { testMesh } from "./helpers.js";

test("continuity ledger is valid and append-only", () => {
  const mesh = testMesh();
  try {
    const initial = mesh.ledger.verifyChain();
    assert.equal(initial.valid, true);
    assert.equal(initial.event_count, 1);
    assert.throws(
      () => mesh.ledger.db.prepare("UPDATE ledger_events SET actor = 'tamper' WHERE seq = 1").run(),
      /append-only/,
    );
    assert.throws(
      () => mesh.ledger.db.prepare("DELETE FROM ledger_events WHERE seq = 1").run(),
      /append-only/,
    );
    assert.equal(mesh.ledger.verifyChain().valid, true);
  } finally {
    mesh.cleanup();
  }
});
