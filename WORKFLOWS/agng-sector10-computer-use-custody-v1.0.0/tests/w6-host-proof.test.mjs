import assert from "node:assert/strict";
import { lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";

import { canonicalize, parseJsonStrict, sha256Bytes } from "../src/canonical.mjs";
import { runW6HostProof } from "../scripts/run-w6-host-proof.mjs";
import { validateAgainstSchema } from "../scripts/schema-validator.mjs";

const PACKAGE_ROOT = resolve(new URL("..", import.meta.url).pathname);
const CONFIG_PATH = resolve(PACKAGE_ROOT, "config/host-bound.v1.0.json");
const REQUIRED_CATEGORIES = [
  "CONFLICT_DOMAIN",
  "FAIRNESS",
  "CONCURRENCY",
  "FENCE_REPLAY",
  "ROLLBACK",
  "RECOVERY",
  "WRITE_FORWARD",
  "JOURNAL",
  "RUNTIME_SINGLETON",
  "PRIVACY_SOURCE",
  "TEMP_STATE"
];

test("W6 host proof executes the exact sealed 43-case non-effectful catalog and emits one closed canonical receipt", async () => {
  const outputRoot = await mkdtemp(resolve(tmpdir(), "sector10-w6-receipt-test-"));
  const outputPath = resolve(outputRoot, "receipt.json");
  try {
    const receipt = await runW6HostProof({
      configPath: CONFIG_PATH,
      outputPath,
      generatedAt: new Date("2026-08-15T12:30:00.000Z")
    });
    const bytes = await readFile(outputPath);
    const parsed = parseJsonStrict(bytes.toString("utf8"), "W6 receipt test output");
    assert.equal(bytes.equals(Buffer.from(`${canonicalize(receipt)}\n`, "utf8")), true);
    assert.deepEqual(parsed, receipt);

    const schema = parseJsonStrict(await readFile(resolve(PACKAGE_ROOT, "schemas/w6-host-proof-receipt.schema.json"), "utf8"), "W6 receipt schema");
    validateAgainstSchema(schema, receipt, "executable W6 host proof receipt");

    assert.equal(receipt.documentClass, "AGNG_SECTOR10_W6_HOST_PROOF_RECEIPT");
    assert.equal(receipt.terminal, "SECTOR10_W6_HOST_PROOF_GREEN_NON_EFFECTFUL");
    assert.equal(receipt.caseCatalogSha256, "6d17748fb9786353c01336da16fe1cc453733c1f2f4bd734d0f9f255868e55ed");
    assert.equal(receipt.caseCount, 43);
    assert.equal(receipt.caseCount, receipt.cases.length);
    assert.equal(receipt.passedCount, receipt.caseCount);
    assert.equal(receipt.failedCount, 0);
    assert.equal(new Set(receipt.cases.map(({ caseId }) => caseId)).size, receipt.caseCount);
    for (const category of REQUIRED_CATEGORIES) assert.ok(receipt.cases.some((entry) => entry.category === category), category);
    assert.ok(receipt.timing.p95 >= receipt.timing.p50);
    assert.ok(receipt.timing.total >= receipt.timing.p95);
    assert.ok(receipt.journalBytes >= 2_000_000);
    assert.equal(receipt.configSha256, sha256Bytes(await readFile(CONFIG_PATH)));
    assert.equal(receipt.temporaryStateRemoved, true);
    assert.deepEqual(receipt.effectBoundary, {
      actuatorInvocations: 0,
      authorityEstablished: false,
      clipboardReads: 0,
      clipboardWrites: 0,
      custodyTransferred: false,
      externalEffects: 0,
      externalEffectsAuthorized: false,
      externalNetworkRequests: 0,
      guiEventsPosted: 0,
      hostConfigurationMutations: 0,
      receiptFilesWritten: 1,
      runtimeActivated: false,
      semanticOutcomeEstablished: false,
      socketsListened: 0,
      subprocessesSpawned: 0,
      syntheticActiveFixtureOnly: true,
      tccMutations: 0,
      tccPrompts: 0,
      temporaryFilesCreated: true
    });
    assert.doesNotMatch(bytes.toString("utf8"), /PRIVATE KEY|rawWindowTitle|service_role|mnemonic/u);
  } finally {
    await rm(outputRoot, { recursive: true, force: false });
  }
});

test("W6 receipt schema rejects unknown fields, effect claims, contradictory green counts, failed green cases, and a truncated sealed catalog", async () => {
  const schema = parseJsonStrict(await readFile(resolve(PACKAGE_ROOT, "schemas/w6-host-proof-receipt.schema.json"), "utf8"), "W6 receipt schema");
  const fixture = parseJsonStrict(await readFile(resolve(PACKAGE_ROOT, "examples/w6-host-proof-receipt.example.json"), "utf8"), "W6 receipt fixture");
  validateAgainstSchema(schema, fixture, "W6 example");
  assert.throws(() => validateAgainstSchema(schema, { ...fixture, ambientAuthority: true }, "unknown field"), /additionalProperty/u);
  assert.throws(() => validateAgainstSchema(schema, { ...fixture, effectBoundary: { ...fixture.effectBoundary, guiEventsPosted: 1 } }, "GUI effect"), /const/u);
  assert.throws(() => validateAgainstSchema(schema, { ...fixture, caseCatalogSha256: "f".repeat(64) }, "wrong catalog"), /const/u);
  assert.throws(() => validateAgainstSchema(schema, { ...fixture, passedCount: 42 }, "contradictory green count"), /oneOf/u);
  const failedGreenCases = structuredClone(fixture.cases);
  failedGreenCases[0] = { ...failedGreenCases[0], status: "FAIL", errorCode: "SYNTHETIC_FAILURE" };
  assert.throws(() => validateAgainstSchema(schema, { ...fixture, cases: failedGreenCases }, "failed case under green terminal"), /oneOf/u);
  assert.throws(() => validateAgainstSchema(schema, { ...fixture, cases: fixture.cases.slice(0, 42), caseCount: 42, passedCount: 42 }, "short catalog"), /const|minItems/u);
});

test("W6 runner rejects package-local output before creating a receipt", async () => {
  const forbiddenOutput = resolve(PACKAGE_ROOT, "w6-host-proof.forbidden.json");
  await assert.rejects(
    () => runW6HostProof({ configPath: CONFIG_PATH, outputPath: forbiddenOutput }),
    /outside the immutable package/u
  );
  await assert.rejects(() => lstat(forbiddenOutput), (error) => error.code === "ENOENT");
});

test("W6 runner rejects an ACTIVE input instead of reinterpreting it as shadow", async () => {
  const scratch = await mkdtemp(resolve(tmpdir(), "sector10-w6-active-input-test-"));
  try {
    const activePath = resolve(scratch, "fabricated-active.json");
    const outputPath = resolve(scratch, "receipt.json");
    const candidate = parseJsonStrict(await readFile(CONFIG_PATH, "utf8"), "candidate fixture");
    candidate.runtimeMode = "ACTIVE";
    candidate.allowActivation = true;
    await writeFile(activePath, `${canonicalize(candidate)}\n`, { mode: 0o600 });
    await assert.rejects(
      () => runW6HostProof({ configPath: activePath, outputPath }),
      /requires the verified runtime-shadow CANDIDATE/u
    );
    await assert.rejects(() => lstat(outputPath), (error) => error.code === "ENOENT");
  } finally {
    await rm(scratch, { recursive: true, force: false });
  }
});

test("W6 runner source has no subprocess, network-client, actuator, GUI, clipboard, or TCC execution path", async () => {
  const source = await readFile(resolve(PACKAGE_ROOT, "scripts/run-w6-host-proof.mjs"), "utf8");
  const forbidden = [
    ["node:child", "_process"].join(""),
    ["node:h", "ttp"].join(""),
    ["node:h", "ttps"].join(""),
    ["node:n", "et"].join(""),
    ["CGEvent", "Post"].join(""),
    ["AXIsProcess", "TrustedWithOptions"].join(""),
    ["NSPaste", "board"].join(""),
    ["osas", "cript"].join(""),
    ["--probe-", "focus"].join("")
  ];
  assert.deepEqual(forbidden.filter((term) => source.includes(term)), []);
  assert.match(source, /new CustodyEngine/u);
  assert.match(source, /new CustodyBroker/u);
  assert.match(source, /new CustodyJournal/u);
  assert.doesNotMatch(source, /\.listen\s*\(/u);
});
