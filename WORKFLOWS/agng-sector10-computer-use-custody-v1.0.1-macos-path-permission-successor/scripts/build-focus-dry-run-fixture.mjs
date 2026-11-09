#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { assertExactKeys, canonicalize, isSha256, parseJsonStrict, sha256Bytes, sha256Json } from "../src/canonical.mjs";
import { invariant } from "../src/errors.mjs";

const MAX_PROBE_BYTES = 65_536;
const MAX_PROBE_AGE_MS = 60_000;
const MAX_FUTURE_SKEW_MS = 30_000;
const FIXTURE_LIFETIME_MS = 300_000;

function boundedIdentifier(value, pattern, code, message) {
  invariant(typeof value === "string" && pattern.test(value), code, message);
  return value;
}

export function validateFocusProbeRecord(probe, { now = new Date(), requireFresh = true } = {}) {
  assertExactKeys(probe, [
    "schemaVersion", "documentClass", "probeMode", "terminal", "observation", "displayTopologyDigestSha256",
    "tccAccessibilityTrusted", "eventListenAccessTrusted", "eventPostAccessTrusted", "rawWindowTitlePresent",
    "screenshotsCaptured", "eventsPosted", "brokerContacted", "clipboardAccessed", "tccMutationAttempted",
    "secretValuesPresent", "observedAtUtc"
  ], "successful focus probe");
  invariant(probe.schemaVersion === "1.0" && probe.documentClass === "AGNG_COMPUTER_USE_FOCUS_PROBE", "FOCUS_PROBE_IDENTITY_INVALID", "Focus probe identity is invalid.");
  invariant(probe.probeMode === "READ_ONLY" && probe.terminal === "FOCUS_PROBE_OBSERVED_NO_EFFECT", "FOCUS_PROBE_NOT_SUCCESSFUL", "Dry-run fixture construction requires one successful read-only focus probe.");
  invariant(probe.rawWindowTitlePresent === false && probe.screenshotsCaptured === false && probe.eventsPosted === 0 && probe.brokerContacted === false && probe.clipboardAccessed === false && probe.tccMutationAttempted === false && probe.secretValuesPresent === false, "FOCUS_PROBE_EFFECT_BOUNDARY_INVALID", "Focus probe does not establish the required no-effect/privacy boundary.");
  for (const key of ["tccAccessibilityTrusted", "eventListenAccessTrusted", "eventPostAccessTrusted"]) invariant(typeof probe[key] === "boolean", "FOCUS_PROBE_PREFLIGHT_INVALID", `${key} must be Boolean.`);
  invariant(probe.tccAccessibilityTrusted === true, "FOCUS_PROBE_ACCESSIBILITY_UNAVAILABLE", "A successful focus observation requires Accessibility preflight true.");
  invariant(isSha256(probe.displayTopologyDigestSha256), "FOCUS_PROBE_DISPLAY_DIGEST_INVALID", "Focus probe display topology digest is invalid.");

  const observation = probe.observation;
  assertExactKeys(observation, ["consoleUser", "consoleUid", "frontmostBundleId", "frontmostPid", "focusedWindow"], "focus probe observation");
  boundedIdentifier(observation.consoleUser, /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u, "FOCUS_PROBE_CONSOLE_USER_INVALID", "Focus probe console user is invalid.");
  invariant(Number.isSafeInteger(observation.consoleUid) && observation.consoleUid > 0 && observation.consoleUid <= 4_294_967_295, "FOCUS_PROBE_CONSOLE_UID_INVALID", "Focus probe console UID is invalid.");
  boundedIdentifier(observation.frontmostBundleId, /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/u, "FOCUS_PROBE_BUNDLE_ID_INVALID", "Focus probe bundle identifier is invalid.");
  invariant(Number.isSafeInteger(observation.frontmostPid) && observation.frontmostPid > 0 && observation.frontmostPid <= 2_147_483_647, "FOCUS_PROBE_PID_INVALID", "Focus probe frontmost PID is invalid.");
  const window = observation.focusedWindow;
  assertExactKeys(window, ["role", "subrole", "titleSha256", "frameRoundedPoints"], "focus probe window");
  invariant(window.role === "AXWindow" && typeof window.subrole === "string" && /^AX[A-Za-z0-9_]{1,126}$/u.test(window.subrole), "FOCUS_PROBE_WINDOW_IDENTITY_INVALID", "Focus probe AX window identity is invalid.");
  invariant(isSha256(window.titleSha256), "FOCUS_PROBE_TITLE_DIGEST_INVALID", "Focus probe title digest is invalid.");
  const frame = window.frameRoundedPoints;
  assertExactKeys(frame, ["x", "y", "width", "height"], "focus probe frame");
  for (const key of ["x", "y", "width", "height"]) invariant(Number.isSafeInteger(frame[key]), "FOCUS_PROBE_FRAME_INVALID", "Focus probe frame must use integer-rounded points.");
  invariant(frame.width > 0 && frame.height > 0 && frame.width <= 100_000 && frame.height <= 100_000 && frame.x >= -100_000 && frame.x <= 100_000 && frame.y >= -100_000 && frame.y <= 100_000, "FOCUS_PROBE_FRAME_INVALID", "Focus probe frame is outside the closed bounds.");

  const observedAtMs = Date.parse(probe.observedAtUtc);
  invariant(Number.isFinite(observedAtMs) && probe.observedAtUtc.endsWith("Z"), "FOCUS_PROBE_TIME_INVALID", "Focus probe timestamp must be UTC ISO-8601.");
  if (requireFresh) {
    invariant(now instanceof Date && Number.isFinite(now.getTime()), "FOCUS_FIXTURE_CLOCK_INVALID", "Fixture builder clock is invalid.");
    invariant(observedAtMs <= now.getTime() + MAX_FUTURE_SKEW_MS && now.getTime() - observedAtMs <= MAX_PROBE_AGE_MS, "FOCUS_PROBE_STALE", "Focus probe is outside the one-minute fixture-construction window.");
  }
  return probe;
}

export function buildFocusDryRunFixture(probe, options = {}) {
  validateFocusProbeRecord(probe, options);
  const probeSha256 = sha256Json(probe);
  const derive = (label) => sha256Bytes(Buffer.from(`${label}\u001f${probeSha256}`, "utf8"));
  const actionId = `act_${derive("focus-dry-run-action").slice(0, 32)}`;
  const action = {
    type: "KEY_CHORD",
    keyChord: { keyCode: 53, modifiers: [], repeatCount: 1 }
  };
  const expectedFocus = structuredClone(probe.observation);
  const operationIntent = {
    schemaVersion: "1.0",
    documentClass: "AGNG_COMPUTER_USE_OPERATION_INTENT",
    actionId,
    requestedMode: "DRY_RUN",
    expectedFocus,
    action
  };
  return {
    schemaVersion: "1.0",
    documentClass: "AGNG_COMPUTER_USE_ACTION",
    actionAuthorizationId: `actauth_${derive("focus-dry-run-authorization").slice(0, 32)}`,
    actionId,
    requestedMode: "DRY_RUN",
    operationIntentSha256: sha256Json(operationIntent),
    lease: {
      leaseId: `lease_dryrun_${derive("focus-dry-run-lease").slice(0, 32)}`,
      epochId: "epoch_dryrun_focus_probe_v1",
      fence: 1,
      scopeDigestSha256: sha256Json({ documentClass: "AGNG_FOCUS_DRY_RUN_SCOPE", probeSha256, displayTopologyDigestSha256: probe.displayTopologyDigestSha256 }),
      expiresAtUtc: new Date(Date.parse(probe.observedAtUtc) + FIXTURE_LIFETIME_MS).toISOString()
    },
    expectedFocus,
    action
  };
}

async function loadCanonicalProbe(path) {
  invariant(typeof path === "string" && resolve(path) === path, "FOCUS_PROBE_PATH_INVALID", "--probe must be an absolute normalized path.");
  const bytes = await readFile(path);
  invariant(bytes.length > 1 && bytes.length <= MAX_PROBE_BYTES, "FOCUS_PROBE_BYTES_INVALID", "Focus probe file is empty or oversized.");
  const probe = parseJsonStrict(bytes.toString("utf8"), "focus probe record");
  invariant(bytes.equals(Buffer.from(`${canonicalize(probe)}\n`, "utf8")), "FOCUS_PROBE_NOT_CANONICAL", "Focus probe file must contain one canonical JSON record and one newline.");
  return probe;
}

function parseArgs(argv) {
  invariant(argv.length === 2 && argv[0] === "--probe", "FOCUS_FIXTURE_USAGE", "Usage: node scripts/build-focus-dry-run-fixture.mjs --probe /absolute/probe.json");
  return argv[1];
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  const probe = await loadCanonicalProbe(parseArgs(process.argv.slice(2)));
  process.stdout.write(`${canonicalize(buildFocusDryRunFixture(probe))}\n`);
}
