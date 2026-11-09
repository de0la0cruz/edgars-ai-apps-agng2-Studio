#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

const command = process.argv[2];
const actionId = process.env.AGNG_ACTION_ID;
const output = process.env.AGNG_EXPECTED_OUTPUT;
const effectMode = process.env.AGNG_EFFECT_MODE;
if (!actionId || !output || effectMode !== "BUILD_TEST_ONLY") {
  process.stderr.write("mock adapter is BUILD_TEST_ONLY and requires AGNG action context\n");
  process.exit(2);
}

if (command === "execute" || command === "reconcile") {
  process.stdout.write(`${JSON.stringify({
    schemaVersion: "3.0.0",
    result: "COMMITTED",
    retryable: false,
    committedOutput: output,
    authoritativeLiveEffectCount: 0
  })}\n`);
  process.exit(0);
}
if (command !== "readBack") {
  process.stderr.write("usage: mock-adapter.mjs execute|readBack|reconcile\n");
  process.exit(2);
}

const readback = {
  schemaVersion: "3.0.0",
  authoritative: true,
  actionId,
  committedOutput: output,
  environment: "BUILD_TEST_ONLY",
  simulated: true,
  subjectSha256: hash(`mock-subject:${actionId}`),
  stateBackendRevision: `mock-revision:${actionId}`,
  readbackEventId: `mock-readback:${actionId}`
};

if (actionId === "READ_AUTHORITATIVE_INITIAL_COUNTERS") {
  Object.assign(readback, {
    liveHandshakeCount: 0,
    liveCustodyTransferCount: 0,
    formalDagTransitionCommitCount: 0,
    programEpochState: "NOT_INITIALIZED"
  });
}
if (process.env.AGNG_INTENT_PATH && fs.existsSync(process.env.AGNG_INTENT_PATH)) {
  const intent = JSON.parse(fs.readFileSync(process.env.AGNG_INTENT_PATH, "utf8"));
  if (intent.effectClass === "PEACH_TRANSPORT") {
    readback.peachAcceptance = {
      acceptanceState: "RECEIVER_PEACH_ACCEPTED",
      receiverEmitted: true,
      exactOfferBytesVerified: true,
      transportEffectCount: 0,
      semanticOutcomeEstablished: false,
      custodyTransferred: false,
      authorityGranted: false
    };
  }
  if (intent.effectClass === "PAIR_CANDIDATE_COMPOSITE") {
    Object.assign(readback, {
      pairCandidateState: "CLOSED_GREEN_NOT_LIVE",
      liveHandshakeCount: 0,
      liveCustodyTransferCount: 0,
      formalDagTransitionCommitCount: 0
    });
  }
}
if (["COMMIT_ATOMIC_THREE_ROOT_HANDSHAKES_AND_CUSTODY", "REREAD_ATOMIC_ACTIVATION", "SEAL_CUR0_COMPLETION_RECEIPT"].includes(actionId)) {
  Object.assign(readback, {
    atomic: true,
    programEpochId: "mock-epoch-v3",
    programEpochState: "CURRENT_LIVE",
    canonicalRootPairs: ["CUR0_A0", "CUR0_C0", "CUR0_G0"],
    liveHandshakeCount: 3,
    liveCustodyTransferCount: 3,
    formalDagTransitionCommitCount: 1,
    pairCandidateCount: 3,
    fullCurrentReadinessCount: 3,
    degradedReadinessCount: 0,
    unknownOrQuarantinedRequiredStateCount: 0,
    rootHandshakeSubjects: {
      CUR0_A0: hash("mock-handshake:CUR0_A0"),
      CUR0_C0: hash("mock-handshake:CUR0_C0"),
      CUR0_G0: hash("mock-handshake:CUR0_G0")
    },
    rootCustodyAllocationSubjects: {
      CUR0_A0: hash("mock-custody:CUR0_A0"),
      CUR0_C0: hash("mock-custody:CUR0_C0"),
      CUR0_G0: hash("mock-custody:CUR0_G0")
    },
    finalAtomicTransactionId: "mock-atomic-transaction",
    childCreatedRootHandshakeCount: 0,
    childCreatedCustodyAllocationCount: 0,
    rawSecretCount: 0
  });
}
process.stdout.write(`${JSON.stringify(readback)}\n`);
