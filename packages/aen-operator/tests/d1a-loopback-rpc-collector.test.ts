import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import { AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256 } from "../../aen-config/src/a2-schemas.js";
import {
  collectD1ALoopbackRpcEvidence,
  D1A_LOOPBACK_RPC_COLLECTOR_FIXED_CONTRACT,
  D1ALoopbackRpcCollectorError,
} from "../src/d1a-loopback-rpc-collector.js";

const HOST = "127.0.0.1";
const PORT = 27_657;
const DECOY_PORT = 27_658;
const originalProxyEnvironment = {
  HTTP_PROXY: process.env.HTTP_PROXY,
  HTTPS_PROXY: process.env.HTTPS_PROXY,
  ALL_PROXY: process.env.ALL_PROXY,
  NO_PROXY: process.env.NO_PROXY,
};

type JsonRecord = Record<string, unknown>;

function sha(character: string): string {
  return character.repeat(64);
}

function bindingFixture() {
  return {
    profile: "local-one",
    chainId: "agng-aen-devnet-1",
    runtimeInstanceId: sha("a"),
    genesisTemplateSha256: sha("b"),
    genesisSha256: sha("c"),
    consensusPublicKeyFingerprintSha256: sha("d"),
    candidateIdentitySha256: sha("e"),
    sourceCommit: "1".repeat(40),
    sourceTree: "2".repeat(40),
    binarySha256: sha("f"),
    twoBuildReceiptSha256: sha("0"),
    binarySbomSha256: sha("1"),
    releaseSecurityClosureSha256: sha("2"),
    evidenceRootBindingSha256: sha("3"),
    completeInventorySha256: sha("4"),
    materializationIdentitySha256: sha("5"),
    rpcRouteFingerprintSha256: AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256,
    targetPlatform: "darwin/arm64",
    composition: "COMETBFT_ONLY_ABCI_BOOTSTRAP",
    cometbftVersion: "v1.0.1",
    cgoEnabled: false,
  };
}

function processFixture(character = "6") {
  return { pid: 7_001, processIdentitySha256: sha(character) };
}

function header(height: number, character: string) {
  return {
    version: { block: "11", app: "1" },
    chain_id: "agng-aen-devnet-1",
    height: String(height),
    time: `2026-07-21T12:00:${String(height).padStart(2, "0")}.000000000Z`,
    last_block_id: {
      hash: sha(character).toUpperCase(),
      parts: { total: 1, hash: sha("A").toUpperCase() },
    },
    last_commit_hash: sha("B").toUpperCase(),
    data_hash: sha("C").toUpperCase(),
    validators_hash: sha("D").toUpperCase(),
    next_validators_hash: sha("E").toUpperCase(),
    consensus_hash: sha("F").toUpperCase(),
    app_hash: sha(character).toUpperCase(),
    last_results_hash: sha("1").toUpperCase(),
    evidence_hash: sha("2").toUpperCase(),
    proposer_address: "A".repeat(40),
  };
}

function blockMeta(height: number, blockCharacter: string, options?: { numTxs?: string }) {
  return {
    block_id: {
      hash: sha(blockCharacter).toUpperCase(),
      parts: { total: 1, hash: sha("3").toUpperCase() },
    },
    block_size: "1024",
    header: header(height, height === 11 ? "7" : "8"),
    num_txs: options?.numTxs ?? "0",
  };
}

function successEnvelope(result: unknown): JsonRecord {
  return { jsonrpc: "2.0", id: -1, result };
}

function errorEnvelope(data: string): JsonRecord {
  return {
    jsonrpc: "2.0",
    id: -1,
    error: { code: -32_603, message: "Internal error", data },
  };
}

function blockchainBody(options?: {
  firstHeight?: number;
  secondHeight?: number;
  firstHash?: string;
  secondHash?: string;
  firstNumTxs?: string;
  lastHeight?: number;
}): JsonRecord {
  const firstHeight = options?.firstHeight ?? 11;
  const secondHeight = options?.secondHeight ?? 10;
  return successEnvelope({
    last_height: String(options?.lastHeight ?? firstHeight),
    block_metas: [
      blockMeta(
        firstHeight,
        options?.firstHash ?? "A",
        options?.firstNumTxs === undefined ? undefined : { numTxs: options.firstNumTxs },
      ),
      blockMeta(secondHeight, options?.secondHash ?? "B"),
    ],
  });
}

function blockResultsBody(height: number, appCharacter?: string): JsonRecord {
  return successEnvelope({
    height: String(height),
    txs_results: null,
    finalize_block_events: [],
    validator_updates: null,
    consensus_param_updates: null,
    app_hash: sha(appCharacter ?? (height === 11 ? "D" : "C")).toUpperCase(),
  });
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.statusCode = status;
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify(value));
}

function validResponse(
  url: string,
  response: ServerResponse,
  options?: { chunkBlockchain?: boolean },
): void {
  if (url === "/blockchain?minHeight=0&maxHeight=0") {
    const body = JSON.stringify(blockchainBody());
    response.statusCode = 200;
    response.setHeader("content-type", "application/json");
    if (options?.chunkBlockchain === true) {
      response.write(body.slice(0, 20));
      response.end(body.slice(20));
    } else {
      response.end(body);
    }
    return;
  }
  const blockResultsMatch = /^\/block_results\?height=(10|11)$/u.exec(url);
  if (blockResultsMatch !== null) {
    sendJson(response, 200, blockResultsBody(Number(blockResultsMatch[1])));
    return;
  }
  if (url === "/check_tx?tx=0x00") {
    sendJson(
      response,
      200,
      successEnvelope({
        code: 1,
        log: "transactions disabled in D1A",
        codespace: "aen_d1a",
      }),
    );
    return;
  }
  if (url === "/broadcast_tx_commit?tx=0x00") {
    sendJson(
      response,
      500,
      errorEnvelope("error on broadcastTxCommit: not allowed with `nop` mempool"),
    );
    return;
  }
  if (url === "/broadcast_tx_sync?tx=0x00" || url === "/broadcast_tx_async?tx=0x00") {
    sendJson(response, 500, errorEnvelope("not allowed with `nop` mempool"));
    return;
  }
  if (url === "/broadcast_evidence") {
    sendJson(response, 500, errorEnvelope("no evidence was provided"));
    return;
  }
  if (url === "/dial_seeds" || url === "/dial_peers" || url === "/unsafe_flush_mempool") {
    response.statusCode = 404;
    response.setHeader("content-type", "text/plain; charset=utf-8");
    response.end("404 page not found\n");
    return;
  }
  response.statusCode = 418;
  response.setHeader("content-type", "text/plain; charset=utf-8");
  response.end("unexpected fixed collector route\n");
}

async function listen(server: Server, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, HOST, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function withServer(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
  callback: () => Promise<void>,
): Promise<void> {
  const server = createServer(handler);
  await listen(server, PORT);
  try {
    await callback();
  } finally {
    await close(server);
  }
}

async function collect() {
  return collectD1ALoopbackRpcEvidence({
    runtimeBinding: bindingFixture(),
    expectedProcessIdentity: processFixture(),
  });
}

async function expectCollectorFailure(
  action: () => Promise<unknown>,
  code?: string,
): Promise<void> {
  let observed: unknown;
  try {
    await action();
  } catch (error) {
    observed = error;
  }
  expect(observed).toBeInstanceOf(D1ALoopbackRpcCollectorError);
  if (code !== undefined) expect(observed).toMatchObject({ code });
}

afterEach(() => {
  for (const [name, value] of Object.entries(originalProxyEnvironment)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe.sequential("D1A fixed loopback RPC/finality collector", () => {
  it("builds immutable, deterministic, self-digested nonauthorizing receipts", async () => {
    await withServer(
      (request, response) => {
        expect(request.method).toBe("GET");
        expect(request.headers.host).toBe("127.0.0.1:27657");
        expect(request.headers.accept).toBe("application/json");
        validResponse(request.url ?? "", response, { chunkBlockchain: true });
      },
      async () => {
        const evidence = await collect();
        expect(evidence.routeProbe).toMatchObject({
          evidenceClass: "ACTUAL_FIXED_LOOPBACK_COMETBFT_V1_0_1_RPC_OBSERVATION",
          endpoint: { scheme: "http", host: HOST, port: PORT },
          observedAtFinalizedHeight: 11,
          rawResponseRetained: false,
          transactionAuthority: "DISABLED",
          publicNetworkAuthority: "NONE",
          providerAuthority: "NONE",
          realValueAuthority: "NONE",
        });
        expect(evidence.finality).toMatchObject({
          evidenceClass: "ACTUAL_FIXED_LOOPBACK_FINALIZED_EMPTY_BLOCK_READBACK",
          first: { height: 10, blockHashSha256: sha("b"), appHashSha256: sha("c") },
          last: { height: 11, blockHashSha256: sha("a"), appHashSha256: sha("d") },
          consecutiveFinalizedBlocks: 2,
          allObservedBlocksEmptyOrSystemOnly: true,
          observedUserTransactionCount: 0,
        });
        expect(evidence.routeProbe.receiptSha256).toMatch(/^[a-f0-9]{64}$/u);
        expect(evidence.finality.receiptSha256).toMatch(/^[a-f0-9]{64}$/u);
        expect(evidence.routeProbe.runtimeBindingSha256).toBe(
          evidence.finality.runtimeBindingSha256,
        );
        expect(Object.isFrozen(evidence)).toBe(true);
        expect(Object.isFrozen(evidence.finality.checkpoints)).toBe(true);
        expect(() => {
          (evidence.finality.checkpoints as unknown as { height: number }[])[0]!.height = 99;
        }).toThrow();
      },
    );
  });

  it("has no caller-controlled host, port, URL, route, headers, callback, or fetch seam", () => {
    expect(D1A_LOOPBACK_RPC_COLLECTOR_FIXED_CONTRACT).toMatchObject({
      origin: "http://127.0.0.1:27657",
      host: HOST,
      port: PORT,
      cometbftVersion: "v1.0.1",
      redirects: "DISABLED",
      proxyEnvironment: "IGNORED_BY_DIRECT_NODE_HTTP_TRANSPORT",
      routeFingerprintSha256: AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256,
    });
    expect(Object.keys(bindingFixture())).not.toContain("url");
    expect(collectD1ALoopbackRpcEvidence.length).toBe(1);
  });

  it("rejects runtime transport, route, parser, and callback injection fields", async () => {
    for (const injected of [
      { url: "http://example.invalid" },
      { host: "0.0.0.0", port: 1 },
      { route: "/unsafe_flush_mempool" },
      { headers: { authorization: "forbidden" } },
      { fetch: async () => undefined },
      { callback: () => undefined },
    ]) {
      await expectCollectorFailure(
        () =>
          collectD1ALoopbackRpcEvidence({
            runtimeBinding: bindingFixture(),
            expectedProcessIdentity: processFixture(),
            ...injected,
          }),
        "AEN_D1A_RPC_COLLECTOR_INPUT_INVALID",
      );
    }
  });

  it("ignores proxy environment and reaches only the numeric fixed endpoint", async () => {
    let decoyRequests = 0;
    const decoy = createServer((_request, response) => {
      decoyRequests += 1;
      response.statusCode = 502;
      response.end();
    });
    await listen(decoy, DECOY_PORT);
    process.env.HTTP_PROXY = `http://${HOST}:${DECOY_PORT}`;
    process.env.HTTPS_PROXY = `http://${HOST}:${DECOY_PORT}`;
    process.env.ALL_PROXY = `http://${HOST}:${DECOY_PORT}`;
    delete process.env.NO_PROXY;
    try {
      await withServer(
        (request, response) => validResponse(request.url ?? "", response),
        async () => {
          await expect(collect()).resolves.toBeDefined();
        },
      );
      expect(decoyRequests).toBe(0);
    } finally {
      await close(decoy);
    }
  });

  it("does not follow redirects", async () => {
    let redirectedTargetRead = false;
    await withServer(
      (request, response) => {
        if (request.url === "/blockchain?minHeight=0&maxHeight=0") {
          response.statusCode = 302;
          response.setHeader("location", "/redirected-target");
          response.setHeader("content-type", "application/json");
          response.end("{}");
        } else {
          redirectedTargetRead = true;
          validResponse(request.url ?? "", response);
        }
      },
      async () => {
        await expectCollectorFailure(collect, "AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID");
      },
    );
    expect(redirectedTargetRead).toBe(false);
  });

  it.each([
    ["malformed", `{"jsonrpc":"2.0","id":-1,"result":`],
    ["trailing", `${JSON.stringify(blockchainBody())} true`],
    [
      "duplicate",
      `{"jsonrpc":"2.0","id":-1,"id":-1,"result":${JSON.stringify(blockchainBody().result)}}`,
    ],
    [
      "unsafe number",
      `{"jsonrpc":"2.0","id":9007199254740992,"result":${JSON.stringify(blockchainBody().result)}}`,
    ],
    ["unknown field", JSON.stringify({ ...blockchainBody(), injected: "forbidden" })],
    ["non-JSON whitespace", `\u00a0${JSON.stringify(blockchainBody())}`],
    [
      "noncanonical negative zero",
      `{"jsonrpc":"2.0","id":-0,"result":${JSON.stringify(blockchainBody().result)}}`,
    ],
    [
      "decimal number",
      `{"jsonrpc":"2.0","id":-1.0,"result":${JSON.stringify(blockchainBody().result)}}`,
    ],
    [
      "exponent number",
      `{"jsonrpc":"2.0","id":-1e0,"result":${JSON.stringify(blockchainBody().result)}}`,
    ],
  ])("rejects %s JSON before semantic projection", async (_label, body) => {
    await withServer(
      (request, response) => {
        if (request.url === "/blockchain?minHeight=0&maxHeight=0") {
          response.statusCode = 200;
          response.setHeader("content-type", "application/json");
          response.end(body);
          return;
        }
        validResponse(request.url ?? "", response);
      },
      async () => {
        await expectCollectorFailure(collect);
      },
    );
  });

  it("rejects oversized bodies before retaining their content", async () => {
    await withServer(
      (request, response) => {
        if (request.url === "/blockchain?minHeight=0&maxHeight=0") {
          response.statusCode = 200;
          response.setHeader("content-type", "application/json");
          response.setHeader("content-length", String(131_073));
          response.end();
          return;
        }
        validResponse(request.url ?? "", response);
      },
      async () => {
        await expectCollectorFailure(collect, "AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID");
      },
    );
  });

  it("rejects wrong status and content type", async () => {
    for (const mode of ["status", "content-type"] as const) {
      await withServer(
        (request, response) => {
          if (request.url === "/blockchain?minHeight=0&maxHeight=0") {
            response.statusCode = mode === "status" ? 201 : 200;
            response.setHeader(
              "content-type",
              mode === "content-type" ? "application/json; charset=utf-8" : "application/json",
            );
            response.end(JSON.stringify(blockchainBody()));
            return;
          }
          validResponse(request.url ?? "", response);
        },
        async () => {
          await expectCollectorFailure(collect, "AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID");
        },
      );
    }
  });

  it("rejects read timeout and early connection close", async () => {
    await withServer(
      (request, response) => {
        if (request.url === "/blockchain?minHeight=0&maxHeight=0") {
          response.statusCode = 200;
          response.setHeader("content-type", "application/json");
          response.flushHeaders();
          return;
        }
        validResponse(request.url ?? "", response);
      },
      async () => {
        await expectCollectorFailure(collect, "AEN_D1A_RPC_COLLECTOR_TIMEOUT");
      },
    );

    await withServer(
      (request, response) => {
        if (request.url === "/blockchain?minHeight=0&maxHeight=0") {
          response.statusCode = 200;
          response.setHeader("content-type", "application/json");
          response.setHeader("content-length", "500");
          response.write('{"jsonrpc":');
          response.socket?.destroy();
          return;
        }
        validResponse(request.url ?? "", response);
      },
      async () => {
        await expectCollectorFailure(collect, "AEN_D1A_RPC_COLLECTOR_TRANSPORT_FAILED");
      },
    );
  });

  it.each([
    ["height gap", blockchainBody({ secondHeight: 9 })],
    ["height replay", blockchainBody({ secondHeight: 11 })],
    ["same block hash", blockchainBody({ firstHash: "A", secondHash: "A" })],
    ["user transaction", blockchainBody({ firstNumTxs: "1" })],
    ["stale last height", blockchainBody({ lastHeight: 12 })],
  ])("rejects finality contradiction: %s", async (_label, body) => {
    await withServer(
      (request, response) => {
        if (request.url === "/blockchain?minHeight=0&maxHeight=0") {
          sendJson(response, 200, body);
          return;
        }
        validResponse(request.url ?? "", response);
      },
      async () => {
        await expectCollectorFailure(collect, "AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
      },
    );
  });

  it("rejects app-hash replay and block-results height substitution", async () => {
    for (const mode of ["same-app-hash", "wrong-height"] as const) {
      await withServer(
        (request, response) => {
          const match = /^\/block_results\?height=(10|11)$/u.exec(request.url ?? "");
          if (match !== null) {
            const requested = Number(match[1]);
            sendJson(
              response,
              200,
              blockResultsBody(mode === "wrong-height" && requested === 11 ? 10 : requested, "C"),
            );
            return;
          }
          validResponse(request.url ?? "", response);
        },
        async () => {
          await expectCollectorFailure(collect, "AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
        },
      );
    }
  });

  it("rejects a wrong transaction/evidence/absence route result", async () => {
    for (const route of [
      "/check_tx?tx=0x00",
      "/broadcast_tx_sync?tx=0x00",
      "/broadcast_evidence",
      "/dial_seeds",
    ]) {
      await withServer(
        (request, response) => {
          if (request.url === route) {
            sendJson(response, 200, successEnvelope({ accepted: true }));
            return;
          }
          validResponse(request.url ?? "", response);
        },
        async () => {
          await expectCollectorFailure(collect);
        },
      );
    }
  });

  it("rejects binding widening and binds identity/binding mutations into distinct digests", async () => {
    const invalidBinding = bindingFixture();
    invalidBinding.rpcRouteFingerprintSha256 = sha("9");
    await expectCollectorFailure(
      () =>
        collectD1ALoopbackRpcEvidence({
          runtimeBinding: invalidBinding,
          expectedProcessIdentity: processFixture(),
        }),
      "AEN_D1A_RPC_COLLECTOR_BINDING_MISMATCH",
    );

    await withServer(
      (request, response) => validResponse(request.url ?? "", response),
      async () => {
        const first = await collect();
        const mutatedBinding = bindingFixture();
        mutatedBinding.runtimeInstanceId = sha("9");
        const second = await collectD1ALoopbackRpcEvidence({
          runtimeBinding: mutatedBinding,
          expectedProcessIdentity: processFixture("7"),
        });
        expect(second.routeProbe.receiptSha256).not.toBe(first.routeProbe.receiptSha256);
        expect(second.finality.receiptSha256).not.toBe(first.finality.receiptSha256);
        expect(second.routeProbe.runtimeBindingSha256).not.toBe(
          first.routeProbe.runtimeBindingSha256,
        );
      },
    );
  });
});
