#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { argument, assertSha, canonicalBytes, fail, readStrictJson, sha256File, sha256Value } from "./lib.mjs";

const pairSpecs = [
  { pair: "CUR0_A0", counterparty: "A0", verifier: "C0" },
  { pair: "CUR0_C0", counterparty: "C0", verifier: "A0" },
  { pair: "CUR0_G0", counterparty: "G0", verifier: "A0" }
];

function exactObjectEqual(left, right) {
  return canonicalBytes(left).equals(canonicalBytes(right));
}

function file(run, relative) {
  const absolute = path.join(run, relative);
  if (!fs.statSync(absolute, { throwIfNoEntry: false })?.isFile()) fail(`missing required run file: ${relative}`);
  return absolute;
}

function validateReadback(readback, endpoint, spec, label) {
  if (readback.schemaVersion !== "2.0.0" || readback.documentClass !== "ROOT_PAIR_ENDPOINT_READBACK"
      || readback.endpointRoot !== endpoint || readback.endpointRole !== "PARTY_ENDPOINT"
      || readback.authenticatedEndpoint !== true || readback.readbackEffectCount !== 0 || readback.rawSecretCount !== 0) {
    fail(`${label}: invalid endpoint wrapper`);
  }
  assertSha(readback.pairStateSha256, `${label}.pairStateSha256`);
  if (sha256Value(readback.pairState) !== readback.pairStateSha256) fail(`${label}: pairState digest mismatch`);
  const state = readback.pairState;
  if (state.canonicalRootPair !== spec.pair || !exactObjectEqual(state.parties, ["CUR0", spec.counterparty])
      || state.programEpochState !== "CURRENT_LIVE" || state.handshakeState !== "CURRENT_LIVE" || state.custodyState !== "CURRENT_LIVE"
      || state.localHandshakeSubjectCount !== 1 || state.localCustodySubjectCount !== 1
      || state.liveHandshakeCount !== 3 || state.liveCustodyTransferCount !== 3 || state.formalDagTransitionCommitCount !== 1
      || state.currentAtReadback !== true || state.unknownOrQuarantined !== false || state.rawSecretCount !== 0) {
    fail(`${label}: pair state is not exact current 1/1 local and 3/3/1 global`);
  }
  for (const field of ["fenceTokenSha256", "previousEventSha256", "handshakeSubjectSha256", "custodyAllocationSubjectSha256", "terminalOrGateLeafSha256", "materializationIntentSha256", "materializationResultSha256"]) {
    assertSha(state[field], `${label}.pairState.${field}`);
  }
}

try {
  const runArg = argument("--run");
  if (!runArg) fail("usage: node bin/validate-completion-bundle.mjs --run /absolute/run-dir");
  const run = path.resolve(runArg);
  const completionPath = file(run, "THREE_PAIR_DUAL_ENDPOINT_COMPLETION.v4.json");
  const completion = readStrictJson(completionPath);
  if (completion.schemaVersion !== "4.0.0" || completion.documentClass !== "CUR0_THREE_PAIR_DUAL_ENDPOINT_COMPLETION"
      || completion.status !== "CUR0_THREE_ROOT_DUAL_ENDPOINT_HANDSHAKES_AND_CUSTODY_GREEN"
      || completion.accountableRoot !== "CUR0" || completion.programEpochState !== "CURRENT_LIVE"
      || completion.liveHandshakeCount !== 3 || completion.liveCustodyTransferCount !== 3 || completion.formalDagTransitionCommitCount !== 1
      || completion.counterpartyPartyMaterializationCommittedCount !== 3 || completion.endpointReadbackCount !== 6
      || completion.endpointPairStateEqualityCount !== 3 || completion.canonicalVerifierVerifiedCurrentMatchCount !== 3
      || completion.unreconciledAuthoritativeLeafCount !== 0 || completion.unknownOrQuarantinedRequiredStateCount !== 0
      || completion.phantomVerifierAttestationReferenceCount !== 0 || completion.peachSemanticEffectCount !== 0
      || completion.childCreatedRootHandshakeCount !== 0 || completion.childCreatedCustodyAllocationCount !== 0
      || completion.modulationRootCounterDelta !== 0 || completion.rawSecretCount !== 0) {
    fail("completion header/predicate mismatch");
  }
  if (!Array.isArray(completion.pairRows) || completion.pairRows.length !== 3) fail("completion must contain three pair rows");

  for (const [index, spec] of pairSpecs.entries()) {
    const row = completion.pairRows[index];
    if (row.canonicalRootPair !== spec.pair || row.counterpartyRoot !== spec.counterparty || row.canonicalVerifierRoot !== spec.verifier
        || row.endpointEquality !== true || row.currentAtCompletion !== true || row.verdict !== "VERIFIED_CURRENT_MATCH"
        || !Number.isInteger(row.verifierRequestCount) || row.verifierRequestCount < 1 || row.verifierRequestCount > 2) {
      fail(`${spec.pair}: completion row mismatch`);
    }
    const cur0Path = file(run, `evidence/readbacks/${spec.pair}.CUR0.json`);
    const counterpartyPath = file(run, `evidence/readbacks/${spec.pair}.${spec.counterparty}.json`);
    const intentPath = file(run, `evidence/materialization/${spec.pair}.intent.json`);
    const resultPath = file(run, `evidence/materialization/${spec.pair}.result.json`);
    const requestPath = file(run, `evidence/requests/${spec.pair}.json`);
    const attestationPath = file(run, `evidence/attestations/${spec.pair}.json`);
    const cur0 = readStrictJson(cur0Path);
    const counterparty = readStrictJson(counterpartyPath);
    validateReadback(cur0, "CUR0", spec, `${spec.pair}.CUR0`);
    validateReadback(counterparty, spec.counterparty, spec, `${spec.pair}.${spec.counterparty}`);
    if (!exactObjectEqual(cur0.pairState, counterparty.pairState) || cur0.pairStateSha256 !== counterparty.pairStateSha256) {
      fail(`${spec.pair}: endpoint pair states are not byte-equal`);
    }
    const intent = readStrictJson(intentPath);
    if (intent.documentClass !== "PARTY_HANDSHAKE_CUSTODY_MATERIALIZATION_INTENT"
        || intent.canonicalRootPair !== spec.pair || intent.targetPartyRoot !== spec.counterparty
        || intent.targetRootRole !== "PARTY_ENDPOINT" || intent.externalExecutorRoleCanSatisfyThisIntent !== false
        || intent.canonicalVerifierRoot !== spec.verifier || intent.partyCasMustCommitHandshakeAndCustodyAtomically !== true
        || intent.globalCounterDelta?.liveHandshakeCount !== 0 || intent.globalCounterDelta?.liveCustodyTransferCount !== 0
        || intent.globalCounterDelta?.formalDagTransitionCommitCount !== 0 || intent.planHeadTransfer !== false) {
      fail(`${spec.pair}: materialization intent authority/role/counter law mismatch`);
    }
    const result = readStrictJson(resultPath);
    if (result.documentClass !== "PARTY_HANDSHAKE_CUSTODY_MATERIALIZATION_RESULT" || result.result !== "COMMITTED"
        || result.partyRoot !== spec.counterparty || result.partyRole !== "PARTY_ENDPOINT" || result.atomic !== true
        || result.localHandshakeSubjectCount !== 1 || result.localCustodySubjectCount !== 1) {
      fail(`${spec.pair}: materialization result is not committed party 1/1`);
    }
    if (result.intentFileSha256 !== sha256File(intentPath)
        || intent.handshakeSubjectSha256 !== cur0.pairState.handshakeSubjectSha256
        || intent.custodyAllocationSubjectSha256 !== cur0.pairState.custodyAllocationSubjectSha256
        || result.handshakeSubjectSha256 !== intent.handshakeSubjectSha256
        || result.custodyAllocationSubjectSha256 !== intent.custodyAllocationSubjectSha256) {
      fail(`${spec.pair}: intent/result/readback subject lineage mismatch`);
    }
    const request = readStrictJson(requestPath);
    if (request.documentClass !== "OPEN_VERDICT_CANONICAL_VERIFIER_REQUEST" || request.canonicalVerifierRoot !== spec.verifier
        || Object.hasOwn(request, "requiredVerdict")) fail(`${spec.pair}: verifier request is not open-verdict`);
    const exactDomain = ["VERIFIED_CURRENT_MATCH", "CANNOT_ATTEST_VERIFIED_CURRENT_MATCH", "FAILED_DIVERGENT_ENDPOINT_STATE", "FAILED_HANDSHAKE_WITHOUT_CUSTODY", "FAILED_COUNTER_EPOCH_OR_FENCE_MISMATCH", "QUARANTINED_UNKNOWN"];
    if (!exactObjectEqual(request.requestedVerdictDomain, exactDomain)
        || request.cur0EndpointReadbackFileSha256 !== sha256File(cur0Path)
        || request.counterpartyEndpointReadbackFileSha256 !== sha256File(counterpartyPath)
        || request.cur0PairStateSha256 !== cur0.pairStateSha256
        || request.counterpartyPairStateSha256 !== counterparty.pairStateSha256
        || request.programEpochId !== cur0.pairState.programEpochId
        || request.generation !== cur0.pairState.epochGeneration
        || request.fenceTokenSha256 !== cur0.pairState.fenceTokenSha256
        || request.verifierMustAcquireBothReadbacksIndependently !== true) {
      fail(`${spec.pair}: verifier request source/domain mismatch`);
    }
    const attestation = readStrictJson(attestationPath);
    if (attestation.documentClass !== "CANONICAL_PAIR_VERIFIER_ATTESTATION" || attestation.canonicalRootPair !== spec.pair
        || attestation.verifierRoot !== spec.verifier || attestation.verifierIsNonparty !== true
        || attestation.verdict !== "VERIFIED_CURRENT_MATCH" || attestation.endpointEquality !== true
        || attestation.currentAtAuditTime !== true || attestation.sameSchema !== true || attestation.certificationEffectCount !== 0) {
      fail(`${spec.pair}: canonical verifier attestation mismatch`);
    }
    if (!Array.isArray(attestation.failureReasons) || attestation.failureReasons.length !== 0) fail(`${spec.pair}: green attestation carries failure reasons`);
    const expectedFiles = {
      cur0EndpointReadbackFileSha256: sha256File(cur0Path),
      counterpartyEndpointReadbackFileSha256: sha256File(counterpartyPath),
      materializationIntentFileSha256: sha256File(intentPath),
      materializationResultFileSha256: sha256File(resultPath),
      canonicalVerifierAttestationFileSha256: sha256File(attestationPath)
    };
    for (const [field, digest] of Object.entries(expectedFiles)) if (row[field] !== digest) fail(`${spec.pair}: ${field} mismatch`);
    if (row.pairStateSha256 !== cur0.pairStateSha256 || row.handshakeSubjectSha256 !== cur0.pairState.handshakeSubjectSha256
        || row.custodyAllocationSubjectSha256 !== cur0.pairState.custodyAllocationSubjectSha256) fail(`${spec.pair}: completion subject/state mismatch`);
    if (cur0.pairState.programEpochId !== completion.programEpochId || cur0.pairState.epochGeneration !== completion.generation
        || cur0.pairState.fenceTokenSha256 !== completion.fenceTokenSha256
        || cur0.pairState.finalAtomicTransactionId !== completion.finalAtomicTransactionId) {
      fail(`${spec.pair}: pair state does not share completion epoch/fence/transaction`);
    }
    if (cur0.pairState.materializationIntentSha256 !== sha256File(intentPath)
        || cur0.pairState.materializationResultSha256 !== sha256File(resultPath)) fail(`${spec.pair}: readback materialization lineage mismatch`);
    if (attestation.cur0EndpointReadbackFileSha256 !== sha256File(cur0Path)
        || attestation.counterpartyEndpointReadbackFileSha256 !== sha256File(counterpartyPath)
        || attestation.cur0PairStateSha256 !== cur0.pairStateSha256
        || attestation.counterpartyPairStateSha256 !== counterparty.pairStateSha256
        || attestation.requestFileSha256 !== sha256File(requestPath)) fail(`${spec.pair}: attestation source digest mismatch`);
  }

  const reconciliationPath = file(run, "CONTROL_PLANE_RECONCILIATION_RESULT.v4.json");
  const reconciliation = readStrictJson(reconciliationPath);
  if (reconciliation.result !== "COMMITTED" || reconciliation.currentAuthoritativeLeafSha256 !== completion.authoritativeProgramLeafSha256
      || reconciliation.programEpochId !== completion.programEpochId || reconciliation.generation !== completion.generation
      || reconciliation.fenceTokenSha256 !== completion.fenceTokenSha256 || reconciliation.finalAtomicTransactionId !== completion.finalAtomicTransactionId
      || reconciliation.liveHandshakeCount !== 3 || reconciliation.liveCustodyTransferCount !== 3 || reconciliation.formalDagTransitionCommitCount !== 1
      || reconciliation.mixedOldAndNewPairSubjectCount !== 0 || reconciliation.unknownRequiredStateCount !== 0) {
    fail("control-plane reconciliation does not bind completion");
  }
  const evidenceManifestPath = file(run, "EVIDENCE_MANIFEST.v4.json");
  const tipPath = file(run, "AUDIT_LATEST.v4.json");
  if (completion.evidenceManifestSha256 !== sha256File(evidenceManifestPath) || completion.latestTipSha256 !== sha256File(tipPath)) {
    fail("completion evidence manifest/tip digest mismatch");
  }
  process.stdout.write(`${JSON.stringify({
    schemaVersion: "4.0.0",
    documentClass: "CUR0_V4_COMPLETION_BUNDLE_VALIDATION_RECEIPT",
    status: "COMPLETION_BUNDLE_PASS",
    completionFileSha256: sha256File(completionPath),
    canonicalRootPairs: pairSpecs.map((item) => item.pair),
    endpointReadbackCount: 6,
    materializationCommittedCount: 3,
    verifiedCurrentMatchCount: 3,
    liveHandshakeCount: 3,
    liveCustodyTransferCount: 3,
    formalDagTransitionCommitCount: 1,
    rawSecretCount: 0
  }, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`COMPLETION_BUNDLE_FAIL: ${error.message}\n`);
  process.exitCode = error.exitCode || 1;
}
