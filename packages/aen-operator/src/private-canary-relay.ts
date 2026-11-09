/**
 * Private loopback-only canary relay + unknown-result reconciliation.
 *
 * Constraints (Owner AEND order §8.6):
 * - Loopback only (127.0.0.1 / ::1)
 * - BROADCAST_MODE_SYNC / broadcast_tx_sync only (no async)
 * - No public RPC exposure
 * - No principal transfer
 * - No blind retry: unknown outcomes enter quarantine; identical-byte
 *   retransmission only under proven-noncommitment reconciliation
 * - Never log or return signed transaction bytes to agent-visible surfaces
 */

import { createHash } from "node:crypto";
import { z } from "zod";

export const PRIVATE_CANARY_RELAY_NONCLAIM =
  "Private canary relay is loopback-only SYNC submission + reconciliation. It does not prove AEND_7 ledger finality, principal transfer, or public relay." as const;

export const CANARY_TYPE_URL = "agng.aen.d1a.v1.MsgRecordCanaryEffect" as const;
export const CANARY_MSG_SCHEMA_VERSION = "agng-aen-d1a-canary-msg-v1" as const;
export const CANARY_PAYLOAD_KIND = "NO_PRINCIPAL_CONTENT_FREE_CANARY" as const;
export const CANARY_QUERY_PATH_PREFIX = "/aen/d1a/canary/effect/" as const;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export const RelayOutcomeSchema = z.enum([
  "CHECK_REJECTED",
  "SYNC_ACCEPTED_MEMPOOL",
  "COMMITTED_SUCCESS",
  "COMMITTED_FAILURE",
  "UNKNOWN_QUARANTINED",
  "TRANSPORT_FAILED_NONCOMMITMENT",
  "ADMISSION_REFUSED",
]);
export type RelayOutcome = z.infer<typeof RelayOutcomeSchema>;

export const PrivateCanaryIntentSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-d1a-private-canary-intent-v1"),
    typeUrl: z.literal(CANARY_TYPE_URL),
    canaryMsgSchemaVersion: z.literal(CANARY_MSG_SCHEMA_VERSION),
    chainId: z.literal("agng-aen-devnet-1"),
    genesisAppStateSha256: z.string().regex(/^[0-9a-f]{64}$/),
    effectId: z
      .string()
      .min(1)
      .max(96)
      .regex(/^aen-canary-[A-Za-z0-9._:-]+$/),
    payloadKind: z.literal(CANARY_PAYLOAD_KIND),
    payloadDigestSha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** Opaque non-secret custody / packet reference — never raw signed bytes. */
    signedBytesOpaqueRef: z.string().min(1).max(256),
    /** SHA-256 of the exact signed transaction bytes held by the non-observable broker. */
    signedTxSha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** Exact signed bytes length (bytes). */
    signedTxByteLength: z.number().int().positive().max(1024),
    timeoutHeight: z.number().int().nonnegative(),
    authorityPublicKeyEd25519Hex: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type PrivateCanaryIntent = z.infer<typeof PrivateCanaryIntentSchema>;

export const PrivateRelayTargetSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-d1a-private-relay-target-v1"),
    transportClass: z.literal("COMETBFT_HTTP_JSONRPC_LOOPBACK"),
    host: z.string().min(1),
    port: z.number().int().positive(),
    /** Must be broadcast_tx_sync. */
    method: z.literal("broadcast_tx_sync"),
  })
  .strict();
export type PrivateRelayTarget = z.infer<typeof PrivateRelayTargetSchema>;

export const ReconciliationRecordSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-d1a-canary-reconciliation-v1"),
    effectId: z.string().min(1),
    signedTxSha256: z.string().regex(/^[0-9a-f]{64}$/),
    outcome: RelayOutcomeSchema,
    rpcCode: z.number().int().optional(),
    abciCode: z.number().int().optional(),
    log: z.string().max(512).optional(),
    height: z.string().optional(),
    txHash: z.string().optional(),
    quarantineReason: z.string().max(256).optional(),
    /** True only when transport failed before any commitment evidence. */
    noncommitmentProven: z.boolean(),
    observedAt: z.string().min(1),
  })
  .strict();
export type ReconciliationRecord = z.infer<typeof ReconciliationRecordSchema>;

export type PrivateCanaryRelayErrorCode =
  | "NON_LOOPBACK_TARGET"
  | "ASYNC_MODE_FORBIDDEN"
  | "INTENT_INVALID"
  | "TYPE_URL_NOT_ADMITTED"
  | "SIGNED_BYTES_IN_AGENT_CONTEXT"
  | "MISSING_BROKER_BYTES"
  | "BLIND_RETRY_FORBIDDEN"
  | "TRANSPORT_ERROR";

export class PrivateCanaryRelayError extends Error {
  readonly code: PrivateCanaryRelayErrorCode;
  constructor(code: PrivateCanaryRelayErrorCode, message: string) {
    super(message);
    this.name = "PrivateCanaryRelayError";
    this.code = code;
  }
}

export type SignedBytesBroker = {
  /**
   * Resolve opaque ref → exact signed tx bytes for private submission only.
   * Must never return bytes into agent-visible logs; callers must not stringify.
   */
  releaseSignedTxBytes(opaqueRef: string, expectedSha256: string): Promise<Uint8Array>;
};

export type LoopbackJsonRpcClient = {
  get(pathAndQuery: string): Promise<{ status: number; body: string }>;
};

export function assertLoopbackRelayTarget(target: PrivateRelayTarget): void {
  PrivateRelayTargetSchema.parse(target);
  if (target.method !== "broadcast_tx_sync") {
    throw new PrivateCanaryRelayError("ASYNC_MODE_FORBIDDEN", "only broadcast_tx_sync is admitted");
  }
  const host = target.host.replace(/^\[|\]$/g, "").toLowerCase();
  if (!LOOPBACK_HOSTS.has(host) && !LOOPBACK_HOSTS.has(target.host.toLowerCase())) {
    throw new PrivateCanaryRelayError(
      "NON_LOOPBACK_TARGET",
      `relay host ${target.host} is not loopback; public RPC is forbidden`,
    );
  }
  if (target.port < 1 || target.port > 65535) {
    throw new PrivateCanaryRelayError("NON_LOOPBACK_TARGET", "invalid relay port");
  }
}

export function admitPrivateCanaryIntent(intent: unknown): PrivateCanaryIntent {
  const parsed = PrivateCanaryIntentSchema.safeParse(intent);
  if (!parsed.success) {
    throw new PrivateCanaryRelayError("INTENT_INVALID", parsed.error.message);
  }
  if (parsed.data.typeUrl !== CANARY_TYPE_URL) {
    throw new PrivateCanaryRelayError(
      "TYPE_URL_NOT_ADMITTED",
      "only MsgRecordCanaryEffect is admitted",
    );
  }
  // Guard against accidental agent-visible signed bytes in the intent.
  for (const [key, value] of Object.entries(parsed.data)) {
    if (typeof value === "string" && looksLikeRawSignedTx(value)) {
      throw new PrivateCanaryRelayError(
        "SIGNED_BYTES_IN_AGENT_CONTEXT",
        `field ${key} appears to contain raw signed transaction material`,
      );
    }
  }
  return parsed.data;
}

function looksLikeRawSignedTx(value: string): boolean {
  // Heuristic: long hex that is not a fixed 32/64-byte digest field.
  if (/^[0-9a-f]+$/i.test(value) && value.length > 128 && value.length % 2 === 0) {
    return true;
  }
  if (value.includes(CANARY_TYPE_URL) && value.includes("signatureEd25519")) {
    return true;
  }
  return false;
}

export function sha256Hex(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export type SubmitPrivateCanaryInput = {
  intent: PrivateCanaryIntent;
  target: PrivateRelayTarget;
  broker: SignedBytesBroker;
  client: LoopbackJsonRpcClient;
  /** Prior reconciliation for this effect+digest; blocks blind retry. */
  prior?: ReconciliationRecord | null;
  nowIso?: string;
};

export type SubmitPrivateCanaryResult = {
  outcome: RelayOutcome;
  reconciliation: ReconciliationRecord;
  /** Never includes signed bytes. */
  nonclaim: typeof PRIVATE_CANARY_RELAY_NONCLAIM;
};

/**
 * Submit exactly one admitted canary via private loopback broadcast_tx_sync.
 * Does not blind-retry. Unknown results quarantine.
 */
export async function submitPrivateCanaryOnce(
  input: SubmitPrivateCanaryInput,
): Promise<SubmitPrivateCanaryResult> {
  const intent = admitPrivateCanaryIntent(input.intent);
  assertLoopbackRelayTarget(input.target);
  const nowIso = input.nowIso ?? new Date().toISOString();

  if (input.prior) {
    const prior = ReconciliationRecordSchema.parse(input.prior);
    if (prior.effectId === intent.effectId && prior.signedTxSha256 === intent.signedTxSha256) {
      if (prior.outcome === "COMMITTED_SUCCESS" || prior.outcome === "COMMITTED_FAILURE") {
        throw new PrivateCanaryRelayError(
          "BLIND_RETRY_FORBIDDEN",
          `effect ${intent.effectId} already terminal as ${prior.outcome}; no retry`,
        );
      }
      if (prior.outcome === "UNKNOWN_QUARANTINED") {
        throw new PrivateCanaryRelayError(
          "BLIND_RETRY_FORBIDDEN",
          "unknown result is quarantined; reconcile by readback before any retransmission",
        );
      }
      if (prior.outcome === "SYNC_ACCEPTED_MEMPOOL") {
        throw new PrivateCanaryRelayError(
          "BLIND_RETRY_FORBIDDEN",
          "mempool acceptance is not commitment; await readback, do not rebroadcast",
        );
      }
      // TRANSPORT_FAILED_NONCOMMITMENT with noncommitmentProven may allow exact-byte retransmit.
      if (prior.outcome === "TRANSPORT_FAILED_NONCOMMITMENT" && prior.noncommitmentProven) {
        // fall through — one exact-byte retransmit allowed
      } else if (prior.outcome === "CHECK_REJECTED" || prior.outcome === "ADMISSION_REFUSED") {
        throw new PrivateCanaryRelayError(
          "BLIND_RETRY_FORBIDDEN",
          `prior ${prior.outcome} is terminal without Owner re-freeze`,
        );
      }
    }
  }

  let signed: Uint8Array;
  try {
    signed = await input.broker.releaseSignedTxBytes(
      intent.signedBytesOpaqueRef,
      intent.signedTxSha256,
    );
  } catch (error) {
    throw new PrivateCanaryRelayError(
      "MISSING_BROKER_BYTES",
      error instanceof Error ? error.message : "broker release failed",
    );
  }
  if (signed.byteLength !== intent.signedTxByteLength) {
    throw new PrivateCanaryRelayError(
      "MISSING_BROKER_BYTES",
      "broker released unexpected signed-tx length",
    );
  }
  const actualDigest = sha256Hex(signed);
  if (actualDigest !== intent.signedTxSha256) {
    throw new PrivateCanaryRelayError(
      "MISSING_BROKER_BYTES",
      "broker released signed-tx digest mismatch",
    );
  }

  // Encode as 0x-hex for CometBFT HTTP API without retaining a string of the
  // original JSON in reconciliation records.
  const txHex = Buffer.from(signed).toString("hex");
  // Drop local reference to signed material as soon as hex is built.
  signed = new Uint8Array(0);

  const path = `/broadcast_tx_sync?tx=0x${txHex}`;
  let status: number;
  let body: string;
  try {
    const response = await input.client.get(path);
    status = response.status;
    body = response.body;
  } catch (error) {
    const reconciliation: ReconciliationRecord = {
      schemaVersion: "agng-aen-d1a-canary-reconciliation-v1",
      effectId: intent.effectId,
      signedTxSha256: intent.signedTxSha256,
      outcome: "TRANSPORT_FAILED_NONCOMMITMENT",
      log: error instanceof Error ? error.message.slice(0, 512) : "transport error",
      noncommitmentProven: true,
      observedAt: nowIso,
    };
    return {
      outcome: reconciliation.outcome,
      reconciliation,
      nonclaim: PRIVATE_CANARY_RELAY_NONCLAIM,
    };
  }

  if (status < 200 || status >= 300) {
    // HTTP failure after possible server receipt → quarantine, not proven noncommitment.
    const reconciliation: ReconciliationRecord = {
      schemaVersion: "agng-aen-d1a-canary-reconciliation-v1",
      effectId: intent.effectId,
      signedTxSha256: intent.signedTxSha256,
      outcome: "UNKNOWN_QUARANTINED",
      log: `http status ${status}`,
      quarantineReason: "HTTP_NON_2XX_AFTER_REQUEST",
      noncommitmentProven: false,
      observedAt: nowIso,
    };
    return {
      outcome: reconciliation.outcome,
      reconciliation,
      nonclaim: PRIVATE_CANARY_RELAY_NONCLAIM,
    };
  }

  let parsed: {
    result?: { code?: number; log?: string; hash?: string; codespace?: string };
    error?: { code?: number; message?: string };
  };
  try {
    parsed = JSON.parse(body) as typeof parsed;
  } catch {
    const reconciliation: ReconciliationRecord = {
      schemaVersion: "agng-aen-d1a-canary-reconciliation-v1",
      effectId: intent.effectId,
      signedTxSha256: intent.signedTxSha256,
      outcome: "UNKNOWN_QUARANTINED",
      quarantineReason: "UNPARSEABLE_RPC_BODY",
      noncommitmentProven: false,
      observedAt: nowIso,
    };
    return {
      outcome: reconciliation.outcome,
      reconciliation,
      nonclaim: PRIVATE_CANARY_RELAY_NONCLAIM,
    };
  }

  if (parsed.error) {
    const reconciliation: ReconciliationRecord = {
      schemaVersion: "agng-aen-d1a-canary-reconciliation-v1",
      effectId: intent.effectId,
      signedTxSha256: intent.signedTxSha256,
      outcome: "CHECK_REJECTED",
      rpcCode: parsed.error.code,
      log: (parsed.error.message ?? "rpc error").slice(0, 512),
      noncommitmentProven: true,
      observedAt: nowIso,
    };
    return {
      outcome: reconciliation.outcome,
      reconciliation,
      nonclaim: PRIVATE_CANARY_RELAY_NONCLAIM,
    };
  }

  const abciCode = parsed.result?.code ?? -1;
  const log = (parsed.result?.log ?? "").slice(0, 512);
  const txHash = parsed.result?.hash;

  if (abciCode === 0) {
    const reconciliation: ReconciliationRecord = {
      schemaVersion: "agng-aen-d1a-canary-reconciliation-v1",
      effectId: intent.effectId,
      signedTxSha256: intent.signedTxSha256,
      outcome: "SYNC_ACCEPTED_MEMPOOL",
      abciCode: 0,
      log,
      txHash,
      noncommitmentProven: false,
      observedAt: nowIso,
    };
    return {
      outcome: reconciliation.outcome,
      reconciliation,
      nonclaim: PRIVATE_CANARY_RELAY_NONCLAIM,
    };
  }

  const reconciliation: ReconciliationRecord = {
    schemaVersion: "agng-aen-d1a-canary-reconciliation-v1",
    effectId: intent.effectId,
    signedTxSha256: intent.signedTxSha256,
    outcome: "CHECK_REJECTED",
    abciCode,
    log,
    txHash,
    noncommitmentProven: true,
    observedAt: nowIso,
  };
  return {
    outcome: reconciliation.outcome,
    reconciliation,
    nonclaim: PRIVATE_CANARY_RELAY_NONCLAIM,
  };
}

export type ReadbackCanaryInput = {
  effectId: string;
  target: PrivateRelayTarget;
  client: LoopbackJsonRpcClient;
  expectedPayloadDigestSha256?: string;
  nowIso?: string;
};

export type ReadbackCanaryResult = {
  found: boolean;
  height?: string | undefined;
  payloadDigestSha256?: string | undefined;
  status?: string | undefined;
  rawValueUtf8?: string | undefined;
};

/**
 * Query canary effect via private loopback ABCI query (no public exposure).
 * CometBFT path: /abci_query?path="..."&data=0x
 */
export async function readbackCanaryEffect(
  input: ReadbackCanaryInput,
): Promise<ReadbackCanaryResult> {
  assertLoopbackRelayTarget({
    ...input.target,
    method: "broadcast_tx_sync",
  });
  if (!/^aen-canary-[A-Za-z0-9._:-]+$/.test(input.effectId)) {
    throw new PrivateCanaryRelayError("INTENT_INVALID", "invalid effect id for readback");
  }
  const path = `${CANARY_QUERY_PATH_PREFIX}${input.effectId}`;
  // CometBFT HTTP: path is a quoted string query parameter.
  const url = `/abci_query?path=${encodeURIComponent(`"${path}"`)}`;
  const response = await input.client.get(url);
  if (response.status < 200 || response.status >= 300) {
    return { found: false };
  }
  let body: {
    result?: {
      response?: {
        code?: number;
        value?: string;
        height?: string;
        log?: string;
      };
    };
  };
  try {
    body = JSON.parse(response.body) as typeof body;
  } catch {
    return { found: false };
  }
  const abci = body.result?.response;
  if (!abci || (abci.code ?? 0) !== 0 || !abci.value) {
    return { found: false, height: abci?.height };
  }
  // value is base64
  const raw = Buffer.from(abci.value, "base64").toString("utf8");
  try {
    const parsed = JSON.parse(raw) as {
      effectId?: string;
      payloadDigestSha256?: string;
      status?: string;
    };
    if (
      input.expectedPayloadDigestSha256 &&
      parsed.payloadDigestSha256 &&
      parsed.payloadDigestSha256 !== input.expectedPayloadDigestSha256
    ) {
      return {
        found: true,
        height: abci.height,
        payloadDigestSha256: parsed.payloadDigestSha256,
        status: "DIGEST_MISMATCH",
        rawValueUtf8: raw,
      };
    }
    return {
      found: true,
      height: abci.height,
      payloadDigestSha256: parsed.payloadDigestSha256,
      status: parsed.status,
      rawValueUtf8: raw,
    };
  } catch {
    return { found: true, height: abci.height, rawValueUtf8: raw };
  }
}

/**
 * Reconcile a SYNC_ACCEPTED_MEMPOOL or UNKNOWN outcome via canary query readback.
 * Never rebroadcasts.
 */
export async function reconcileCanaryByReadback(input: {
  prior: ReconciliationRecord;
  intent: PrivateCanaryIntent;
  target: PrivateRelayTarget;
  client: LoopbackJsonRpcClient;
  nowIso?: string;
}): Promise<ReconciliationRecord> {
  const intent = admitPrivateCanaryIntent(input.intent);
  const prior = ReconciliationRecordSchema.parse(input.prior);
  if (prior.effectId !== intent.effectId || prior.signedTxSha256 !== intent.signedTxSha256) {
    throw new PrivateCanaryRelayError("INTENT_INVALID", "prior/intent identity mismatch");
  }
  const nowIso = input.nowIso ?? new Date().toISOString();
  const readback = await readbackCanaryEffect({
    effectId: intent.effectId,
    target: input.target,
    client: input.client,
    expectedPayloadDigestSha256: intent.payloadDigestSha256,
    nowIso,
  });
  if (readback.found && readback.status === "RECORDED") {
    return {
      schemaVersion: "agng-aen-d1a-canary-reconciliation-v1",
      effectId: intent.effectId,
      signedTxSha256: intent.signedTxSha256,
      outcome: "COMMITTED_SUCCESS",
      height: readback.height,
      noncommitmentProven: false,
      observedAt: nowIso,
      log: "readback RECORDED",
    };
  }
  if (readback.found && readback.status === "DIGEST_MISMATCH") {
    return {
      schemaVersion: "agng-aen-d1a-canary-reconciliation-v1",
      effectId: intent.effectId,
      signedTxSha256: intent.signedTxSha256,
      outcome: "COMMITTED_FAILURE",
      height: readback.height,
      noncommitmentProven: false,
      observedAt: nowIso,
      log: "readback digest mismatch",
    };
  }
  // Still unknown — remain quarantined; do not rebroadcast.
  return {
    schemaVersion: "agng-aen-d1a-canary-reconciliation-v1",
    effectId: intent.effectId,
    signedTxSha256: intent.signedTxSha256,
    outcome: "UNKNOWN_QUARANTINED",
    quarantineReason: "READBACK_NOT_YET_PRESENT",
    noncommitmentProven: false,
    observedAt: nowIso,
    log: prior.log,
    txHash: prior.txHash,
  };
}

export function buildLoopbackTarget(port = 27657): PrivateRelayTarget {
  return {
    schemaVersion: "agng-aen-d1a-private-relay-target-v1",
    transportClass: "COMETBFT_HTTP_JSONRPC_LOOPBACK",
    host: "127.0.0.1",
    port,
    method: "broadcast_tx_sync",
  };
}

export function createHttpLoopbackClient(target: PrivateRelayTarget): LoopbackJsonRpcClient {
  assertLoopbackRelayTarget(target);
  const base = `http://${target.host}:${target.port}`;
  return {
    async get(pathAndQuery: string) {
      if (!pathAndQuery.startsWith("/")) {
        throw new PrivateCanaryRelayError("TRANSPORT_ERROR", "path must be absolute on host");
      }
      // Never allow host override via path.
      if (pathAndQuery.includes("://")) {
        throw new PrivateCanaryRelayError("TRANSPORT_ERROR", "absolute URLs are forbidden");
      }
      const response = await fetch(`${base}${pathAndQuery}`, {
        method: "GET",
        redirect: "error",
      });
      const body = await response.text();
      return { status: response.status, body };
    },
  };
}
