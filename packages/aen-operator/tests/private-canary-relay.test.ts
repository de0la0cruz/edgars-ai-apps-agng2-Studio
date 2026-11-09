import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  admitPrivateCanaryIntent,
  assertLoopbackRelayTarget,
  buildLoopbackTarget,
  PrivateCanaryRelayError,
  reconcileCanaryByReadback,
  submitPrivateCanaryOnce,
  type LoopbackJsonRpcClient,
  type PrivateCanaryIntent,
  type SignedBytesBroker,
} from "../src/private-canary-relay.js";

const payloadDigest = createHash("sha256").update("payload").digest("hex");
const genesis = createHash("sha256").update("genesis").digest("hex");
const signedBytes = Buffer.from(
  JSON.stringify({
    typeUrl: "agng.aen.d1a.v1.MsgRecordCanaryEffect",
    effectId: "aen-canary-relay-001",
  }),
);
const signedTxSha256 = createHash("sha256").update(signedBytes).digest("hex");

function baseIntent(overrides: Partial<PrivateCanaryIntent> = {}): PrivateCanaryIntent {
  return {
    schemaVersion: "agng-aen-d1a-private-canary-intent-v1",
    typeUrl: "agng.aen.d1a.v1.MsgRecordCanaryEffect",
    canaryMsgSchemaVersion: "agng-aen-d1a-canary-msg-v1",
    chainId: "agng-aen-devnet-1",
    genesisAppStateSha256: genesis,
    effectId: "aen-canary-relay-001",
    payloadKind: "NO_PRINCIPAL_CONTENT_FREE_CANARY",
    payloadDigestSha256: payloadDigest,
    signedBytesOpaqueRef: "opaque-ref-1",
    signedTxSha256,
    signedTxByteLength: signedBytes.byteLength,
    timeoutHeight: 0,
    authorityPublicKeyEd25519Hex: "11".repeat(32),
    ...overrides,
  };
}

function memoryBroker(): SignedBytesBroker {
  return {
    async releaseSignedTxBytes(opaqueRef, expectedSha256) {
      if (opaqueRef !== "opaque-ref-1") {
        throw new Error("unknown ref");
      }
      if (expectedSha256 !== signedTxSha256) {
        throw new Error("digest mismatch");
      }
      return new Uint8Array(signedBytes);
    },
  };
}

describe("private-canary-relay", () => {
  it("admits only loopback broadcast_tx_sync targets", () => {
    expect(() => assertLoopbackRelayTarget(buildLoopbackTarget(27657))).not.toThrow();
    expect(() =>
      assertLoopbackRelayTarget({
        schemaVersion: "agng-aen-d1a-private-relay-target-v1",
        transportClass: "COMETBFT_HTTP_JSONRPC_LOOPBACK",
        host: "8.8.8.8",
        port: 27657,
        method: "broadcast_tx_sync",
      }),
    ).toThrow(PrivateCanaryRelayError);
  });

  it("rejects intents that embed raw signed transaction material", () => {
    expect(() =>
      admitPrivateCanaryIntent({
        ...baseIntent(),
        signedBytesOpaqueRef: `{"typeUrl":"agng.aen.d1a.v1.MsgRecordCanaryEffect","signatureEd25519":"${"ab".repeat(64)}"}`,
      }),
    ).toThrow(/SIGNED_BYTES_IN_AGENT_CONTEXT|raw signed/);
  });

  it("submits via SYNC and records mempool acceptance without exposing signed bytes", async () => {
    const client: LoopbackJsonRpcClient = {
      async get(path) {
        expect(path.startsWith("/broadcast_tx_sync?tx=0x")).toBe(true);
        expect(path).not.toContain("async");
        return {
          status: 200,
          body: JSON.stringify({
            result: { code: 0, log: "ok", hash: "AABB" },
          }),
        };
      },
    };
    const result = await submitPrivateCanaryOnce({
      intent: baseIntent(),
      target: buildLoopbackTarget(),
      broker: memoryBroker(),
      client,
      nowIso: "2026-08-07T23:40:00.000Z",
    });
    expect(result.outcome).toBe("SYNC_ACCEPTED_MEMPOOL");
    expect(result.reconciliation.txHash).toBe("AABB");
    expect(JSON.stringify(result)).not.toContain(Buffer.from(signedBytes).toString("hex"));
  });

  it("proves noncommitment on transport failure and forbids blind retry of committed outcomes", async () => {
    const failClient: LoopbackJsonRpcClient = {
      async get() {
        throw new Error("ECONNREFUSED");
      },
    };
    const first = await submitPrivateCanaryOnce({
      intent: baseIntent(),
      target: buildLoopbackTarget(),
      broker: memoryBroker(),
      client: failClient,
      nowIso: "2026-08-07T23:40:01.000Z",
    });
    expect(first.outcome).toBe("TRANSPORT_FAILED_NONCOMMITMENT");
    expect(first.reconciliation.noncommitmentProven).toBe(true);

    // Exact-byte retransmit after proven noncommitment is allowed once path succeeds.
    const okClient: LoopbackJsonRpcClient = {
      async get() {
        return {
          status: 200,
          body: JSON.stringify({ result: { code: 1, log: "transactions disabled" } }),
        };
      },
    };
    const second = await submitPrivateCanaryOnce({
      intent: baseIntent(),
      target: buildLoopbackTarget(),
      broker: memoryBroker(),
      client: okClient,
      prior: first.reconciliation,
      nowIso: "2026-08-07T23:40:02.000Z",
    });
    expect(second.outcome).toBe("CHECK_REJECTED");

    await expect(
      submitPrivateCanaryOnce({
        intent: baseIntent(),
        target: buildLoopbackTarget(),
        broker: memoryBroker(),
        client: okClient,
        prior: {
          ...second.reconciliation,
          outcome: "COMMITTED_SUCCESS",
          noncommitmentProven: false,
        },
      }),
    ).rejects.toThrow(/BLIND_RETRY_FORBIDDEN|already terminal/);
  });

  it("reconciles mempool acceptance via readback without rebroadcast", async () => {
    const value = Buffer.from(
      JSON.stringify({
        effectId: "aen-canary-relay-001",
        payloadDigestSha256: payloadDigest,
        status: "RECORDED",
        height: 9,
      }),
    ).toString("base64");
    const client: LoopbackJsonRpcClient = {
      async get(path) {
        expect(path.startsWith("/abci_query")).toBe(true);
        expect(path.includes("broadcast")).toBe(false);
        return {
          status: 200,
          body: JSON.stringify({
            result: { response: { code: 0, value, height: "42" } },
          }),
        };
      },
    };
    const record = await reconcileCanaryByReadback({
      prior: {
        schemaVersion: "agng-aen-d1a-canary-reconciliation-v1",
        effectId: "aen-canary-relay-001",
        signedTxSha256,
        outcome: "SYNC_ACCEPTED_MEMPOOL",
        noncommitmentProven: false,
        observedAt: "2026-08-07T23:40:00.000Z",
      },
      intent: baseIntent(),
      target: buildLoopbackTarget(),
      client,
      nowIso: "2026-08-07T23:41:00.000Z",
    });
    expect(record.outcome).toBe("COMMITTED_SUCCESS");
    expect(record.height).toBe("42");
  });
});
