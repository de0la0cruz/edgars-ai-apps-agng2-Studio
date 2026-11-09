#!/usr/bin/env node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { sha256File, sha256Value, writeJsonAtomic } from "./lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const validator = path.join(root, "bin", "validate-completion-bundle.mjs");
const specs = [
  { pair: "CUR0_A0", counterparty: "A0", verifier: "C0" },
  { pair: "CUR0_C0", counterparty: "C0", verifier: "A0" },
  { pair: "CUR0_G0", counterparty: "G0", verifier: "A0" }
];
const digest = (value) => sha256Value({ synthetic: value });
const timestamp = "2026-08-11T12:00:00Z";
let temporary;

try {
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), "cur0-v4-self-test-"));
  for (const directory of ["evidence/readbacks", "evidence/materialization", "evidence/requests", "evidence/attestations"]) {
    fs.mkdirSync(path.join(temporary, directory), { recursive: true });
  }
  const epoch = "synthetic-epoch-1";
  const generation = 1;
  const fence = digest("fence");
  const transaction = "synthetic-atomic-transaction-1";
  const leaf = digest("authoritative-leaf");
  const pairRows = [];

  for (const spec of specs) {
    const handshake = digest(`${spec.pair}-handshake`);
    const custody = digest(`${spec.pair}-custody`);
    const intent = {
      schemaVersion: "4.0.0", documentClass: "PARTY_HANDSHAKE_CUSTODY_MATERIALIZATION_INTENT",
      intentId: `${spec.pair}-intent`, idempotencyKeySha256: digest(`${spec.pair}-idempotency`),
      ownerAuthorizationSha256: digest("owner-authorization"), accountableRoot: "CUR0",
      canonicalRootPair: spec.pair, parties: ["CUR0", spec.counterparty], targetPartyRoot: spec.counterparty,
      targetRootRole: "PARTY_ENDPOINT", externalExecutorRoleCanSatisfyThisIntent: false,
      programEpochId: epoch, generation, fenceTokenSha256: fence, revisionHighWater: "10",
      previousEventSha256: digest("previous-event"), finalAtomicTransactionId: transaction,
      expectedPrestate: "ABSENT_NEVER_USED", proposedPairStateSha256: digest(`${spec.pair}-proposed-state`),
      handshakeSubjectSha256: handshake, custodyAllocationSubjectSha256: custody,
      partyCasMustCommitHandshakeAndCustodyAtomically: true,
      globalCounterDelta: { liveHandshakeCount: 0, liveCustodyTransferCount: 0, formalDagTransitionCommitCount: 0 },
      planHeadTransfer: false, canonicalVerifierRoot: spec.verifier, notBeforeUtc: timestamp,
      expiresAtUtc: "2026-08-12T12:00:00Z",
      unknownReservationPolicy: "RESERVE_OLD_AND_PROPOSED_PAIR_KEYS_AND_QUARANTINE", rawSecretCount: 0
    };
    const intentPath = path.join(temporary, `evidence/materialization/${spec.pair}.intent.json`);
    writeJsonAtomic(intentPath, intent);
    const result = {
      schemaVersion: "4.0.0", documentClass: "PARTY_HANDSHAKE_CUSTODY_MATERIALIZATION_RESULT",
      resultId: `${spec.pair}-result`, intentFileSha256: sha256File(intentPath), canonicalRootPair: spec.pair,
      partyRoot: spec.counterparty, partyRole: "PARTY_ENDPOINT", result: "COMMITTED", atomic: true,
      handshakeSubjectSha256: handshake, custodyAllocationSubjectSha256: custody,
      localHandshakeSubjectCount: 1, localCustodySubjectCount: 1,
      globalCounterDelta: { liveHandshakeCount: 0, liveCustodyTransferCount: 0, formalDagTransitionCommitCount: 0 },
      authoritativeReadbackSha256: digest(`${spec.pair}-materialization-readback`), preimagesPreserved: false,
      oldAndProposedKeysReserved: false, retryable: false, rawSecretCount: 0, emittedAtUtc: timestamp
    };
    const resultPath = path.join(temporary, `evidence/materialization/${spec.pair}.result.json`);
    writeJsonAtomic(resultPath, result);
    const pairState = {
      canonicalRootPair: spec.pair, parties: ["CUR0", spec.counterparty], programEpochId: epoch,
      programEpochState: "CURRENT_LIVE", epochGeneration: generation, fenceTokenSha256: fence,
      revisionHighWater: "10", previousEventSha256: digest("previous-event"), finalAtomicTransactionId: transaction,
      handshakeSubjectSha256: handshake, handshakeState: "CURRENT_LIVE",
      custodyAllocationSubjectSha256: custody, custodyState: "CURRENT_LIVE",
      terminalOrGateLeafSha256: digest("terminal-gate"), materializationIntentSha256: sha256File(intentPath),
      materializationResultSha256: sha256File(resultPath), localHandshakeSubjectCount: 1,
      localCustodySubjectCount: 1, liveHandshakeCount: 3, liveCustodyTransferCount: 3,
      formalDagTransitionCommitCount: 1, currentAtReadback: true, unknownOrQuarantined: false, rawSecretCount: 0
    };
    const pairStateSha256 = sha256Value(pairState);
    const makeReadback = (endpoint) => ({
      schemaVersion: "2.0.0", documentClass: "ROOT_PAIR_ENDPOINT_READBACK", readbackId: `${spec.pair}-${endpoint}-readback`,
      endpointRoot: endpoint, endpointRole: "PARTY_ENDPOINT", authenticatedEndpoint: true,
      sourceStoreIdentitySha256: digest(`${spec.pair}-${endpoint}-store`), pairState, pairStateSha256,
      readbackEffectCount: 0, rawSecretCount: 0, emittedAtUtc: timestamp, expiresAtUtc: "2026-08-12T12:00:00Z"
    });
    const cur0Path = path.join(temporary, `evidence/readbacks/${spec.pair}.CUR0.json`);
    const counterpartyPath = path.join(temporary, `evidence/readbacks/${spec.pair}.${spec.counterparty}.json`);
    writeJsonAtomic(cur0Path, makeReadback("CUR0"));
    writeJsonAtomic(counterpartyPath, makeReadback(spec.counterparty));
    const request = {
      schemaVersion: "4.0.0", documentClass: "OPEN_VERDICT_CANONICAL_VERIFIER_REQUEST",
      requestId: `${spec.pair}-request`, auditId: "synthetic-audit", supersedesPriorRequestId: null,
      canonicalRootPair: spec.pair, parties: ["CUR0", spec.counterparty], requesterRoot: "CUR0",
      canonicalVerifierRoot: spec.verifier, cur0EndpointReadbackFileSha256: sha256File(cur0Path),
      counterpartyEndpointReadbackFileSha256: sha256File(counterpartyPath), cur0PairStateSha256: pairStateSha256,
      counterpartyPairStateSha256: pairStateSha256, programEpochId: epoch, generation, fenceTokenSha256: fence,
      requestedVerdictDomain: ["VERIFIED_CURRENT_MATCH", "CANNOT_ATTEST_VERIFIED_CURRENT_MATCH", "FAILED_DIVERGENT_ENDPOINT_STATE", "FAILED_HANDSHAKE_WITHOUT_CUSTODY", "FAILED_COUNTER_EPOCH_OR_FENCE_MISMATCH", "QUARANTINED_UNKNOWN"],
      verifierMustAcquireBothReadbacksIndependently: true, notBeforeUtc: timestamp,
      expiresAtUtc: "2026-08-12T12:00:00Z", rawSecretCount: 0
    };
    const requestPath = path.join(temporary, `evidence/requests/${spec.pair}.json`);
    writeJsonAtomic(requestPath, request);
    const attestation = {
      schemaVersion: "4.0.0", documentClass: "CANONICAL_PAIR_VERIFIER_ATTESTATION",
      attestationId: `${spec.pair}-attestation`, auditId: "synthetic-audit", supersedesPriorAttestationId: null,
      requestFileSha256: sha256File(requestPath), canonicalRootPair: spec.pair, parties: ["CUR0", spec.counterparty],
      verifierRoot: spec.verifier, verifierIsNonparty: true, cur0EndpointReadbackFileSha256: sha256File(cur0Path),
      counterpartyEndpointReadbackFileSha256: sha256File(counterpartyPath), cur0PairStateSha256: pairStateSha256,
      counterpartyPairStateSha256: pairStateSha256, endpointEquality: true, currentAtAuditTime: true, sameSchema: true,
      verdict: "VERIFIED_CURRENT_MATCH", failureReasons: [], certificationEffectCount: 0, rawSecretCount: 0,
      attestedAtUtc: timestamp, expiresAtUtc: "2026-08-12T12:00:00Z"
    };
    const attestationPath = path.join(temporary, `evidence/attestations/${spec.pair}.json`);
    writeJsonAtomic(attestationPath, attestation);
    pairRows.push({
      canonicalRootPair: spec.pair, counterpartyRoot: spec.counterparty, canonicalVerifierRoot: spec.verifier,
      handshakeSubjectSha256: handshake, custodyAllocationSubjectSha256: custody, pairStateSha256,
      cur0EndpointReadbackFileSha256: sha256File(cur0Path), counterpartyEndpointReadbackFileSha256: sha256File(counterpartyPath),
      materializationIntentFileSha256: sha256File(intentPath), materializationResultFileSha256: sha256File(resultPath),
      canonicalVerifierAttestationFileSha256: sha256File(attestationPath), endpointEquality: true,
      currentAtCompletion: true, verdict: "VERIFIED_CURRENT_MATCH", verifierRequestCount: 1
    });
  }

  const reconciliation = {
    schemaVersion: "4.0.0", documentClass: "CUR0_CONTROL_PLANE_RECONCILIATION_RESULT", result: "COMMITTED",
    repairMode: "PRESERVE_IDENTITIES_RECONCILE_METADATA", casIntentSha256: digest("reconcile-intent"),
    priorAuthoritativeLeafSha256: digest("prior-leaf"), currentAuthoritativeLeafSha256: leaf,
    programEpochId: epoch, programEpochState: "CURRENT_LIVE", generation, fenceTokenSha256: fence,
    revisionHighWater: "10", previousEventSha256: digest("previous-event"), finalAtomicTransactionId: transaction,
    completionReceiptObjectSha256: digest("completion-object"), completionReceiptFileSha256: digest("completion-file"),
    completionDigestSemanticsExplicit: true, canonicalRootPairs: specs.map((item) => item.pair),
    liveHandshakeCount: 3, liveCustodyTransferCount: 3, formalDagTransitionCommitCount: 1,
    oldEpochDisposition: "PRESERVED_WITH_EXPLICIT_STALE_LEAF_TOMBSTONES", mixedOldAndNewPairSubjectCount: 0,
    unknownRequiredStateCount: 0, authoritativeReadbackSha256: digest("reconciliation-readback"), committedAtUtc: timestamp
  };
  writeJsonAtomic(path.join(temporary, "CONTROL_PLANE_RECONCILIATION_RESULT.v4.json"), reconciliation);
  writeJsonAtomic(path.join(temporary, "EVIDENCE_MANIFEST.v4.json"), { schemaVersion: "4.0.0", entries: [], rawSecretCount: 0 });
  writeJsonAtomic(path.join(temporary, "AUDIT_LATEST.v4.json"), { schemaVersion: "4.0.0", auditId: "synthetic-audit", current: true });
  const completion = {
    schemaVersion: "4.0.0", documentClass: "CUR0_THREE_PAIR_DUAL_ENDPOINT_COMPLETION",
    status: "CUR0_THREE_ROOT_DUAL_ENDPOINT_HANDSHAKES_AND_CUSTODY_GREEN", runId: "synthetic-run",
    auditId: "synthetic-audit", accountableRoot: "CUR0", programEpochId: epoch, programEpochState: "CURRENT_LIVE",
    generation, fenceTokenSha256: fence, revisionHighWater: "10", finalAtomicTransactionId: transaction,
    authoritativeProgramLeafSha256: leaf, canonicalRootPairs: specs.map((item) => item.pair), liveHandshakeCount: 3,
    liveCustodyTransferCount: 3, formalDagTransitionCommitCount: 1, pairRows,
    counterpartyPartyMaterializationCommittedCount: 3, endpointReadbackCount: 6,
    endpointPairStateEqualityCount: 3, canonicalVerifierVerifiedCurrentMatchCount: 3,
    unreconciledAuthoritativeLeafCount: 0, unknownOrQuarantinedRequiredStateCount: 0,
    phantomVerifierAttestationReferenceCount: 0, peachSemanticEffectCount: 0,
    childCreatedRootHandshakeCount: 0, childCreatedCustodyAllocationCount: 0, modulationRootCounterDelta: 0,
    rawSecretCount: 0, evidenceManifestSha256: sha256File(path.join(temporary, "EVIDENCE_MANIFEST.v4.json")),
    latestTipSha256: sha256File(path.join(temporary, "AUDIT_LATEST.v4.json")), completedAtUtc: timestamp
  };
  writeJsonAtomic(path.join(temporary, "THREE_PAIR_DUAL_ENDPOINT_COMPLETION.v4.json"), completion);

  const positive = spawnSync(process.execPath, [validator, "--run", temporary], { encoding: "utf8" });
  if (positive.status !== 0) throw new Error(`positive completion fixture failed: ${positive.stderr.trim()}`);

  const badPath = path.join(temporary, "evidence/readbacks/CUR0_G0.G0.json");
  const bad = JSON.parse(fs.readFileSync(badPath, "utf8"));
  bad.pairState.custodyAllocationSubjectSha256 = digest("mutated-custody");
  bad.pairStateSha256 = sha256Value(bad.pairState);
  writeJsonAtomic(badPath, bad);
  const negative = spawnSync(process.execPath, [validator, "--run", temporary], { encoding: "utf8" });
  if (negative.status === 0) throw new Error("mutated counterparty fixture was incorrectly accepted");

  process.stdout.write(`${JSON.stringify({
    schemaVersion: "4.0.0", documentClass: "CUR0_V4_VALIDATOR_SELF_TEST_RECEIPT",
    status: "SELF_TEST_PASS", syntheticLiveEffectCount: 0,
    positiveCoherentBundleAccepted: true, divergentCounterpartyBundleRejected: true
  }, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`SELF_TEST_FAIL: ${error.message}\n`);
  process.exitCode = 1;
} finally {
  if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
}
