import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { openRequest } from "../src/request.mjs";
import { inspectRequest, submitEncodedResponse, runForcedGateway } from "../src/gateway.mjs";
import { admitRequest } from "../src/admit.mjs";
import { verifyHandoffDirectory } from "../src/verify-handoff.mjs";
import {
  commitSyntheticProductionDecision,
  context,
  decisionPaths,
  encodeEnvelope,
  testConfiguration,
  writeInputs,
} from "./helpers.mjs";

test("direct test submission is signed evidence but is never admissible or handed off", async () => {
  const configuration = await testConfiguration();
  const spec = localA0Spec();
  const { specPath, contextPath } = await writeInputs(configuration, spec);
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  const result = await submitEncodedResponse(
    configuration,
    opened.requestId,
    encodeEnvelope(inspection, { route: "ROUTE:A0", body: "Audit exact bytes" }),
  );

  assert.equal(result.terminal, "TEST_ONLY_NOT_ADMISSIBLE");
  assert.equal(result.underlyingTerminal, "OWNER_MOBILE_DECISION_APPROVED");
  assert.equal(result.accepted, false);
  await assert.rejects(
    () => admitRequest({ configuration, requestId: opened.requestId, contextPath, notifyAgentastic: false }),
    /TEST_ONLY_DECISION_NOT_ADMISSIBLE/,
  );
  assert.equal(existsSync(resolve(configuration.paths.worktree, configuration.host.inboxes.A0, opened.requestId)), false);
  assert.equal(existsSync(resolve(configuration.paths.runtimeRoot, "archive", opened.requestId)), false);
});

test("32 identical concurrent test submissions converge on one signed non-admissible decision", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration);
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  const encoded = encodeEnvelope(inspection);
  const results = await Promise.all(
    Array.from({ length: 32 }, () => submitEncodedResponse(configuration, opened.requestId, encoded)),
  );

  assert.equal(results.length, 32);
  assert.ok(results.every((result) => result.terminal === "TEST_ONLY_NOT_ADMISSIBLE"));
  assert.ok(results.every((result) => result.underlyingTerminal === "OWNER_MOBILE_DECISION_APPROVED"));
  assert.ok(results.every((result) => result.accepted === false));
  assert.ok(results.filter((result) => result.idempotentReplay).length >= 31);
  assert.equal(new Set(results.map((result) => result.decisionSha256)).size, 1);

  const decision = JSON.parse(readFileSync(decisionPaths(configuration, opened.requestId).decision, "utf8"));
  assert.equal(decision.payload.testOnly, true);
  assert.equal(decision.payload.response.status, "APPROVED");
});

test("32 divergent concurrent submissions preserve one winner and reject every conflicting replay", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration);
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  const approve = encodeEnvelope(inspection, { status: "APPROVED", body: "approve" });
  const deny = encodeEnvelope(inspection, { status: "DENIED", body: "deny" });
  const settled = await Promise.allSettled(
    Array.from({ length: 32 }, (_, index) =>
      submitEncodedResponse(configuration, opened.requestId, index % 2 === 0 ? approve : deny),
    ),
  );
  const fulfilled = settled.filter((entry) => entry.status === "fulfilled").map((entry) => entry.value);
  const rejected = settled.filter((entry) => entry.status === "rejected").map((entry) => entry.reason);

  assert.equal(settled.length, 32);
  assert.ok(fulfilled.length >= 1);
  assert.ok(fulfilled.every((result) => result.accepted === false));
  assert.ok(fulfilled.every((result) => ["TEST_ONLY_NOT_ADMISSIBLE", "TEST_ONLY_DIVERGENT_REPLAY_REJECTED"].includes(result.terminal)));
  assert.ok(
    fulfilled.some((result) => result.terminal === "TEST_ONLY_DIVERGENT_REPLAY_REJECTED") ||
      rejected.some((error) => /DIVERGENT_REPLAY_REJECTED/.test(String(error?.message || error))),
  );

  const decision = JSON.parse(readFileSync(decisionPaths(configuration, opened.requestId).decision, "utf8"));
  assert.ok(["APPROVED", "DENIED"].includes(decision.payload.response.status));
  assert.equal(decision.payload.testOnly, true);
});

test("quarantine replay remains non-admissible and never stores the raw secret", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration);
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  const secret = "sk-0123456789abcdefghijk";
  const encoded = encodeEnvelope(inspection, { body: secret });
  const first = await submitEncodedResponse(configuration, opened.requestId, encoded);
  const replay = await submitEncodedResponse(configuration, opened.requestId, encoded);

  assert.equal(first.terminal, "TEST_ONLY_NOT_ADMISSIBLE");
  assert.equal(first.underlyingTerminal, "QUARANTINED");
  assert.equal(first.accepted, false);
  assert.equal(replay.terminal, "TEST_ONLY_NOT_ADMISSIBLE");
  assert.equal(replay.underlyingTerminal, "QUARANTINED");
  assert.equal(replay.accepted, false);
  assert.equal(replay.idempotentReplay, true);

  const decisionText = readFileSync(decisionPaths(configuration, opened.requestId).decision, "utf8");
  assert.equal(decisionText.includes(secret), false);
  assert.equal(JSON.parse(decisionText).payload.rawResponseStored, false);
});

test("MODIFIED decision is sealed as data and produces no handoff", async () => {
  const configuration = await testConfiguration();
  const spec = {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_OPEN_SPEC",
    mode: "EDIT",
    effectClass: "OWNER_TEXT_EDIT",
    subjectSummary: "Owner text candidate",
    allowedRoutes: ["ROUTE:A0"],
    suggestedRoute: "ROUTE:A0",
    priority: 0,
    pushSafe: false,
    prepop: "old text",
  };
  const { specPath, contextPath } = await writeInputs(configuration, spec);
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  await commitSyntheticProductionDecision(configuration, inspection, {
    status: "MODIFIED",
    route: "ROUTE:A0",
    body: "new candidate",
  });

  const completion = await admitRequest({
    configuration,
    requestId: opened.requestId,
    contextPath,
    notifyAgentastic: false,
  });
  assert.deepEqual(completion.handoffs, []);
  assert.equal(existsSync(resolve(configuration.paths.worktree, configuration.host.inboxes.A0, opened.requestId)), false);
  assert.equal(existsSync(resolve(configuration.paths.runtimeRoot, "archive", opened.requestId, "handoff-completion.v2.json")), true);
});

test("admission refuses the selected route when fresh custody for its exact inbox is missing", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration, localA0Spec());
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  await commitSyntheticProductionDecision(configuration, inspection, { route: "ROUTE:A0" });

  const admissionContext = context(configuration);
  const requiredResource = `fs:${resolve(configuration.paths.worktree, configuration.host.inboxes.A0)}`;
  admissionContext.acceptedCustody = admissionContext.acceptedCustody.filter((token) => token.resource !== requiredResource);
  await writeFile(contextPath, `${JSON.stringify(admissionContext)}\n`);

  await assert.rejects(
    () => admitRequest({ configuration, requestId: opened.requestId, contextPath, notifyAgentastic: false }),
    /Admission context lacks accepted custody/,
  );
  assert.equal(existsSync(resolve(configuration.paths.worktree, configuration.host.inboxes.A0, opened.requestId)), false);
});

test("completed admission replays byte-identically and does not duplicate Agentastic pointers", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration, localA0Spec());
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  await commitSyntheticProductionDecision(configuration, inspection, { route: "ROUTE:A0" });

  const first = await admitRequest({ configuration, requestId: opened.requestId, contextPath, notifyAgentastic: true });
  const replay = await admitRequest({ configuration, requestId: opened.requestId, contextPath, notifyAgentastic: true });
  assert.deepEqual(replay, first);

  const inbox = resolve(configuration.paths.worktree, configuration.host.agentasticInboxes.A0);
  const marker = `AGNG_OWNER_MOBILE:${first.handoffs[0].sha256}`;
  const occurrences = (await readFile(inbox, "utf8")).split(marker).length - 1;
  assert.equal(occurrences, 1);
  assert.deepEqual(first.agentasticPointers, [{ target: "A0", inbox }]);
});

test("admission recovers deterministically from a crash-shaped state after pointer append but before completion publish", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration, localA0Spec());
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  await commitSyntheticProductionDecision(configuration, inspection, { route: "ROUTE:A0" });
  const expected = await admitRequest({ configuration, requestId: opened.requestId, contextPath, notifyAgentastic: true });
  await unlink(resolve(configuration.paths.runtimeRoot, "archive", opened.requestId, "handoff-completion.v2.json"));

  const recovered = await admitRequest({ configuration, requestId: opened.requestId, contextPath, notifyAgentastic: true });
  assert.deepEqual(recovered, expected);
  const inbox = resolve(configuration.paths.worktree, configuration.host.agentasticInboxes.A0);
  const marker = `AGNG_OWNER_MOBILE:${expected.handoffs[0].sha256}`;
  assert.equal((await readFile(inbox, "utf8")).split(marker).length - 1, 1);
});

test("archive replay rejects a rewritten source-archive manifest", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration, localA0Spec());
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  await commitSyntheticProductionDecision(configuration, inspection, { route: "ROUTE:A0" });
  await admitRequest({ configuration, requestId: opened.requestId, contextPath, notifyAgentastic: false });

  const archive = resolve(configuration.paths.runtimeRoot, "archive", opened.requestId);
  const commitPath = resolve(archive, "source-archive.commit.json");
  const commit = JSON.parse(await readFile(commitPath, "utf8"));
  commit.entries[0].sha256 = "0".repeat(64);
  await writeFile(commitPath, canonicalJson(commit));

  await assert.rejects(
    () => admitRequest({ configuration, requestId: opened.requestId, contextPath, notifyAgentastic: false }),
    /ARCHIVE_ENTRY_DIGEST_MISMATCH/,
  );
});

test("recipient verifier binds signed content even if C0 rewrites handoff bytes and ready digest", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration, localA0Spec());
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  await commitSyntheticProductionDecision(configuration, inspection, { route: "ROUTE:A0", body: "Audit exact bytes" });
  const completion = await admitRequest({ configuration, requestId: opened.requestId, contextPath, notifyAgentastic: false });
  const directory = completion.handoffs[0].directory;

  const verified = await verifyHandoffDirectory(configuration, directory, "A0");
  assert.equal(verified.terminal, "MOBILE_HANDOFF_SIGNATURE_VERIFIED_NONAUTHORITATIVE");
  assert.equal(verified.externalEffectsAuthorized, false);

  const handoffPath = resolve(directory, "handoff.v2.json");
  const handoff = JSON.parse(await readFile(handoffPath, "utf8"));
  handoff.subjectSummary = "C0-rewritten summary";
  const forgedBytes = canonicalJson(handoff);
  await writeFile(handoffPath, forgedBytes);
  await writeFile(resolve(directory, ".ready"), `${sha256(forgedBytes)}\n`);
  await assert.rejects(
    () => verifyHandoffDirectory(configuration, directory, "A0"),
    /HANDOFF_SIGNED_CONTENT_MISMATCH/,
  );
});

test("an orphaned decision claim fails closed and never becomes admissible", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration);
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  await mkdir(resolve(configuration.trust.decisionSpool, ".claims", opened.requestId), { recursive: true, mode: 0o700 });

  await assert.rejects(
    () => submitEncodedResponse(configuration, opened.requestId, encodeEnvelope(inspection)),
    /GATEWAY_DECISION_CLAIM_INCOMPLETE_QUARANTINED/,
  );
  await assert.rejects(
    () => admitRequest({ configuration, requestId: opened.requestId, contextPath, notifyAgentastic: false }),
    /SIGNED_GATEWAY_DECISION_UNAVAILABLE/,
  );
});

test("forced gateway accepts only the exact inspect and submit command grammar", async () => {
  const configuration = await testConfiguration();
  await assert.rejects(() => runForcedGateway(configuration, "inspect x; id", new Date(), { testMode: true }), /SSH_COMMAND_REJECTED/);
  await assert.rejects(() => runForcedGateway(configuration, "$(id)", new Date(), { testMode: true }), /SSH_COMMAND_REJECTED/);
  await assert.rejects(() => runForcedGateway(configuration, "submit C0-20260814T165300Z-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa abc=", new Date(), { testMode: true }), /SSH_COMMAND_REJECTED/);
});

function localA0Spec() {
  return {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_OPEN_SPEC",
    mode: "BINARY",
    effectClass: "LOCAL_DANGEROUS",
    subjectSummary: "A0 audit candidate",
    allowedRoutes: ["ROUTE:A0"],
    suggestedRoute: "ROUTE:A0",
    priority: 0,
    pushSafe: false,
  };
}
