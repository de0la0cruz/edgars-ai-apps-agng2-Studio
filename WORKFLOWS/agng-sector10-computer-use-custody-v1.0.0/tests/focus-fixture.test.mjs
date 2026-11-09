import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

import { canonicalize, parseJsonStrict, sha256Json } from "../src/canonical.mjs";
import { buildFocusDryRunFixture, validateFocusProbeRecord } from "../scripts/build-focus-dry-run-fixture.mjs";
import { validateAgainstSchema } from "../scripts/schema-validator.mjs";

const PACKAGE_ROOT = resolve(new URL("..", import.meta.url).pathname);

async function json(relativePath) {
  return parseJsonStrict(await readFile(resolve(PACKAGE_ROOT, relativePath), "utf8"), relativePath);
}

test("focus probe record is closed, privacy-minimized, and deterministically builds a no-event dry-run action", async () => {
  const probe = await json("examples/focus-probe.example.json");
  const now = new Date("2026-08-15T12:00:30.000Z");
  validateFocusProbeRecord(probe, { now });
  const first = buildFocusDryRunFixture(probe, { now });
  const second = buildFocusDryRunFixture(probe, { now });
  assert.equal(canonicalize(first), canonicalize(second));
  assert.equal(first.requestedMode, "DRY_RUN");
  assert.equal(first.expectedFocus.focusedWindow.titleSha256, probe.observation.focusedWindow.titleSha256);
  assert.equal(first.lease.expiresAtUtc, "2026-08-15T12:05:00.000Z");
  assert.equal(first.action.type, "KEY_CHORD");
  assert.equal("title" in first.expectedFocus.focusedWindow, false);

  const intent = {
    schemaVersion: "1.0",
    documentClass: "AGNG_COMPUTER_USE_OPERATION_INTENT",
    actionId: first.actionId,
    requestedMode: first.requestedMode,
    expectedFocus: first.expectedFocus,
    action: first.action
  };
  assert.equal(first.operationIntentSha256, sha256Json(intent));
  validateAgainstSchema(await json("schemas/computer-use-action.schema.json"), first, "built focus dry-run fixture");
});

test("focus fixture builder rejects unknown, effectful, failed, and stale probe records", async () => {
  const probe = await json("examples/focus-probe.example.json");
  const now = new Date("2026-08-15T12:00:30.000Z");
  assert.throws(() => validateFocusProbeRecord({ ...probe, rawWindowTitle: "forbidden" }, { now }), /unknown fields/u);
  assert.throws(() => validateFocusProbeRecord({ ...probe, eventsPosted: 1 }, { now }), /no-effect\/privacy boundary/u);
  assert.throws(() => validateFocusProbeRecord({ ...probe, terminal: "FOCUS_PROBE_UNAVAILABLE_NO_EFFECT" }, { now }), /successful read-only focus probe/u);
  assert.throws(() => validateFocusProbeRecord(probe, { now: new Date("2026-08-15T12:02:00.001Z") }), /one-minute/u);
});
