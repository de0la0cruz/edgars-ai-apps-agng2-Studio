import { canonicalDigest, sha256 } from "../src/canonical.mjs";
import { accountableRoot, counterpart, PROTOCOL } from "../src/contract.mjs";

const H = (character) => character.repeat(64);
const children = ["A1", "A2", "C1", "C2", "G1", "G2"];

export function binding() {
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_5_CHAIN_BINDING",
    protocol: PROTOCOL,
    status: "LIVE_CHAIN_BOUND",
    lineage: {
      sector9Protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
      sector10Protocol: "AGNG-SECTOR10-COMPUTER-USE-CUSTODY/1.0.0",
      sector11Protocol: "AGNG-SECTOR11-DUAL-HOST-MIRROR/1.0.0",
      sector11TopologySha256: H("1"),
      sector12Protocol: "REGEX-ASTsp-SSE/1.0.0",
      writeForward: true
    },
    chain: {
      chainId: "aen-public-1",
      genesisSha256: H("2"),
      aend: { absolutePath: "/opt/aen/bin/aend", sha256: H("3"), version: "v1.2.3" },
      cosmosSdkVersion: "v0.53.4",
      cometBftVersion: "v0.38.17",
      rpcEndpoints: [1, 2, 3, 4].map((number) => ({ id: `node-${number}`, url: `https://node${number}.aen.example`, validatorOperator: `operator-${number}`, failureDomain: `domain-${number}`, public: true, broadcastAllowed: true })),
      lightClient: { enabled: true, trustedHeight: 100, trustedHash: "A".repeat(64), trustPeriodSeconds: 1_209_600, primaryId: "node-1", witnessIds: ["node-2", "node-3"] }
    },
    topology: {
      miniRoots: ["MINI/A0", "MINI/C0", "MINI/G0"],
      miniLanes: ["MINI/A0", "MINI/C0", "MINI/G0", ...children.map((id) => `MINI/${id}`)],
      airLanes: ["AIR/A0", "AIR/C0", "AIR/G0", ...children.map((id) => `AIR/${id}`)],
      children
    },
    authority: {
      miniRootsOnlyApprovers: true,
      airMayAuthor: true,
      airMayApprove: false,
      airMaySign: false,
      airMayHoldAenSignerKey: false,
      airMayBroadcastApprovedTxRaw: true,
      airMayWriteMiniWorktree: false,
      airMayWriteMiniAenDatabase: false,
      relayMayMintAuthority: false,
      rootApprovalMaterializesOneShotBroadcastPermit: true
    },
    publication: {
      standingPolicyId: "aen-air-publication-ring-v1",
      standingPolicySha256: H("4"),
      allowedMsgTypeUrls: ["/aen.publication.v1.MsgPublish"],
      forbiddenMsgTypePrefixes: ["/cosmos.authz.", "/cosmos.bank.", "/cosmos.consensus.", "/cosmos.distribution.", "/cosmos.evidence.", "/cosmos.feegrant.", "/cosmos.gov.", "/cosmos.group.", "/cosmos.mint.", "/cosmos.slashing.", "/cosmos.staking.", "/cosmos.upgrade.", "/cosmwasm.wasm.v1.MsgMigrateContract", "/cosmwasm.wasm.v1.MsgUpdateAdmin", "/ibc."],
      publicDataClasses: ["CONTENT_COMMITMENT", "EXPLICITLY_PUBLIC_AEN_EVENT"],
      maximumPayloadBytes: 65_536,
      maximumGas: 500_000,
      maximumFee: { denom: "uaen", amount: "1000" },
      signerPartitions: [
        { id: "a-domain", approverRoot: "MINI/A0", signerAddress: "aen1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", keyLocation: "MINI_ONLY", allowedOrigins: ["AIR/A0", "AIR/A1", "AIR/A2"], maximumInFlight: 1 },
        { id: "c-domain", approverRoot: "MINI/C0", signerAddress: "aen1cccccccccccccccccccccccccccccccccccccc", keyLocation: "MINI_ONLY", allowedOrigins: ["AIR/C0", "AIR/C1", "AIR/C2"], maximumInFlight: 1 },
        { id: "g-domain", approverRoot: "MINI/G0", signerAddress: "aen1gggggggggggggggggggggggggggggggggggggg", keyLocation: "MINI_ONLY", allowedOrigins: ["AIR/G0", "AIR/G1", "AIR/G2"], maximumInFlight: 1 }
      ]
    },
    transaction: {
      orderMode: "ORDERED_SEQUENCE_LEASES",
      unorderedTransactionsProvedEnabled: false,
      unorderedEnablementEvidenceSha256: null,
      sequenceLeasesRequired: true,
      simulateBeforeApproval: true,
      broadcastMode: "SYNC_CHECKTX_ONLY",
      maximumInitialBroadcastAttempts: 1,
      unknownOutcomeAutoRetryAllowed: false
    },
    finality: {
      txHashAloneSufficient: false,
      checkTxAloneSufficient: false,
      blockInclusionRequired: true,
      txResultCodeZeroRequired: true,
      applicationStateReadbackRequired: true,
      lightClientVerificationRequired: true,
      nextHeaderAppHashBindingRequired: true,
      minimumWitnesses: 2,
      writeForwardClosureRequired: true
    }
  };
}

export function proposal(originEndpoint = "AIR/A1") {
  const bound = binding();
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_5_AIR_PUBLICATION_PROPOSAL",
    protocol: PROTOCOL,
    proposalId: `s125prop_${"a".repeat(32)}`,
    originEndpoint,
    counterpartEndpoint: counterpart(originEndpoint),
    approverRoot: accountableRoot(originEndpoint),
    createdAtUtc: "2030-01-01T00:00:00.000Z",
    expiresAtUtc: "2030-01-01T00:30:00.000Z",
    chainId: bound.chain.chainId,
    genesisSha256: bound.chain.genesisSha256,
    task: { workOrderId: "wo-air-publish-1", taskId: "task-air-publish-1", epoch: 7, fence: 11, custodyTokenSha256: H("5") },
    publication: {
      eventId: "aen-event-0001",
      idempotencyKey: "aen-event-0001-v1",
      msgTypeUrls: ["/aen.publication.v1.MsgPublish"],
      txBodyBytesSha256: H("6"),
      txBodyArtifactSha256: H("7"),
      payloadSha256: H("8"),
      payloadBytes: 1024,
      publicDataClass: "CONTENT_COMMITMENT"
    },
    expectedPoststate: { queryDescriptorSha256: H("9"), valueSha256: H("a") },
    authorityAssertions: { airAuthorshipEstablished: true, airApprovalGranted: false, airSignaturePresent: false, airBroadcastBeforeRootApprovalAllowed: false, canonicalMiniWriteEstablished: false }
  };
}

export function approval(inputProposal = proposal()) {
  const bound = binding();
  const rootOrigin = inputProposal.counterpartEndpoint === inputProposal.approverRoot;
  const partition = bound.publication.signerPartitions.find((item) => item.allowedOrigins.includes(inputProposal.originEndpoint));
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_5_MINI_ROOT_APPROVAL",
    protocol: PROTOCOL,
    approvalId: `s125approval_${"b".repeat(32)}`,
    proposalId: inputProposal.proposalId,
    proposalSha256: canonicalDigest(inputProposal),
    approverRoot: inputProposal.approverRoot,
    approvedAtUtc: "2030-01-01T00:01:00.000Z",
    expiresAtUtc: "2030-01-01T00:11:00.000Z",
    verification: {
      counterpartEndpoint: inputProposal.counterpartEndpoint,
      counterpartReceiptSha256: H("b"),
      independentVerifierRoot: rootOrigin ? (inputProposal.approverRoot === "MINI/A0" ? "MINI/C0" : "MINI/A0") : null,
      independentReceiptSha256: rootOrigin ? H("c") : null
    },
    aen: { workOrderId: inputProposal.task.workOrderId, taskId: inputProposal.task.taskId, epoch: inputProposal.task.epoch, fence: inputProposal.task.fence, rootApprovalReceiptSha256: H("d") },
    signer: { partitionId: partition.id, address: partition.signerAddress, accountNumber: "7", sequence: "11", sequenceLeaseId: "seqlease-a-domain-11", keyLocation: "MINI_ONLY" },
    transaction: { txBodyBytesSha256: inputProposal.publication.txBodyBytesSha256, authInfoBytesSha256: H("e"), signDocSha256: H("f"), gasLimit: 100_000, fee: { denom: "uaen", amount: "10" }, memoSha256: H("0"), timeoutHeight: "500", orderMode: "ORDERED_SEQUENCE_LEASES", unorderedTimeoutTimestampUtc: null },
    standingPolicy: { policyId: bound.publication.standingPolicyId, policySha256: bound.publication.standingPolicySha256, rootApprovalReplacesPerTransactionOwnerPromptForAllowlistedPublicationOnly: true },
    authorityAssertions: { miniRootApprovalGranted: true, airApprovalGranted: false, signaturePresent: false, broadcastGranted: false }
  };
}

export function release(inputProposal = proposal(), inputApproval = approval(inputProposal)) {
  const bound = binding();
  const bytes = Buffer.from("synthetic signed protobuf TxRaw bytes", "utf8");
  const digest = sha256(bytes);
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_5_SIGNED_TX_RELEASE",
    protocol: PROTOCOL,
    releaseId: `s125release_${"c".repeat(32)}`,
    approvalId: inputApproval.approvalId,
    approvalSha256: canonicalDigest(inputApproval),
    originEndpoint: inputProposal.counterpartEndpoint,
    destinationEndpoint: inputProposal.originEndpoint,
    createdAtUtc: "2030-01-01T00:02:00.000Z",
    expiresAtUtc: "2030-01-01T00:08:00.000Z",
    chainId: bound.chain.chainId,
    genesisSha256: bound.chain.genesisSha256,
    txRaw: { encoding: "protobuf-base64", bytesBase64: bytes.toString("base64"), sha256: digest, txHash: digest.toUpperCase(), verifiedAgainstSignDocSha256: inputApproval.transaction.signDocSha256, signaturesValid: true },
    broadcastPermit: { permitId: "s125-broadcast-permit-0001", txRawSha256: digest, allowedRpcIds: ["node-1", "node-4"], maximumInitialAttempts: 1, retryRequiresReconciliation: true },
    authorityAssertions: { miniRootApproved: true, miniSigned: true, airMayBroadcastExactBytes: true, airMayModifyTxRaw: false, airMaySign: false, airMayApprove: false }
  };
}

export function attempt(inputRelease = release()) {
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_5_AIR_BROADCAST_ATTEMPT",
    protocol: PROTOCOL,
    attemptId: `s125attempt_${"d".repeat(32)}`,
    releaseId: inputRelease.releaseId,
    releaseSha256: canonicalDigest(inputRelease),
    originEndpoint: inputRelease.destinationEndpoint,
    rpcId: "node-1",
    attemptOrdinal: 1,
    startedAtUtc: "2030-01-01T00:03:00.000Z",
    completedAtUtc: "2030-01-01T00:03:01.000Z",
    state: "CHECKTX_ACCEPTED",
    txHash: inputRelease.txRaw.txHash,
    checkTx: { code: 0, codespace: "none", logSha256: H("1"), responseSha256: H("2") },
    effectFacts: { broadcastAttempted: true, checkTxIsCommitment: false, transactionFinal: false }
  };
}

export function finality(inputRelease = release(), inputAttempt = attempt(inputRelease)) {
  const bound = binding();
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_5_CHAIN_FINALITY_RECEIPT",
    protocol: PROTOCOL,
    finalityId: `s125final_${"e".repeat(32)}`,
    attemptId: inputAttempt.attemptId,
    releaseSha256: canonicalDigest(inputRelease),
    txHash: inputRelease.txRaw.txHash,
    chainId: bound.chain.chainId,
    observedAtUtc: "2030-01-01T00:04:00.000Z",
    commit: { height: "501", blockHash: "B".repeat(64), txIndex: 0, code: 0, gasWanted: "100000", gasUsed: "81234", txResultSha256: H("3") },
    stateReadback: { queryDescriptorSha256: H("9"), expectedValueSha256: H("a"), observedValueSha256: H("a"), proofOpsSha256: H("4"), queryHeight: "501" },
    lightClient: { verified: true, trustedHeight: "100", trustedHash: "A".repeat(64), verifiedHeaderHeight: "502", verifiedHeaderHash: "C".repeat(64), witnessIds: ["node-2", "node-3"] },
    nextHeader: { height: "502", appHash: "D".repeat(64), verified: true },
    closure: { state: "AEN_COSMOS_EVENT_FINAL", rootEndpoint: accountableRoot(inputRelease.destinationEndpoint), writeForwardReceiptSha256: H("5") },
    authorityAssertions: { blockCommitted: true, applicationStateProved: true, airApprovalGranted: false, standingWriteAuthorityCreated: false }
  };
}
