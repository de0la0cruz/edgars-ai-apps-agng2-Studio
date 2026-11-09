import { canonicalDigest, decodeCanonicalBase64, sha256 } from "./canonical.mjs";
import { assertExactKeys, assertFalse, assertIsoUtc, assertSafeText, assertSha256, assertTrue, assertUniqueStrings } from "./security.mjs";

export const PROTOCOL = "AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.0.0";
export const MINI_ROOTS = Object.freeze(["MINI/A0", "MINI/C0", "MINI/G0"]);
export const ENDPOINT_RE = /^(MINI|AIR)\/([ACG])([0-9]+)$/;
export const TYPE_URL_RE = /^\/[A-Za-z][A-Za-z0-9_.]*\.Msg[A-Za-z0-9_]+$/;
export const ID_RE = /^s125(?:prop|approval|release|attempt|final|quarantine)_[0-9a-f]{32}$/;

const ROOT_BY_DOMAIN = Object.freeze({ A: "MINI/A0", C: "MINI/C0", G: "MINI/G0" });
const DEFAULT_FORBIDDEN_PREFIXES = Object.freeze([
  "/cosmos.authz.",
  "/cosmos.bank.",
  "/cosmos.consensus.",
  "/cosmos.distribution.",
  "/cosmos.evidence.",
  "/cosmos.feegrant.",
  "/cosmos.gov.",
  "/cosmos.group.",
  "/cosmos.mint.",
  "/cosmos.slashing.",
  "/cosmos.staking.",
  "/cosmos.upgrade.",
  "/cosmwasm.wasm.v1.MsgMigrateContract",
  "/cosmwasm.wasm.v1.MsgUpdateAdmin",
  "/ibc."
]);

export function parseEndpoint(value) {
  const match = ENDPOINT_RE.exec(value ?? "");
  if (!match) throw new Error("ENDPOINT_ID_INVALID");
  return { host: match[1], domain: match[2], index: Number(match[3]), logicalId: `${match[2]}${match[3]}` };
}

export function counterpart(endpoint) {
  const parsed = parseEndpoint(endpoint);
  return `${parsed.host === "MINI" ? "AIR" : "MINI"}/${parsed.logicalId}`;
}

export function accountableRoot(endpoint) {
  return ROOT_BY_DOMAIN[parseEndpoint(endpoint).domain];
}

export function publicationRoute(originEndpoint) {
  const parsed = parseEndpoint(originEndpoint);
  if (parsed.host !== "AIR") throw new Error("PUBLICATION_ORIGIN_MUST_BE_AIR");
  return {
    originEndpoint,
    counterpartEndpoint: counterpart(originEndpoint),
    approverRoot: ROOT_BY_DOMAIN[parsed.domain]
  };
}

function assertUrl(value, label) {
  assertSafeText(value, label, 512);
  let url;
  try { url = new URL(value); } catch { throw new Error(`${label} invalid.`); }
  const loopback = ["127.0.0.1", "localhost", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) throw new Error(`${label} must use HTTPS or loopback HTTP.`);
  if (url.username || url.password || url.search || url.hash) throw new Error(`${label} must not contain credentials, query, or fragment.`);
}

function containsPlaceholder(value) {
  if (typeof value === "string") return /(?:REPLACE|DISCOVER|UNKNOWN|PLACEHOLDER)/i.test(value);
  if (Array.isArray(value)) return value.some(containsPlaceholder);
  if (value && typeof value === "object") return Object.values(value).some(containsPlaceholder);
  return false;
}

export function validateChainBinding(binding, { allowDraft = false } = {}) {
  assertExactKeys(binding, ["schemaVersion", "documentClass", "protocol", "status", "lineage", "chain", "topology", "authority", "publication", "transaction", "finality"], [], "chain binding");
  if (binding.schemaVersion !== "1.0" || binding.documentClass !== "SECTOR12_5_CHAIN_BINDING" || binding.protocol !== PROTOCOL) throw new Error("CHAIN_BINDING_IDENTITY_INVALID");
  if (!new Set(["BINDING_DRAFT_NOT_ACTIVE", "LIVE_CHAIN_BOUND", "SUSPENDED"]).has(binding.status)) throw new Error("CHAIN_BINDING_STATUS_INVALID");
  if (binding.status === "BINDING_DRAFT_NOT_ACTIVE" && !allowDraft) throw new Error("CHAIN_BINDING_DRAFT_NOT_ACTIVE");

  assertExactKeys(binding.lineage, ["sector9Protocol", "sector10Protocol", "sector11Protocol", "sector11TopologySha256", "sector12Protocol", "writeForward"], [], "lineage");
  if (binding.lineage.sector9Protocol !== "AGNG-SECTOR9-PEER-FABRIC/1.0.0" || binding.lineage.sector10Protocol !== "AGNG-SECTOR10-COMPUTER-USE-CUSTODY/1.0.0" || binding.lineage.sector11Protocol !== "AGNG-SECTOR11-DUAL-HOST-MIRROR/1.0.0" || binding.lineage.sector12Protocol !== "REGEX-ASTsp-SSE/1.0.0") throw new Error("LINEAGE_PROTOCOL_INVALID");
  assertSha256(binding.lineage.sector11TopologySha256, "sector11TopologySha256");
  assertTrue(binding.lineage.writeForward, "WRITE_FORWARD");

  assertExactKeys(binding.chain, ["chainId", "genesisSha256", "aend", "cosmosSdkVersion", "cometBftVersion", "rpcEndpoints", "lightClient"], [], "chain");
  assertSafeText(binding.chain.chainId, "chainId", 128);
  assertSha256(binding.chain.genesisSha256, "genesisSha256");
  assertExactKeys(binding.chain.aend, ["absolutePath", "sha256", "version"], [], "aend binding");
  if (typeof binding.chain.aend.absolutePath !== "string" || !binding.chain.aend.absolutePath.startsWith("/") || binding.chain.aend.absolutePath.includes("/../") || /[\r\n]/.test(binding.chain.aend.absolutePath)) throw new Error("AEND_PATH_INVALID");
  assertSha256(binding.chain.aend.sha256, "aendSha256");
  assertSafeText(binding.chain.aend.version, "aendVersion", 256);
  assertSafeText(binding.chain.cosmosSdkVersion, "cosmosSdkVersion", 64);
  assertSafeText(binding.chain.cometBftVersion, "cometBftVersion", 64);
  if (!Array.isArray(binding.chain.rpcEndpoints) || binding.chain.rpcEndpoints.length !== 4) throw new Error("EXACTLY_FOUR_RPC_ENDPOINTS_REQUIRED");
  const rpcIds = new Set();
  const rpcUrls = new Set();
  for (const rpc of binding.chain.rpcEndpoints) {
    assertExactKeys(rpc, ["id", "url", "validatorOperator", "failureDomain", "public", "broadcastAllowed"], [], "RPC endpoint");
    assertSafeText(rpc.id, "rpc.id", 64);
    assertUrl(rpc.url, "rpc.url");
    assertSafeText(rpc.validatorOperator, "rpc.validatorOperator", 128);
    assertSafeText(rpc.failureDomain, "rpc.failureDomain", 128);
    assertTrue(rpc.public, "rpc.public");
    assertTrue(rpc.broadcastAllowed, "rpc.broadcastAllowed");
    if (rpcIds.has(rpc.id) || rpcUrls.has(rpc.url)) throw new Error("RPC_ENDPOINT_DUPLICATE");
    rpcIds.add(rpc.id);
    rpcUrls.add(rpc.url);
  }
  assertExactKeys(binding.chain.lightClient, ["enabled", "trustedHeight", "trustedHash", "trustPeriodSeconds", "primaryId", "witnessIds"], [], "light client");
  assertTrue(binding.chain.lightClient.enabled, "lightClient.enabled");
  if (!Number.isSafeInteger(binding.chain.lightClient.trustedHeight) || binding.chain.lightClient.trustedHeight < 1) throw new Error("LIGHT_CLIENT_TRUSTED_HEIGHT_INVALID");
  if (!/^[0-9A-F]{64}$/.test(binding.chain.lightClient.trustedHash)) throw new Error("LIGHT_CLIENT_TRUSTED_HASH_INVALID");
  if (!Number.isSafeInteger(binding.chain.lightClient.trustPeriodSeconds) || binding.chain.lightClient.trustPeriodSeconds < 60) throw new Error("LIGHT_CLIENT_TRUST_PERIOD_INVALID");
  if (!rpcIds.has(binding.chain.lightClient.primaryId)) throw new Error("LIGHT_CLIENT_PRIMARY_INVALID");
  assertUniqueStrings(binding.chain.lightClient.witnessIds, "lightClient.witnessIds", 2);
  if (binding.chain.lightClient.witnessIds.some((id) => !rpcIds.has(id) || id === binding.chain.lightClient.primaryId)) throw new Error("LIGHT_CLIENT_WITNESS_INVALID");

  assertExactKeys(binding.topology, ["miniRoots", "miniLanes", "airLanes", "children"], [], "topology");
  if (JSON.stringify(binding.topology.miniRoots) !== JSON.stringify(MINI_ROOTS)) throw new Error("MINI_ROOT_SET_INVALID");
  assertUniqueStrings(binding.topology.airLanes, "airLanes", 9);
  assertUniqueStrings(binding.topology.miniLanes, "miniLanes", 9);
  assertUniqueStrings(binding.topology.children, "children", 6);
  if (binding.topology.airLanes.length !== 9 || binding.topology.miniLanes.length !== 9 || binding.topology.children.length !== 6) throw new Error("NINE_LANES_AND_SIX_CHILDREN_REQUIRED");
  const expectedAir = [...MINI_ROOTS.map((root) => counterpart(root)), ...binding.topology.children.map((id) => `AIR/${id}`)].sort();
  const expectedMini = [...MINI_ROOTS, ...binding.topology.children.map((id) => `MINI/${id}`)].sort();
  if (JSON.stringify([...binding.topology.airLanes].sort()) !== JSON.stringify(expectedAir) || JSON.stringify([...binding.topology.miniLanes].sort()) !== JSON.stringify(expectedMini)) throw new Error("TOPOLOGY_COUNTERPART_SET_INVALID");
  for (const child of binding.topology.children) {
    const parsed = parseEndpoint(`MINI/${child}`);
    if (parsed.index === 0) throw new Error("CHILD_ID_CANNOT_BE_ROOT");
  }

  assertExactKeys(binding.authority, ["miniRootsOnlyApprovers", "airMayAuthor", "airMayApprove", "airMaySign", "airMayHoldAenSignerKey", "airMayBroadcastApprovedTxRaw", "airMayWriteMiniWorktree", "airMayWriteMiniAenDatabase", "relayMayMintAuthority", "rootApprovalMaterializesOneShotBroadcastPermit"], [], "authority");
  assertTrue(binding.authority.miniRootsOnlyApprovers, "miniRootsOnlyApprovers");
  assertTrue(binding.authority.airMayAuthor, "airMayAuthor");
  assertFalse(binding.authority.airMayApprove, "airMayApprove");
  assertFalse(binding.authority.airMaySign, "airMaySign");
  assertFalse(binding.authority.airMayHoldAenSignerKey, "airMayHoldAenSignerKey");
  assertTrue(binding.authority.airMayBroadcastApprovedTxRaw, "airMayBroadcastApprovedTxRaw");
  assertFalse(binding.authority.airMayWriteMiniWorktree, "airMayWriteMiniWorktree");
  assertFalse(binding.authority.airMayWriteMiniAenDatabase, "airMayWriteMiniAenDatabase");
  assertFalse(binding.authority.relayMayMintAuthority, "relayMayMintAuthority");
  assertTrue(binding.authority.rootApprovalMaterializesOneShotBroadcastPermit, "rootApprovalMaterializesOneShotBroadcastPermit");

  assertExactKeys(binding.publication, ["standingPolicyId", "standingPolicySha256", "allowedMsgTypeUrls", "forbiddenMsgTypePrefixes", "publicDataClasses", "maximumPayloadBytes", "maximumGas", "maximumFee", "signerPartitions"], [], "publication policy");
  assertSafeText(binding.publication.standingPolicyId, "standingPolicyId", 128);
  assertSha256(binding.publication.standingPolicySha256, "standingPolicySha256");
  assertUniqueStrings(binding.publication.allowedMsgTypeUrls, "allowedMsgTypeUrls");
  assertUniqueStrings(binding.publication.forbiddenMsgTypePrefixes, "forbiddenMsgTypePrefixes", DEFAULT_FORBIDDEN_PREFIXES.length);
  for (const prefix of DEFAULT_FORBIDDEN_PREFIXES) if (!binding.publication.forbiddenMsgTypePrefixes.includes(prefix)) throw new Error(`FORBIDDEN_MESSAGE_PREFIX_MISSING:${prefix}`);
  for (const typeUrl of binding.publication.allowedMsgTypeUrls) {
    if (!TYPE_URL_RE.test(typeUrl)) throw new Error(`ALLOWED_TYPE_URL_INVALID:${typeUrl}`);
    if (binding.publication.forbiddenMsgTypePrefixes.some((prefix) => typeUrl.startsWith(prefix))) throw new Error(`ALLOWED_TYPE_URL_FORBIDDEN:${typeUrl}`);
  }
  const requiredClasses = ["CONTENT_COMMITMENT", "EXPLICITLY_PUBLIC_AEN_EVENT"];
  if (JSON.stringify(binding.publication.publicDataClasses) !== JSON.stringify(requiredClasses)) throw new Error("PUBLIC_DATA_CLASSES_INVALID");
  if (!Number.isSafeInteger(binding.publication.maximumPayloadBytes) || binding.publication.maximumPayloadBytes < 1 || binding.publication.maximumPayloadBytes > 1_048_576) throw new Error("MAXIMUM_PAYLOAD_BYTES_INVALID");
  if (!Number.isSafeInteger(binding.publication.maximumGas) || binding.publication.maximumGas < 1) throw new Error("MAXIMUM_GAS_INVALID");
  assertExactKeys(binding.publication.maximumFee, ["denom", "amount"], [], "maximum fee");
  assertSafeText(binding.publication.maximumFee.denom, "fee denom", 128);
  if (!/^[0-9]+$/.test(binding.publication.maximumFee.amount)) throw new Error("MAXIMUM_FEE_AMOUNT_INVALID");
  if (!Array.isArray(binding.publication.signerPartitions) || binding.publication.signerPartitions.length < 1 || binding.publication.signerPartitions.length > 9) throw new Error("SIGNER_PARTITIONS_INVALID");
  const assigned = new Set();
  const partitionIds = new Set();
  for (const partition of binding.publication.signerPartitions) {
    assertExactKeys(partition, ["id", "approverRoot", "signerAddress", "keyLocation", "allowedOrigins", "maximumInFlight"], [], "signer partition");
    assertSafeText(partition.id, "partition.id", 64);
    if (partitionIds.has(partition.id)) throw new Error("SIGNER_PARTITION_DUPLICATE");
    partitionIds.add(partition.id);
    if (!MINI_ROOTS.includes(partition.approverRoot)) throw new Error("SIGNER_PARTITION_ROOT_INVALID");
    if (!/^[a-z][a-z0-9]{9,127}$/.test(partition.signerAddress)) throw new Error("SIGNER_ADDRESS_INVALID");
    if (partition.keyLocation !== "MINI_ONLY") throw new Error("SIGNER_KEY_MUST_REMAIN_ON_MINI");
    assertUniqueStrings(partition.allowedOrigins, "partition.allowedOrigins");
    const ordered = binding.transaction?.orderMode === "ORDERED_SEQUENCE_LEASES";
    if (!Number.isSafeInteger(partition.maximumInFlight) || partition.maximumInFlight < 1 || partition.maximumInFlight > 9 || (ordered && partition.maximumInFlight !== 1)) throw new Error("SIGNER_PARTITION_WIP_INVALID_FOR_ORDER_MODE");
    for (const origin of partition.allowedOrigins) {
      if (!binding.topology.airLanes.includes(origin) || accountableRoot(origin) !== partition.approverRoot || assigned.has(origin)) throw new Error("SIGNER_PARTITION_ORIGIN_INVALID_OR_DUPLICATE");
      assigned.add(origin);
    }
  }
  if (assigned.size !== binding.topology.airLanes.length) throw new Error("SIGNER_PARTITIONS_MUST_COVER_EVERY_AIR_LANE");

  assertExactKeys(binding.transaction, ["orderMode", "unorderedTransactionsProvedEnabled", "unorderedEnablementEvidenceSha256", "sequenceLeasesRequired", "simulateBeforeApproval", "broadcastMode", "maximumInitialBroadcastAttempts", "unknownOutcomeAutoRetryAllowed"], [], "transaction policy");
  if (!new Set(["ORDERED_SEQUENCE_LEASES", "UNORDERED_PROVED_ENABLED"]).has(binding.transaction.orderMode)) throw new Error("TRANSACTION_ORDER_MODE_INVALID");
  if (binding.transaction.orderMode === "ORDERED_SEQUENCE_LEASES") {
    assertFalse(binding.transaction.unorderedTransactionsProvedEnabled, "unorderedTransactionsProvedEnabled");
    if (binding.transaction.unorderedEnablementEvidenceSha256 !== null) throw new Error("ORDERED_MODE_CANNOT_CARRY_UNORDERED_EVIDENCE");
  } else {
    assertTrue(binding.transaction.unorderedTransactionsProvedEnabled, "unorderedTransactionsProvedEnabled");
    assertSha256(binding.transaction.unorderedEnablementEvidenceSha256, "unorderedEnablementEvidenceSha256");
  }
  assertTrue(binding.transaction.sequenceLeasesRequired, "sequenceLeasesRequired");
  assertTrue(binding.transaction.simulateBeforeApproval, "simulateBeforeApproval");
  if (binding.transaction.broadcastMode !== "SYNC_CHECKTX_ONLY") throw new Error("BROADCAST_MODE_MUST_BE_SYNC_CHECKTX_ONLY");
  if (binding.transaction.maximumInitialBroadcastAttempts !== 1) throw new Error("ONE_INITIAL_BROADCAST_ATTEMPT_REQUIRED");
  assertFalse(binding.transaction.unknownOutcomeAutoRetryAllowed, "unknownOutcomeAutoRetryAllowed");

  assertExactKeys(binding.finality, ["txHashAloneSufficient", "checkTxAloneSufficient", "blockInclusionRequired", "txResultCodeZeroRequired", "applicationStateReadbackRequired", "lightClientVerificationRequired", "nextHeaderAppHashBindingRequired", "minimumWitnesses", "writeForwardClosureRequired"], [], "finality policy");
  assertFalse(binding.finality.txHashAloneSufficient, "txHashAloneSufficient");
  assertFalse(binding.finality.checkTxAloneSufficient, "checkTxAloneSufficient");
  assertTrue(binding.finality.blockInclusionRequired, "blockInclusionRequired");
  assertTrue(binding.finality.txResultCodeZeroRequired, "txResultCodeZeroRequired");
  assertTrue(binding.finality.applicationStateReadbackRequired, "applicationStateReadbackRequired");
  assertTrue(binding.finality.lightClientVerificationRequired, "lightClientVerificationRequired");
  assertTrue(binding.finality.nextHeaderAppHashBindingRequired, "nextHeaderAppHashBindingRequired");
  if (!Number.isSafeInteger(binding.finality.minimumWitnesses) || binding.finality.minimumWitnesses < 2 || binding.finality.minimumWitnesses > 3) throw new Error("FINALITY_MINIMUM_WITNESSES_INVALID");
  assertTrue(binding.finality.writeForwardClosureRequired, "writeForwardClosureRequired");

  if (binding.status === "LIVE_CHAIN_BOUND" && containsPlaceholder(binding)) throw new Error("LIVE_BINDING_CONTAINS_PLACEHOLDER");
  return binding;
}

export function chainBindingSha256(binding) {
  validateChainBinding(binding);
  return canonicalDigest(binding);
}

function assertTimeWindow(createdAtUtc, expiresAtUtc, maximumSeconds = 3600) {
  assertIsoUtc(createdAtUtc, "createdAtUtc");
  assertIsoUtc(expiresAtUtc, "expiresAtUtc");
  const ttl = Date.parse(expiresAtUtc) - Date.parse(createdAtUtc);
  if (ttl < 1_000 || ttl > maximumSeconds * 1000) throw new Error("RECORD_TIME_WINDOW_INVALID");
}

function assertRecordIdentity(record, documentClass, prefix) {
  if (record.schemaVersion !== "1.0" || record.documentClass !== documentClass || record.protocol !== PROTOCOL || typeof record[prefix] !== "string" || !ID_RE.test(record[prefix])) throw new Error(`${documentClass}_IDENTITY_INVALID`);
}

export function validatePublicationProposal(proposal, binding) {
  validateChainBinding(binding);
  assertExactKeys(proposal, ["schemaVersion", "documentClass", "protocol", "proposalId", "originEndpoint", "counterpartEndpoint", "approverRoot", "createdAtUtc", "expiresAtUtc", "chainId", "genesisSha256", "task", "publication", "expectedPoststate", "authorityAssertions"], [], "publication proposal");
  assertRecordIdentity(proposal, "SECTOR12_5_AIR_PUBLICATION_PROPOSAL", "proposalId");
  const route = publicationRoute(proposal.originEndpoint);
  if (!binding.topology.airLanes.includes(proposal.originEndpoint) || proposal.counterpartEndpoint !== route.counterpartEndpoint || proposal.approverRoot !== route.approverRoot) throw new Error("PROPOSAL_ROUTE_INVALID");
  if (proposal.chainId !== binding.chain.chainId || proposal.genesisSha256 !== binding.chain.genesisSha256) throw new Error("PROPOSAL_CHAIN_BINDING_MISMATCH");
  assertTimeWindow(proposal.createdAtUtc, proposal.expiresAtUtc);
  assertExactKeys(proposal.task, ["workOrderId", "taskId", "epoch", "fence", "custodyTokenSha256"], [], "proposal task");
  assertSafeText(proposal.task.workOrderId, "workOrderId", 256);
  assertSafeText(proposal.task.taskId, "taskId", 256);
  if (!Number.isSafeInteger(proposal.task.epoch) || proposal.task.epoch < 1 || !Number.isSafeInteger(proposal.task.fence) || proposal.task.fence < 1) throw new Error("PROPOSAL_EPOCH_OR_FENCE_INVALID");
  assertSha256(proposal.task.custodyTokenSha256, "custodyTokenSha256");
  assertExactKeys(proposal.publication, ["eventId", "idempotencyKey", "msgTypeUrls", "txBodyBytesSha256", "txBodyArtifactSha256", "payloadSha256", "payloadBytes", "publicDataClass"], [], "proposal publication");
  assertSafeText(proposal.publication.eventId, "eventId", 256);
  assertSafeText(proposal.publication.idempotencyKey, "idempotencyKey", 256);
  assertUniqueStrings(proposal.publication.msgTypeUrls, "msgTypeUrls");
  for (const typeUrl of proposal.publication.msgTypeUrls) {
    if (!binding.publication.allowedMsgTypeUrls.includes(typeUrl) || binding.publication.forbiddenMsgTypePrefixes.some((prefix) => typeUrl.startsWith(prefix))) throw new Error(`PROPOSAL_MESSAGE_TYPE_NOT_ALLOWED:${typeUrl}`);
  }
  assertSha256(proposal.publication.txBodyBytesSha256, "txBodyBytesSha256");
  assertSha256(proposal.publication.txBodyArtifactSha256, "txBodyArtifactSha256");
  assertSha256(proposal.publication.payloadSha256, "payloadSha256");
  if (!Number.isSafeInteger(proposal.publication.payloadBytes) || proposal.publication.payloadBytes < 0 || proposal.publication.payloadBytes > binding.publication.maximumPayloadBytes) throw new Error("PROPOSAL_PAYLOAD_SIZE_INVALID");
  if (!binding.publication.publicDataClasses.includes(proposal.publication.publicDataClass)) throw new Error("PROPOSAL_PUBLIC_DATA_CLASS_INVALID");
  assertExactKeys(proposal.expectedPoststate, ["queryDescriptorSha256", "valueSha256"], [], "expected poststate");
  assertSha256(proposal.expectedPoststate.queryDescriptorSha256, "queryDescriptorSha256");
  assertSha256(proposal.expectedPoststate.valueSha256, "expected valueSha256");
  assertExactKeys(proposal.authorityAssertions, ["airAuthorshipEstablished", "airApprovalGranted", "airSignaturePresent", "airBroadcastBeforeRootApprovalAllowed", "canonicalMiniWriteEstablished"], [], "proposal authority assertions");
  assertTrue(proposal.authorityAssertions.airAuthorshipEstablished, "airAuthorshipEstablished");
  assertFalse(proposal.authorityAssertions.airApprovalGranted, "airApprovalGranted");
  assertFalse(proposal.authorityAssertions.airSignaturePresent, "airSignaturePresent");
  assertFalse(proposal.authorityAssertions.airBroadcastBeforeRootApprovalAllowed, "airBroadcastBeforeRootApprovalAllowed");
  assertFalse(proposal.authorityAssertions.canonicalMiniWriteEstablished, "canonicalMiniWriteEstablished");
  return proposal;
}

export function validateRootApproval(approval, proposal, binding) {
  validatePublicationProposal(proposal, binding);
  assertExactKeys(approval, ["schemaVersion", "documentClass", "protocol", "approvalId", "proposalId", "proposalSha256", "approverRoot", "approvedAtUtc", "expiresAtUtc", "verification", "aen", "signer", "transaction", "standingPolicy", "authorityAssertions"], [], "root approval");
  assertRecordIdentity(approval, "SECTOR12_5_MINI_ROOT_APPROVAL", "approvalId");
  if (approval.proposalId !== proposal.proposalId || approval.proposalSha256 !== canonicalDigest(proposal) || approval.approverRoot !== proposal.approverRoot || !MINI_ROOTS.includes(approval.approverRoot)) throw new Error("APPROVAL_PROPOSAL_OR_ROOT_BINDING_INVALID");
  assertTimeWindow(approval.approvedAtUtc, approval.expiresAtUtc, 900);
  if (Date.parse(approval.approvedAtUtc) < Date.parse(proposal.createdAtUtc) || Date.parse(approval.expiresAtUtc) > Date.parse(proposal.expiresAtUtc)) throw new Error("APPROVAL_OUTSIDE_PROPOSAL_TIME_WINDOW");
  assertExactKeys(approval.verification, ["counterpartEndpoint", "counterpartReceiptSha256", "independentVerifierRoot", "independentReceiptSha256"], [], "approval verification");
  if (approval.verification.counterpartEndpoint !== proposal.counterpartEndpoint) throw new Error("APPROVAL_COUNTERPART_VERIFIER_INVALID");
  assertSha256(approval.verification.counterpartReceiptSha256, "counterpartReceiptSha256");
  if (proposal.counterpartEndpoint === approval.approverRoot) {
    if (!MINI_ROOTS.includes(approval.verification.independentVerifierRoot) || approval.verification.independentVerifierRoot === approval.approverRoot) throw new Error("ROOT_ORIGIN_REQUIRES_DISTINCT_MINI_ROOT_VERIFIER");
    assertSha256(approval.verification.independentReceiptSha256, "independentReceiptSha256");
  } else if (approval.verification.independentVerifierRoot !== null || approval.verification.independentReceiptSha256 !== null) {
    if (!MINI_ROOTS.includes(approval.verification.independentVerifierRoot) || approval.verification.independentVerifierRoot === approval.approverRoot) throw new Error("OPTIONAL_INDEPENDENT_VERIFIER_INVALID");
    assertSha256(approval.verification.independentReceiptSha256, "independentReceiptSha256");
  }
  assertExactKeys(approval.aen, ["workOrderId", "taskId", "epoch", "fence", "rootApprovalReceiptSha256"], [], "approval AEN binding");
  if (approval.aen.workOrderId !== proposal.task.workOrderId || approval.aen.taskId !== proposal.task.taskId || approval.aen.epoch !== proposal.task.epoch || approval.aen.fence !== proposal.task.fence) throw new Error("APPROVAL_AEN_TASK_BINDING_INVALID");
  assertSha256(approval.aen.rootApprovalReceiptSha256, "rootApprovalReceiptSha256");
  assertExactKeys(approval.signer, ["partitionId", "address", "accountNumber", "sequence", "sequenceLeaseId", "keyLocation"], [], "approval signer");
  const partition = binding.publication.signerPartitions.find((item) => item.id === approval.signer.partitionId);
  if (!partition || partition.approverRoot !== approval.approverRoot || partition.signerAddress !== approval.signer.address || !partition.allowedOrigins.includes(proposal.originEndpoint) || approval.signer.keyLocation !== "MINI_ONLY") throw new Error("APPROVAL_SIGNER_PARTITION_INVALID");
  if (!/^[0-9]+$/.test(approval.signer.accountNumber) || !/^[0-9]+$/.test(approval.signer.sequence)) throw new Error("APPROVAL_ACCOUNT_NUMBER_OR_SEQUENCE_INVALID");
  assertSafeText(approval.signer.sequenceLeaseId, "sequenceLeaseId", 128);
  assertExactKeys(approval.transaction, ["txBodyBytesSha256", "authInfoBytesSha256", "signDocSha256", "gasLimit", "fee", "memoSha256", "timeoutHeight", "orderMode", "unorderedTimeoutTimestampUtc"], [], "approval transaction");
  if (approval.transaction.txBodyBytesSha256 !== proposal.publication.txBodyBytesSha256) throw new Error("APPROVAL_TX_BODY_CHANGED");
  assertSha256(approval.transaction.authInfoBytesSha256, "authInfoBytesSha256");
  assertSha256(approval.transaction.signDocSha256, "signDocSha256");
  if (!Number.isSafeInteger(approval.transaction.gasLimit) || approval.transaction.gasLimit < 1 || approval.transaction.gasLimit > binding.publication.maximumGas) throw new Error("APPROVAL_GAS_LIMIT_INVALID");
  assertExactKeys(approval.transaction.fee, ["denom", "amount"], [], "approval fee");
  if (approval.transaction.fee.denom !== binding.publication.maximumFee.denom || !/^[0-9]+$/.test(approval.transaction.fee.amount) || BigInt(approval.transaction.fee.amount) > BigInt(binding.publication.maximumFee.amount)) throw new Error("APPROVAL_FEE_INVALID");
  assertSha256(approval.transaction.memoSha256, "memoSha256");
  if (!/^[0-9]+$/.test(approval.transaction.timeoutHeight)) throw new Error("APPROVAL_TIMEOUT_HEIGHT_INVALID");
  if (approval.transaction.orderMode !== binding.transaction.orderMode) throw new Error("APPROVAL_ORDER_MODE_INVALID");
  if (approval.transaction.orderMode === "ORDERED_SEQUENCE_LEASES") {
    if (approval.transaction.unorderedTimeoutTimestampUtc !== null) throw new Error("ORDERED_TRANSACTION_CANNOT_HAVE_UNORDERED_TIMEOUT");
  } else {
    if (approval.signer.sequence !== "0") throw new Error("UNORDERED_TRANSACTION_SEQUENCE_MUST_BE_ZERO");
    assertIsoUtc(approval.transaction.unorderedTimeoutTimestampUtc, "unorderedTimeoutTimestampUtc");
    if (Date.parse(approval.transaction.unorderedTimeoutTimestampUtc) <= Date.parse(approval.approvedAtUtc) || Date.parse(approval.transaction.unorderedTimeoutTimestampUtc) > Date.parse(approval.expiresAtUtc)) throw new Error("UNORDERED_TIMEOUT_OUTSIDE_APPROVAL_WINDOW");
  }
  assertExactKeys(approval.standingPolicy, ["policyId", "policySha256", "rootApprovalReplacesPerTransactionOwnerPromptForAllowlistedPublicationOnly"], [], "standing policy");
  if (approval.standingPolicy.policyId !== binding.publication.standingPolicyId || approval.standingPolicy.policySha256 !== binding.publication.standingPolicySha256) throw new Error("APPROVAL_STANDING_POLICY_MISMATCH");
  assertTrue(approval.standingPolicy.rootApprovalReplacesPerTransactionOwnerPromptForAllowlistedPublicationOnly, "standing root approval delegation");
  assertExactKeys(approval.authorityAssertions, ["miniRootApprovalGranted", "airApprovalGranted", "signaturePresent", "broadcastGranted"], [], "approval authority assertions");
  assertTrue(approval.authorityAssertions.miniRootApprovalGranted, "miniRootApprovalGranted");
  assertFalse(approval.authorityAssertions.airApprovalGranted, "airApprovalGranted");
  assertFalse(approval.authorityAssertions.signaturePresent, "signaturePresent");
  assertFalse(approval.authorityAssertions.broadcastGranted, "broadcastGranted");
  return approval;
}

export function validateSignedRelease(release, approval, proposal, binding) {
  validateRootApproval(approval, proposal, binding);
  assertExactKeys(release, ["schemaVersion", "documentClass", "protocol", "releaseId", "approvalId", "approvalSha256", "originEndpoint", "destinationEndpoint", "createdAtUtc", "expiresAtUtc", "chainId", "genesisSha256", "txRaw", "broadcastPermit", "authorityAssertions"], [], "signed transaction release");
  assertRecordIdentity(release, "SECTOR12_5_SIGNED_TX_RELEASE", "releaseId");
  if (release.approvalId !== approval.approvalId || release.approvalSha256 !== canonicalDigest(approval) || release.originEndpoint !== proposal.counterpartEndpoint || release.destinationEndpoint !== proposal.originEndpoint || counterpart(release.originEndpoint) !== release.destinationEndpoint) throw new Error("RELEASE_ROUTE_OR_APPROVAL_BINDING_INVALID");
  assertTimeWindow(release.createdAtUtc, release.expiresAtUtc, 600);
  if (Date.parse(release.createdAtUtc) < Date.parse(approval.approvedAtUtc) || Date.parse(release.expiresAtUtc) > Date.parse(approval.expiresAtUtc)) throw new Error("RELEASE_OUTSIDE_APPROVAL_TIME_WINDOW");
  if (release.chainId !== binding.chain.chainId || release.genesisSha256 !== binding.chain.genesisSha256) throw new Error("RELEASE_CHAIN_BINDING_MISMATCH");
  assertExactKeys(release.txRaw, ["encoding", "bytesBase64", "sha256", "txHash", "verifiedAgainstSignDocSha256", "signaturesValid"], [], "TxRaw release");
  if (release.txRaw.encoding !== "protobuf-base64") throw new Error("TXRAW_ENCODING_INVALID");
  const bytes = decodeCanonicalBase64(release.txRaw.bytesBase64, "TxRaw bytes");
  if (bytes.length > 1_048_576 || sha256(bytes) !== release.txRaw.sha256 || sha256(bytes).toUpperCase() !== release.txRaw.txHash) throw new Error("TXRAW_DIGEST_OR_HASH_INVALID");
  if (release.txRaw.verifiedAgainstSignDocSha256 !== approval.transaction.signDocSha256) throw new Error("TXRAW_SIGNDOC_BINDING_INVALID");
  assertTrue(release.txRaw.signaturesValid, "TxRaw signaturesValid");
  assertExactKeys(release.broadcastPermit, ["permitId", "txRawSha256", "allowedRpcIds", "maximumInitialAttempts", "retryRequiresReconciliation"], [], "broadcast permit");
  assertSafeText(release.broadcastPermit.permitId, "broadcast permit id", 128);
  if (release.broadcastPermit.txRawSha256 !== release.txRaw.sha256) throw new Error("BROADCAST_PERMIT_TXRAW_MISMATCH");
  assertUniqueStrings(release.broadcastPermit.allowedRpcIds, "allowedRpcIds");
  const knownRpcIds = new Set(binding.chain.rpcEndpoints.map((item) => item.id));
  if (release.broadcastPermit.allowedRpcIds.some((id) => !knownRpcIds.has(id))) throw new Error("BROADCAST_PERMIT_RPC_INVALID");
  if (release.broadcastPermit.maximumInitialAttempts !== 1) throw new Error("BROADCAST_PERMIT_MUST_BE_ONE_SHOT");
  assertTrue(release.broadcastPermit.retryRequiresReconciliation, "retryRequiresReconciliation");
  assertExactKeys(release.authorityAssertions, ["miniRootApproved", "miniSigned", "airMayBroadcastExactBytes", "airMayModifyTxRaw", "airMaySign", "airMayApprove"], [], "release authority assertions");
  assertTrue(release.authorityAssertions.miniRootApproved, "miniRootApproved");
  assertTrue(release.authorityAssertions.miniSigned, "miniSigned");
  assertTrue(release.authorityAssertions.airMayBroadcastExactBytes, "airMayBroadcastExactBytes");
  assertFalse(release.authorityAssertions.airMayModifyTxRaw, "airMayModifyTxRaw");
  assertFalse(release.authorityAssertions.airMaySign, "airMaySign");
  assertFalse(release.authorityAssertions.airMayApprove, "airMayApprove");
  return release;
}

export function validateBroadcastAttempt(attempt, release, binding) {
  validateChainBinding(binding);
  assertExactKeys(attempt, ["schemaVersion", "documentClass", "protocol", "attemptId", "releaseId", "releaseSha256", "originEndpoint", "rpcId", "attemptOrdinal", "startedAtUtc", "completedAtUtc", "state", "txHash", "checkTx", "effectFacts"], [], "broadcast attempt");
  assertRecordIdentity(attempt, "SECTOR12_5_AIR_BROADCAST_ATTEMPT", "attemptId");
  if (attempt.releaseId !== release.releaseId || attempt.releaseSha256 !== canonicalDigest(release) || attempt.originEndpoint !== release.destinationEndpoint || attempt.txHash !== release.txRaw.txHash || !release.broadcastPermit.allowedRpcIds.includes(attempt.rpcId) || attempt.attemptOrdinal !== 1) throw new Error("BROADCAST_ATTEMPT_RELEASE_OR_PERMIT_BINDING_INVALID");
  assertIsoUtc(attempt.startedAtUtc, "startedAtUtc");
  assertIsoUtc(attempt.completedAtUtc, "completedAtUtc");
  if (Date.parse(attempt.startedAtUtc) < Date.parse(release.createdAtUtc) || Date.parse(attempt.startedAtUtc) > Date.parse(release.expiresAtUtc) || Date.parse(attempt.completedAtUtc) < Date.parse(attempt.startedAtUtc)) throw new Error("BROADCAST_ATTEMPT_TIME_INVALID");
  if (!new Set(["CHECKTX_ACCEPTED", "CHECKTX_REJECTED", "UNKNOWN"]).has(attempt.state)) throw new Error("BROADCAST_ATTEMPT_STATE_INVALID");
  assertExactKeys(attempt.checkTx, ["code", "codespace", "logSha256", "responseSha256"], [], "CheckTx receipt");
  if (attempt.state === "UNKNOWN") {
    if (attempt.checkTx.code !== null || attempt.checkTx.codespace !== null || attempt.checkTx.logSha256 !== null || attempt.checkTx.responseSha256 !== null) throw new Error("UNKNOWN_ATTEMPT_CANNOT_CLAIM_CHECKTX");
  } else {
    if (!Number.isSafeInteger(attempt.checkTx.code) || attempt.checkTx.code < 0) throw new Error("CHECKTX_CODE_INVALID");
    if (attempt.state === "CHECKTX_ACCEPTED" && attempt.checkTx.code !== 0) throw new Error("CHECKTX_ACCEPTED_REQUIRES_CODE_ZERO");
    if (attempt.state === "CHECKTX_REJECTED" && attempt.checkTx.code === 0) throw new Error("CHECKTX_REJECTED_REQUIRES_NONZERO_CODE");
    if (typeof attempt.checkTx.codespace !== "string" || Buffer.byteLength(attempt.checkTx.codespace) > 128 || /[\r\n]/.test(attempt.checkTx.codespace)) throw new Error("CHECKTX_CODESPACE_INVALID");
    assertSha256(attempt.checkTx.logSha256, "CheckTx logSha256");
    assertSha256(attempt.checkTx.responseSha256, "CheckTx responseSha256");
  }
  assertExactKeys(attempt.effectFacts, ["broadcastAttempted", "checkTxIsCommitment", "transactionFinal"], [], "broadcast effect facts");
  assertTrue(attempt.effectFacts.broadcastAttempted, "broadcastAttempted");
  assertFalse(attempt.effectFacts.checkTxIsCommitment, "checkTxIsCommitment");
  assertFalse(attempt.effectFacts.transactionFinal, "transactionFinal");
  return attempt;
}

export function validateFinalityReceipt(finality, release, attempt, binding) {
  validateBroadcastAttempt(attempt, release, binding);
  assertExactKeys(finality, ["schemaVersion", "documentClass", "protocol", "finalityId", "attemptId", "releaseSha256", "txHash", "chainId", "observedAtUtc", "commit", "stateReadback", "lightClient", "nextHeader", "closure", "authorityAssertions"], [], "finality receipt");
  assertRecordIdentity(finality, "SECTOR12_5_CHAIN_FINALITY_RECEIPT", "finalityId");
  if (attempt.state !== "CHECKTX_ACCEPTED" || finality.attemptId !== attempt.attemptId || finality.releaseSha256 !== canonicalDigest(release) || finality.txHash !== release.txRaw.txHash || finality.chainId !== binding.chain.chainId) throw new Error("FINALITY_ATTEMPT_OR_CHAIN_BINDING_INVALID");
  assertIsoUtc(finality.observedAtUtc, "observedAtUtc");
  if (Date.parse(finality.observedAtUtc) < Date.parse(attempt.startedAtUtc)) throw new Error("FINALITY_OBSERVED_BEFORE_BROADCAST");
  assertExactKeys(finality.commit, ["height", "blockHash", "txIndex", "code", "gasWanted", "gasUsed", "txResultSha256"], [], "commit evidence");
  if (!/^[0-9]+$/.test(finality.commit.height) || BigInt(finality.commit.height) < 1n || !/^[0-9A-F]{64}$/.test(finality.commit.blockHash) || !Number.isSafeInteger(finality.commit.txIndex) || finality.commit.txIndex < 0 || finality.commit.code !== 0 || !/^[0-9]+$/.test(finality.commit.gasWanted) || !/^[0-9]+$/.test(finality.commit.gasUsed)) throw new Error("COMMIT_EVIDENCE_INVALID");
  assertSha256(finality.commit.txResultSha256, "txResultSha256");
  assertExactKeys(finality.stateReadback, ["queryDescriptorSha256", "expectedValueSha256", "observedValueSha256", "proofOpsSha256", "queryHeight"], [], "application state readback");
  for (const key of ["queryDescriptorSha256", "expectedValueSha256", "observedValueSha256", "proofOpsSha256"]) assertSha256(finality.stateReadback[key], key);
  if (finality.stateReadback.expectedValueSha256 !== finality.stateReadback.observedValueSha256 || !/^[0-9]+$/.test(finality.stateReadback.queryHeight) || BigInt(finality.stateReadback.queryHeight) < BigInt(finality.commit.height)) throw new Error("APPLICATION_STATE_READBACK_INVALID");
  assertExactKeys(finality.lightClient, ["verified", "trustedHeight", "trustedHash", "verifiedHeaderHeight", "verifiedHeaderHash", "witnessIds"], [], "light client receipt");
  assertTrue(finality.lightClient.verified, "lightClient.verified");
  if (!/^[0-9]+$/.test(finality.lightClient.trustedHeight) || !/^[0-9A-F]{64}$/.test(finality.lightClient.trustedHash) || !/^[0-9]+$/.test(finality.lightClient.verifiedHeaderHeight) || !/^[0-9A-F]{64}$/.test(finality.lightClient.verifiedHeaderHash)) throw new Error("LIGHT_CLIENT_RECEIPT_INVALID");
  assertUniqueStrings(finality.lightClient.witnessIds, "finality witnessIds", binding.finality.minimumWitnesses);
  const knownRpcIds = new Set(binding.chain.rpcEndpoints.map((item) => item.id));
  if (finality.lightClient.witnessIds.some((id) => !knownRpcIds.has(id))) throw new Error("FINALITY_WITNESS_UNKNOWN");
  assertExactKeys(finality.nextHeader, ["height", "appHash", "verified"], [], "next header");
  if (!/^[0-9]+$/.test(finality.nextHeader.height) || BigInt(finality.nextHeader.height) < BigInt(finality.commit.height) + 1n || !/^[0-9A-F]{64}$/.test(finality.nextHeader.appHash)) throw new Error("NEXT_HEADER_APPHASH_BINDING_INVALID");
  assertTrue(finality.nextHeader.verified, "nextHeader.verified");
  assertExactKeys(finality.closure, ["state", "rootEndpoint", "writeForwardReceiptSha256"], [], "finality closure");
  if (finality.closure.state !== "AEN_COSMOS_EVENT_FINAL" || finality.closure.rootEndpoint !== accountableRoot(release.destinationEndpoint)) throw new Error("FINALITY_CLOSURE_ROOT_INVALID");
  assertSha256(finality.closure.writeForwardReceiptSha256, "writeForwardReceiptSha256");
  assertExactKeys(finality.authorityAssertions, ["blockCommitted", "applicationStateProved", "airApprovalGranted", "standingWriteAuthorityCreated"], [], "finality authority assertions");
  assertTrue(finality.authorityAssertions.blockCommitted, "blockCommitted");
  assertTrue(finality.authorityAssertions.applicationStateProved, "applicationStateProved");
  assertFalse(finality.authorityAssertions.airApprovalGranted, "airApprovalGranted");
  assertFalse(finality.authorityAssertions.standingWriteAuthorityCreated, "standingWriteAuthorityCreated");
  return finality;
}

export function txRawHashFromBase64(value) {
  const bytes = decodeCanonicalBase64(value, "TxRaw bytes");
  return { sha256: sha256(bytes), txHash: sha256(bytes).toUpperCase(), bytes: bytes.length };
}
