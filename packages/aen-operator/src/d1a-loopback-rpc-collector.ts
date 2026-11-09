import { createHash } from "node:crypto";
import { request, type IncomingHttpHeaders, type IncomingMessage } from "node:http";

import { z } from "zod";

import {
  AEN_A2_ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES,
  AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256,
} from "../../aen-config/src/a2-schemas.js";

const RPC_HOST = "127.0.0.1" as const;
const RPC_PORT = 27_657 as const;
const RPC_ORIGIN = `http://${RPC_HOST}:${RPC_PORT}` as const;
const MAX_RESPONSE_BYTES = 131_072;
const MAX_HEADER_BYTES = 16_384;
const CONNECT_TIMEOUT_MS = 500;
const READ_TIMEOUT_MS = 1_500;
const OVERALL_TIMEOUT_MS = 5_000;
const FINALITY_PROGRESS_TIMEOUT_MS = 15_000;
const FINALITY_PROGRESS_POLL_MS = 50;

const ROUTE_RECEIPT_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_RPC_ROUTE_RECEIPT_V1\0";
const FINALITY_RECEIPT_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_FINALITY_RECEIPT_V1\0";
const BINDING_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_RPC_RUNTIME_BINDING_V1\0";
const PROBE_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_RPC_PROBE_V1\0";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);
const gitObjectSchema = z.string().regex(/^[a-f0-9]{40}$/u);
const canonicalPositiveIntegerStringSchema = z
  .string()
  .regex(/^[1-9][0-9]*$/u)
  .refine((value) => {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0;
  });
const canonicalNonnegativeIntegerStringSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]*)$/u)
  .refine((value) => Number.isSafeInteger(Number(value)));
const upperHashSchema = z.string().regex(/^[A-F0-9]{64}$/u);
const optionalUpperHashSchema = z.string().regex(/^(?:|[A-F0-9]{64})$/u);

const runtimeBindingSchema = z
  .object({
    profile: z.literal("local-one"),
    chainId: z.literal("agng-aen-devnet-1"),
    runtimeInstanceId: sha256Schema,
    genesisTemplateSha256: sha256Schema,
    genesisSha256: sha256Schema,
    consensusPublicKeyFingerprintSha256: sha256Schema,
    candidateIdentitySha256: sha256Schema,
    sourceCommit: gitObjectSchema,
    sourceTree: gitObjectSchema,
    binarySha256: sha256Schema,
    twoBuildReceiptSha256: sha256Schema,
    binarySbomSha256: sha256Schema,
    releaseSecurityClosureSha256: sha256Schema,
    evidenceRootBindingSha256: sha256Schema,
    completeInventorySha256: sha256Schema,
    materializationIdentitySha256: sha256Schema,
    rpcRouteFingerprintSha256: sha256Schema,
    targetPlatform: z.literal("darwin/arm64"),
    composition: z.literal("COMETBFT_ONLY_ABCI_BOOTSTRAP"),
    cometbftVersion: z.literal("v1.0.1"),
    cgoEnabled: z.literal(false),
  })
  .strict();

const processIdentitySchema = z
  .object({
    pid: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    processIdentitySha256: sha256Schema,
  })
  .strict();

const collectorInputSchema = z
  .object({
    runtimeBinding: runtimeBindingSchema,
    expectedProcessIdentity: processIdentitySchema,
  })
  .strict();

const rpcEnvelopeSchema = <T extends z.ZodType>(result: T) =>
  z
    .object({
      jsonrpc: z.literal("2.0"),
      id: z.literal(-1),
      result,
    })
    .strict();

const rpcErrorEnvelopeSchema = z
  .object({
    jsonrpc: z.literal("2.0"),
    id: z.literal(-1),
    error: z
      .object({
        code: z.literal(-32_603),
        message: z.literal("Internal error"),
        data: z.string().min(1).max(512),
      })
      .strict(),
  })
  .strict();

const checkTxEnvelopeSchema = rpcEnvelopeSchema(
  z
    .object({
      code: z.literal(1),
      log: z.literal("transactions disabled in D1A"),
      codespace: z.literal("aen_d1a"),
    })
    .strict(),
);

const partSetHeaderSchema = z
  .object({
    total: z.number().int().nonnegative().max(0xffff_ffff),
    hash: optionalUpperHashSchema,
  })
  .strict();

const blockIdSchema = z
  .object({
    hash: optionalUpperHashSchema,
    parts: partSetHeaderSchema,
  })
  .strict();

const headerSchema = z
  .object({
    version: z
      .object({
        block: canonicalPositiveIntegerStringSchema,
        app: canonicalNonnegativeIntegerStringSchema,
      })
      .strict(),
    chain_id: z.literal("agng-aen-devnet-1"),
    height: canonicalPositiveIntegerStringSchema,
    time: z.string().datetime({ offset: true }),
    last_block_id: blockIdSchema,
    last_commit_hash: optionalUpperHashSchema,
    data_hash: optionalUpperHashSchema,
    validators_hash: upperHashSchema,
    next_validators_hash: upperHashSchema,
    consensus_hash: upperHashSchema,
    app_hash: upperHashSchema,
    last_results_hash: optionalUpperHashSchema,
    evidence_hash: optionalUpperHashSchema,
    proposer_address: z.string().regex(/^[A-F0-9]{40}$/u),
  })
  .strict();

const blockMetaSchema = z
  .object({
    block_id: z
      .object({
        hash: upperHashSchema,
        parts: partSetHeaderSchema,
      })
      .strict(),
    block_size: canonicalPositiveIntegerStringSchema,
    header: headerSchema,
    num_txs: z.literal("0"),
  })
  .strict();

const blockchainEnvelopeSchema = rpcEnvelopeSchema(
  z
    .object({
      last_height: canonicalPositiveIntegerStringSchema,
      block_metas: z.array(blockMetaSchema).min(2).max(20),
    })
    .strict(),
);

const blockResultsEnvelopeSchema = rpcEnvelopeSchema(
  z
    .object({
      height: canonicalPositiveIntegerStringSchema,
      txs_results: z.union([z.null(), z.tuple([])]),
      finalize_block_events: z.union([z.null(), z.tuple([])]),
      validator_updates: z.union([z.null(), z.tuple([])]),
      consensus_param_updates: z.null(),
      app_hash: upperHashSchema,
    })
    .strict(),
);

type RuntimeBinding = z.infer<typeof runtimeBindingSchema>;
type ProcessIdentity = z.infer<typeof processIdentitySchema>;

export interface CollectD1ALoopbackRpcEvidenceInput {
  readonly runtimeBinding: unknown;
  readonly expectedProcessIdentity: unknown;
}

export interface D1AFinalizedCheckpoint {
  readonly height: number;
  readonly blockHashSha256: string;
  readonly appHashSha256: string;
}

export interface D1ALoopbackRouteProbeReceipt {
  readonly schemaVersion: 1;
  readonly kind: "agng.aen.d1a.strict-loopback-rpc-route-receipt.v1";
  readonly evidenceClass: "ACTUAL_FIXED_LOOPBACK_COMETBFT_V1_0_1_RPC_OBSERVATION";
  readonly receiptSha256: string;
  readonly runtimeBinding: RuntimeBinding;
  readonly runtimeBindingSha256: string;
  readonly processIdentity: ProcessIdentity;
  readonly endpoint: Readonly<{ scheme: "http"; host: "127.0.0.1"; port: 27_657 }>;
  readonly transportPolicy: "DIRECT_NUMERIC_IPV4_NO_PROXY_NO_REDIRECT_FIXED_ROUTES_BOUNDED";
  readonly observedAtFinalizedHeight: number;
  readonly rpcRouteFingerprintSha256: string;
  readonly transactionRoutes: readonly [
    Readonly<{
      name: "check_tx";
      method: "GET";
      classification: "TRANSACTION_INGRESS_REJECTED_BY_APPLICATION";
      probeResult: "TRANSACTION_REJECTED";
      httpStatus: 200;
      requestProbeSha256: string;
    }>,
    Readonly<{
      name: "broadcast_tx_commit";
      method: "GET";
      classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL";
      probeResult: "TRANSACTION_REJECTED";
      httpStatus: 500;
      requestProbeSha256: string;
    }>,
    Readonly<{
      name: "broadcast_tx_sync";
      method: "GET";
      classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL";
      probeResult: "TRANSACTION_REJECTED";
      httpStatus: 500;
      requestProbeSha256: string;
    }>,
    Readonly<{
      name: "broadcast_tx_async";
      method: "GET";
      classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL";
      probeResult: "TRANSACTION_REJECTED";
      httpStatus: 500;
      requestProbeSha256: string;
    }>,
  ];
  readonly broadcastEvidence: Readonly<{
    name: "broadcast_evidence";
    method: "GET";
    classification: "CONSENSUS_EVIDENCE_INGRESS_PRESENT_NON_TRANSACTION";
    probeResult: "PRESENT_NON_TRANSACTION_CONSENSUS_EVIDENCE";
    httpStatus: 500;
    requestProbeSha256: string;
  }>;
  readonly absentUnsafeOrAdminRoutes: readonly ["dial_seeds", "dial_peers", "unsafe_flush_mempool"];
  readonly rawResponseRetained: false;
  readonly transactionAuthority: "DISABLED";
  readonly publicNetworkAuthority: "NONE";
  readonly providerAuthority: "NONE";
  readonly realValueAuthority: "NONE";
}

export interface D1ALoopbackFinalityReceipt {
  readonly schemaVersion: 1;
  readonly kind: "agng.aen.d1a.strict-loopback-finality-receipt.v1";
  readonly evidenceClass: "ACTUAL_FIXED_LOOPBACK_FINALIZED_EMPTY_BLOCK_READBACK";
  readonly receiptSha256: string;
  readonly runtimeBinding: RuntimeBinding;
  readonly runtimeBindingSha256: string;
  readonly processIdentity: ProcessIdentity;
  readonly endpoint: Readonly<{ scheme: "http"; host: "127.0.0.1"; port: 27_657 }>;
  readonly sourceRoutes: readonly ["blockchain", "block_results"];
  readonly first: D1AFinalizedCheckpoint;
  readonly last: D1AFinalizedCheckpoint;
  readonly checkpoints: readonly D1AFinalizedCheckpoint[];
  readonly consecutiveFinalizedBlocks: number;
  readonly allObservedBlocksEmptyOrSystemOnly: true;
  readonly observedUserTransactionCount: 0;
  readonly rawResponseRetained: false;
  readonly transactionAuthority: "DISABLED";
  readonly publicNetworkAuthority: "NONE";
  readonly providerAuthority: "NONE";
  readonly realValueAuthority: "NONE";
}

export interface D1ALoopbackRpcEvidence {
  readonly routeProbe: D1ALoopbackRouteProbeReceipt;
  readonly finality: D1ALoopbackFinalityReceipt;
}

interface PreparedCollectorInput {
  readonly runtimeBinding: RuntimeBinding;
  readonly processIdentity: ProcessIdentity;
  readonly runtimeBindingSha256: string;
}

export const D1A_LOOPBACK_RPC_COLLECTOR_ERROR_CODES = [
  "AEN_D1A_RPC_COLLECTOR_INPUT_INVALID",
  "AEN_D1A_RPC_COLLECTOR_BINDING_MISMATCH",
  "AEN_D1A_RPC_COLLECTOR_TRANSPORT_FAILED",
  "AEN_D1A_RPC_COLLECTOR_TIMEOUT",
  "AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID",
  "AEN_D1A_RPC_COLLECTOR_JSON_INVALID",
  "AEN_D1A_RPC_COLLECTOR_ROUTE_BEHAVIOR_FAILED",
  "AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED",
] as const;

export type D1ALoopbackRpcCollectorErrorCode =
  (typeof D1A_LOOPBACK_RPC_COLLECTOR_ERROR_CODES)[number];

export class D1ALoopbackRpcCollectorError extends Error {
  readonly transactionAuthority = "DISABLED" as const;
  readonly activationAuthority = "NONE" as const;
  readonly providerAuthority = "NONE" as const;
  readonly publicNetworkAuthority = "NONE" as const;
  readonly realValueAuthority = "NONE" as const;

  constructor(readonly code: D1ALoopbackRpcCollectorErrorCode) {
    super(`${code}: fixed loopback RPC evidence collection stopped fail-closed`);
    this.name = "D1ALoopbackRpcCollectorError";
    Object.freeze(this);
  }
}

function fail(code: D1ALoopbackRpcCollectorErrorCode): never {
  throw new D1ALoopbackRpcCollectorError(code);
}

function prepareCollectorInput(input: CollectD1ALoopbackRpcEvidenceInput): PreparedCollectorInput {
  const inputResult = collectorInputSchema.safeParse(input);
  if (!inputResult.success) fail("AEN_D1A_RPC_COLLECTOR_INPUT_INVALID");
  const runtimeBinding = inputResult.data.runtimeBinding;
  if (runtimeBinding.rpcRouteFingerprintSha256 !== AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256) {
    fail("AEN_D1A_RPC_COLLECTOR_BINDING_MISMATCH");
  }
  return Object.freeze({
    runtimeBinding,
    processIdentity: inputResult.data.expectedProcessIdentity,
    runtimeBindingSha256: digest(BINDING_DOMAIN, runtimeBinding),
  });
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) fail("AEN_D1A_RPC_COLLECTOR_INPUT_INVALID");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)))
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  fail("AEN_D1A_RPC_COLLECTOR_INPUT_INVALID");
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function digest(domain: string, value: unknown): string {
  return sha256(`${domain}${canonicalJson(value)}`);
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

class ClosedJsonParser {
  private index = 0;
  private depth = 0;
  private nodes = 0;

  constructor(private readonly text: string) {}

  parse(): unknown {
    this.skipWhitespace();
    const value = this.parseValue();
    this.skipWhitespace();
    if (this.index !== this.text.length) this.invalid();
    return value;
  }

  private invalid(): never {
    fail("AEN_D1A_RPC_COLLECTOR_JSON_INVALID");
  }

  private countNode(): void {
    this.nodes += 1;
    if (this.nodes > 20_000) this.invalid();
  }

  private parseValue(): unknown {
    this.countNode();
    const character = this.text[this.index];
    if (character === "{") return this.parseObject();
    if (character === "[") return this.parseArray();
    if (character === '"') return this.parseString();
    if (character === "t") return this.parseKeyword("true", true);
    if (character === "f") return this.parseKeyword("false", false);
    if (character === "n") return this.parseKeyword("null", null);
    if (character === "-" || (character !== undefined && /[0-9]/u.test(character))) {
      return this.parseNumber();
    }
    this.invalid();
  }

  private enter(): void {
    this.depth += 1;
    if (this.depth > 64) this.invalid();
  }

  private leave(): void {
    this.depth -= 1;
  }

  private parseObject(): Record<string, unknown> {
    this.enter();
    this.index += 1;
    const result = Object.create(null) as Record<string, unknown>;
    const keys = new Set<string>();
    this.skipWhitespace();
    if (this.text[this.index] === "}") {
      this.index += 1;
      this.leave();
      return result;
    }
    for (;;) {
      if (this.text[this.index] !== '"') this.invalid();
      const key = this.parseString();
      if (keys.has(key)) this.invalid();
      keys.add(key);
      this.skipWhitespace();
      if (this.text[this.index] !== ":") this.invalid();
      this.index += 1;
      this.skipWhitespace();
      Object.defineProperty(result, key, {
        value: this.parseValue(),
        enumerable: true,
        configurable: false,
        writable: false,
      });
      this.skipWhitespace();
      const delimiter = this.text[this.index];
      if (delimiter === "}") {
        this.index += 1;
        this.leave();
        return result;
      }
      if (delimiter !== ",") this.invalid();
      this.index += 1;
      this.skipWhitespace();
    }
  }

  private parseArray(): unknown[] {
    this.enter();
    this.index += 1;
    const result: unknown[] = [];
    this.skipWhitespace();
    if (this.text[this.index] === "]") {
      this.index += 1;
      this.leave();
      return result;
    }
    for (;;) {
      result.push(this.parseValue());
      this.skipWhitespace();
      const delimiter = this.text[this.index];
      if (delimiter === "]") {
        this.index += 1;
        this.leave();
        return result;
      }
      if (delimiter !== ",") this.invalid();
      this.index += 1;
      this.skipWhitespace();
    }
  }

  private parseString(): string {
    const start = this.index;
    this.index += 1;
    for (;;) {
      const code = this.text.charCodeAt(this.index);
      if (Number.isNaN(code) || code < 0x20) this.invalid();
      if (code === 0x22) {
        this.index += 1;
        break;
      }
      if (code === 0x5c) {
        this.index += 1;
        const escaped = this.text[this.index];
        if (escaped === "u") {
          const digits = this.text.slice(this.index + 1, this.index + 5);
          if (!/^[A-Fa-f0-9]{4}$/u.test(digits)) this.invalid();
          this.index += 5;
          continue;
        }
        if (escaped === undefined || !/^["\\/bfnrt]$/u.test(escaped)) this.invalid();
      }
      this.index += 1;
    }
    let value: unknown;
    try {
      value = JSON.parse(this.text.slice(start, this.index)) as unknown;
    } catch {
      this.invalid();
    }
    if (typeof value !== "string") this.invalid();
    for (let position = 0; position < value.length; position += 1) {
      const unit = value.charCodeAt(position);
      if (unit >= 0xd800 && unit <= 0xdbff) {
        const next = value.charCodeAt(position + 1);
        if (next < 0xdc00 || next > 0xdfff) this.invalid();
        position += 1;
      } else if (unit >= 0xdc00 && unit <= 0xdfff) {
        this.invalid();
      }
    }
    return value;
  }

  private parseNumber(): number {
    const remaining = this.text.slice(this.index);
    const match = /^-?(?:0|[1-9][0-9]*)/u.exec(remaining);
    if (match === null) this.invalid();
    if (match[0] === "-0") this.invalid();
    this.index += match[0].length;
    const value = Number(match[0]);
    if (!Number.isSafeInteger(value)) this.invalid();
    return value;
  }

  private parseKeyword<T extends boolean | null>(keyword: string, value: T): T {
    if (!this.text.startsWith(keyword, this.index)) this.invalid();
    this.index += keyword.length;
    return value;
  }

  private skipWhitespace(): void {
    while (
      this.text[this.index] === " " ||
      this.text[this.index] === "\t" ||
      this.text[this.index] === "\n" ||
      this.text[this.index] === "\r"
    ) {
      this.index += 1;
    }
  }
}

interface HttpObservation {
  readonly status: number;
  readonly contentType: string;
  readonly body: Buffer;
}

function singleHeader(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  if (Array.isArray(value)) fail("AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID");
  return value;
}

function validateRawHeaders(response: IncomingMessage): void {
  const securitySensitive = new Set([
    "content-type",
    "content-length",
    "transfer-encoding",
    "content-encoding",
    "location",
  ]);
  const seen = new Set<string>();
  if (response.rawHeaders.length % 2 !== 0) {
    fail("AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID");
  }
  for (let index = 0; index < response.rawHeaders.length; index += 2) {
    const name = response.rawHeaders[index]?.toLowerCase();
    if (name === undefined || !/^[!#$%&'*+.^_`|~0-9a-z-]+$/u.test(name)) {
      fail("AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID");
    }
    if (securitySensitive.has(name) && seen.has(name)) {
      fail("AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID");
    }
    seen.add(name);
  }
}

function collectHttp(path: string): Promise<HttpObservation> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timerState: { overall?: NodeJS.Timeout } = {};
    let connectTimer: NodeJS.Timeout | undefined;
    let readTimer: NodeJS.Timeout | undefined;
    const finish = (error?: D1ALoopbackRpcCollectorError, result?: HttpObservation): void => {
      if (settled) return;
      settled = true;
      if (timerState.overall !== undefined) clearTimeout(timerState.overall);
      if (connectTimer !== undefined) clearTimeout(connectTimer);
      if (readTimer !== undefined) clearTimeout(readTimer);
      if (error !== undefined) reject(error);
      else if (result !== undefined) resolve(result);
      else reject(new D1ALoopbackRpcCollectorError("AEN_D1A_RPC_COLLECTOR_TRANSPORT_FAILED"));
    };
    const timeout = (): void => {
      httpRequest.destroy();
      finish(new D1ALoopbackRpcCollectorError("AEN_D1A_RPC_COLLECTOR_TIMEOUT"));
    };
    const resetReadTimer = (): void => {
      if (readTimer !== undefined) clearTimeout(readTimer);
      readTimer = setTimeout(timeout, READ_TIMEOUT_MS);
    };

    const httpRequest = request({
      protocol: "http:",
      hostname: RPC_HOST,
      port: RPC_PORT,
      family: 4,
      method: "GET",
      path,
      agent: false,
      maxHeaderSize: MAX_HEADER_BYTES,
      headers: {
        Accept: "application/json",
        Connection: "close",
        Host: `${RPC_HOST}:${RPC_PORT}`,
      },
    });

    timerState.overall = setTimeout(timeout, OVERALL_TIMEOUT_MS);
    httpRequest.once("socket", (socket) => {
      const verifyPeer = (): void => {
        if (socket.remoteAddress !== RPC_HOST || socket.remotePort !== RPC_PORT) {
          httpRequest.destroy();
          finish(new D1ALoopbackRpcCollectorError("AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID"));
        }
      };
      if (socket.connecting) {
        connectTimer = setTimeout(timeout, CONNECT_TIMEOUT_MS);
        socket.once("connect", () => {
          if (connectTimer !== undefined) clearTimeout(connectTimer);
          verifyPeer();
        });
      } else {
        verifyPeer();
      }
    });
    httpRequest.once("error", () => {
      finish(new D1ALoopbackRpcCollectorError("AEN_D1A_RPC_COLLECTOR_TRANSPORT_FAILED"));
    });
    httpRequest.once("response", (response) => {
      try {
        validateRawHeaders(response);
        const contentType = singleHeader(response.headers, "content-type");
        const contentLength = singleHeader(response.headers, "content-length");
        const transferEncoding = singleHeader(response.headers, "transfer-encoding");
        const contentEncoding = singleHeader(response.headers, "content-encoding");
        const location = singleHeader(response.headers, "location");
        if (
          response.statusCode === undefined ||
          contentType === undefined ||
          contentEncoding !== undefined ||
          location !== undefined ||
          (contentLength !== undefined && transferEncoding !== undefined) ||
          (transferEncoding !== undefined && transferEncoding.toLowerCase() !== "chunked") ||
          (contentLength !== undefined && !/^(?:0|[1-9][0-9]*)$/u.test(contentLength)) ||
          (contentLength !== undefined && Number(contentLength) > MAX_RESPONSE_BYTES)
        ) {
          response.destroy();
          finish(new D1ALoopbackRpcCollectorError("AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID"));
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        let ended = false;
        resetReadTimer();
        response.on("data", (chunk: Buffer | string) => {
          resetReadTimer();
          const bytesChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += bytesChunk.length;
          if (bytes > MAX_RESPONSE_BYTES) {
            response.destroy();
            finish(new D1ALoopbackRpcCollectorError("AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID"));
            return;
          }
          chunks.push(bytesChunk);
        });
        response.once("aborted", () => {
          finish(new D1ALoopbackRpcCollectorError("AEN_D1A_RPC_COLLECTOR_TRANSPORT_FAILED"));
        });
        response.once("error", () => {
          finish(new D1ALoopbackRpcCollectorError("AEN_D1A_RPC_COLLECTOR_TRANSPORT_FAILED"));
        });
        response.once("end", () => {
          ended = true;
          const body = Buffer.concat(chunks, bytes);
          if (
            !response.complete ||
            (contentLength !== undefined && Number(contentLength) !== body.length)
          ) {
            finish(new D1ALoopbackRpcCollectorError("AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID"));
            return;
          }
          finish(undefined, { status: response.statusCode!, contentType, body });
        });
        response.once("close", () => {
          if (!ended) {
            finish(new D1ALoopbackRpcCollectorError("AEN_D1A_RPC_COLLECTOR_TRANSPORT_FAILED"));
          }
        });
      } catch (error) {
        response.destroy();
        finish(
          error instanceof D1ALoopbackRpcCollectorError
            ? error
            : new D1ALoopbackRpcCollectorError("AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID"),
        );
      }
    });
    httpRequest.end();
  });
}

async function collectJson(path: string, expectedStatus: number): Promise<unknown> {
  const observation = await collectHttp(path);
  if (observation.status !== expectedStatus || observation.contentType !== "application/json") {
    fail("AEN_D1A_RPC_COLLECTOR_HTTP_PROTOCOL_INVALID");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(observation.body);
  } catch {
    fail("AEN_D1A_RPC_COLLECTOR_JSON_INVALID");
  }
  return new ClosedJsonParser(text).parse();
}

async function assertAbsentRoute(name: string): Promise<void> {
  const observation = await collectHttp(`/${name}`);
  if (
    observation.status !== 404 ||
    observation.contentType !== "text/plain; charset=utf-8" ||
    !observation.body.equals(Buffer.from("404 page not found\n", "utf8"))
  ) {
    fail("AEN_D1A_RPC_COLLECTOR_ROUTE_BEHAVIOR_FAILED");
  }
}

function parseHeight(value: string): number {
  const height = Number(value);
  if (!Number.isSafeInteger(height) || height <= 0) fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
  return height;
}

function lowerHex(value: string): string {
  return value.toLowerCase();
}

async function checkpointFromMeta(
  meta: z.infer<typeof blockMetaSchema>,
): Promise<D1AFinalizedCheckpoint> {
  const height = parseHeight(meta.header.height);
  const blockResults = blockResultsEnvelopeSchema.safeParse(
    await collectJson(`/block_results?height=${height}`, 200),
  );
  if (!blockResults.success || parseHeight(blockResults.data.result.height) !== height) {
    fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
  }
  return Object.freeze({
    height,
    blockHashSha256: lowerHex(meta.block_id.hash),
    appHashSha256: lowerHex(blockResults.data.result.app_hash),
  });
}

async function latestFinalizedMeta(): Promise<z.infer<typeof blockMetaSchema>> {
  const blockchainResult = blockchainEnvelopeSchema.safeParse(
    await collectJson("/blockchain?minHeight=0&maxHeight=0", 200),
  );
  if (!blockchainResult.success) fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
  const { last_height: lastHeightText, block_metas: metas } = blockchainResult.data.result;
  const lastHeight = parseHeight(lastHeightText);
  const heights = metas.map((meta) => parseHeight(meta.header.height));
  const descending = heights.every(
    (height, index) => index === 0 || height === (heights[index - 1] ?? 0) - 1,
  );
  if (heights[0] !== lastHeight || !descending || metas.some((meta) => meta.num_txs !== "0")) {
    fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
  }
  return metas[0]!;
}

async function finalizedPairAfter(
  first: D1AFinalizedCheckpoint,
): Promise<readonly [D1AFinalizedCheckpoint, D1AFinalizedCheckpoint]> {
  const deadline = Date.now() + FINALITY_PROGRESS_TIMEOUT_MS;
  let latest = parseHeight((await latestFinalizedMeta()).header.height);
  while (latest <= first.height && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, FINALITY_PROGRESS_POLL_MS));
    latest = parseHeight((await latestFinalizedMeta()).header.height);
  }
  if (latest <= first.height) fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");

  const nextHeight = first.height + 1;
  const range = blockchainEnvelopeSchema.safeParse(
    await collectJson(`/blockchain?minHeight=${first.height}&maxHeight=${nextHeight}`, 200),
  );
  if (!range.success) fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
  const metas = [...range.data.result.block_metas].sort(
    (left, right) => parseHeight(left.header.height) - parseHeight(right.header.height),
  );
  if (
    metas.length !== 2 ||
    parseHeight(metas[0]!.header.height) !== first.height ||
    parseHeight(metas[1]!.header.height) !== nextHeight ||
    metas.some((meta) => meta.num_txs !== "0")
  ) {
    fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
  }
  const observedFirst = await checkpointFromMeta(metas[0]!);
  const observedLast = await checkpointFromMeta(metas[1]!);
  if (
    observedFirst.blockHashSha256 !== first.blockHashSha256 ||
    observedFirst.appHashSha256 !== first.appHashSha256
  ) {
    fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
  }
  return Object.freeze([observedFirst, observedLast]);
}

function finalizedReceipt(
  runtimeBinding: RuntimeBinding,
  processIdentity: ProcessIdentity,
  runtimeBindingSha256: string,
  checkpoints: readonly [D1AFinalizedCheckpoint, D1AFinalizedCheckpoint],
): D1ALoopbackFinalityReceipt {
  const [first, last] = checkpoints;
  if (
    last.height !== first.height + 1 ||
    last.blockHashSha256 === first.blockHashSha256 ||
    last.appHashSha256 === first.appHashSha256
  ) {
    fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
  }
  const body = {
    schemaVersion: 1 as const,
    kind: "agng.aen.d1a.strict-loopback-finality-receipt.v1" as const,
    evidenceClass: "ACTUAL_FIXED_LOOPBACK_FINALIZED_EMPTY_BLOCK_READBACK" as const,
    runtimeBinding,
    runtimeBindingSha256,
    processIdentity,
    endpoint: { scheme: "http" as const, host: RPC_HOST, port: RPC_PORT },
    sourceRoutes: ["blockchain", "block_results"] as const,
    first,
    last,
    checkpoints,
    consecutiveFinalizedBlocks: 2,
    allObservedBlocksEmptyOrSystemOnly: true as const,
    observedUserTransactionCount: 0 as const,
    rawResponseRetained: false as const,
    transactionAuthority: "DISABLED" as const,
    publicNetworkAuthority: "NONE" as const,
    providerAuthority: "NONE" as const,
    realValueAuthority: "NONE" as const,
  };
  return deepFreeze({
    ...body,
    receiptSha256: digest(FINALITY_RECEIPT_DOMAIN, body),
  });
}

async function collectFinality(
  runtimeBinding: RuntimeBinding,
  processIdentity: ProcessIdentity,
  runtimeBindingSha256: string,
): Promise<D1ALoopbackFinalityReceipt> {
  const blockchainResult = blockchainEnvelopeSchema.safeParse(
    await collectJson("/blockchain?minHeight=0&maxHeight=0", 200),
  );
  if (!blockchainResult.success) fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
  const { last_height: lastHeightText, block_metas: metas } = blockchainResult.data.result;
  const lastHeight = parseHeight(lastHeightText);
  const heights = metas.map((meta) => parseHeight(meta.header.height));
  const descending = heights.every(
    (height, index) => index === 0 || height === (heights[index - 1] ?? 0) - 1,
  );
  if (heights[0] !== lastHeight || !descending || metas.some((meta) => meta.num_txs !== "0")) {
    fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
  }
  const selected = metas.slice(0, 2).reverse();
  const checkpoints: D1AFinalizedCheckpoint[] = [];
  for (const meta of selected) {
    checkpoints.push(await checkpointFromMeta(meta));
  }
  const first = checkpoints[0];
  const last = checkpoints[1];
  if (first === undefined || last === undefined) fail("AEN_D1A_RPC_COLLECTOR_FINALITY_FAILED");
  return finalizedReceipt(runtimeBinding, processIdentity, runtimeBindingSha256, [first, last]);
}

function requestProbeSha256(name: string, path: string): string {
  return sha256(`${PROBE_DOMAIN}${canonicalJson({ method: "GET", name, path })}`);
}

async function assertNopMempoolRoute(
  name: "broadcast_tx_commit" | "broadcast_tx_sync" | "broadcast_tx_async",
  expectedData: string,
): Promise<string> {
  const path = `/${name}?tx=0x00`;
  const result = rpcErrorEnvelopeSchema.safeParse(await collectJson(path, 500));
  if (!result.success || result.data.error.data !== expectedData) {
    fail("AEN_D1A_RPC_COLLECTOR_ROUTE_BEHAVIOR_FAILED");
  }
  return requestProbeSha256(name, path);
}

async function collectRoutes(
  runtimeBinding: RuntimeBinding,
  processIdentity: ProcessIdentity,
  runtimeBindingSha256: string,
  observedAtFinalizedHeight: number,
): Promise<D1ALoopbackRouteProbeReceipt> {
  const checkPath = "/check_tx?tx=0x00";
  const checkTx = checkTxEnvelopeSchema.safeParse(await collectJson(checkPath, 200));
  if (!checkTx.success) fail("AEN_D1A_RPC_COLLECTOR_ROUTE_BEHAVIOR_FAILED");

  const commitProbe = await assertNopMempoolRoute(
    "broadcast_tx_commit",
    "error on broadcastTxCommit: not allowed with `nop` mempool",
  );
  const syncProbe = await assertNopMempoolRoute(
    "broadcast_tx_sync",
    "not allowed with `nop` mempool",
  );
  const asyncProbe = await assertNopMempoolRoute(
    "broadcast_tx_async",
    "not allowed with `nop` mempool",
  );

  const evidencePath = "/broadcast_evidence";
  const evidence = rpcErrorEnvelopeSchema.safeParse(await collectJson(evidencePath, 500));
  if (!evidence.success || evidence.data.error.data !== "no evidence was provided") {
    fail("AEN_D1A_RPC_COLLECTOR_ROUTE_BEHAVIOR_FAILED");
  }

  for (const route of AEN_A2_ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES) {
    await assertAbsentRoute(route);
  }

  const body = {
    schemaVersion: 1 as const,
    kind: "agng.aen.d1a.strict-loopback-rpc-route-receipt.v1" as const,
    evidenceClass: "ACTUAL_FIXED_LOOPBACK_COMETBFT_V1_0_1_RPC_OBSERVATION" as const,
    runtimeBinding,
    runtimeBindingSha256,
    processIdentity,
    endpoint: { scheme: "http" as const, host: RPC_HOST, port: RPC_PORT },
    transportPolicy: "DIRECT_NUMERIC_IPV4_NO_PROXY_NO_REDIRECT_FIXED_ROUTES_BOUNDED" as const,
    observedAtFinalizedHeight,
    rpcRouteFingerprintSha256: AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256,
    transactionRoutes: [
      {
        name: "check_tx" as const,
        method: "GET" as const,
        classification: "TRANSACTION_INGRESS_REJECTED_BY_APPLICATION" as const,
        probeResult: "TRANSACTION_REJECTED" as const,
        httpStatus: 200 as const,
        requestProbeSha256: requestProbeSha256("check_tx", checkPath),
      },
      {
        name: "broadcast_tx_commit" as const,
        method: "GET" as const,
        classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL" as const,
        probeResult: "TRANSACTION_REJECTED" as const,
        httpStatus: 500 as const,
        requestProbeSha256: commitProbe,
      },
      {
        name: "broadcast_tx_sync" as const,
        method: "GET" as const,
        classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL" as const,
        probeResult: "TRANSACTION_REJECTED" as const,
        httpStatus: 500 as const,
        requestProbeSha256: syncProbe,
      },
      {
        name: "broadcast_tx_async" as const,
        method: "GET" as const,
        classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL" as const,
        probeResult: "TRANSACTION_REJECTED" as const,
        httpStatus: 500 as const,
        requestProbeSha256: asyncProbe,
      },
    ] as const,
    broadcastEvidence: {
      name: "broadcast_evidence" as const,
      method: "GET" as const,
      classification: "CONSENSUS_EVIDENCE_INGRESS_PRESENT_NON_TRANSACTION" as const,
      probeResult: "PRESENT_NON_TRANSACTION_CONSENSUS_EVIDENCE" as const,
      httpStatus: 500 as const,
      requestProbeSha256: requestProbeSha256("broadcast_evidence", evidencePath),
    },
    absentUnsafeOrAdminRoutes: AEN_A2_ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES,
    rawResponseRetained: false as const,
    transactionAuthority: "DISABLED" as const,
    publicNetworkAuthority: "NONE" as const,
    providerAuthority: "NONE" as const,
    realValueAuthority: "NONE" as const,
  };
  return deepFreeze({ ...body, receiptSha256: digest(ROUTE_RECEIPT_DOMAIN, body) });
}

/**
 * Collects bounded, sanitized, nonauthorizing evidence from the one fixed D1A
 * CometBFT loopback RPC endpoint. Callers cannot supply transport, URL, route,
 * header, parser, callback, or fetch behavior. This module does not activate a
 * node and cannot prove that the expected process owns the listener; later
 * controller wiring must bracket it with the native exact-process listener
 * inventory and process-identity gates.
 */
export async function collectD1ALoopbackRpcEvidence(
  input: CollectD1ALoopbackRpcEvidenceInput,
): Promise<D1ALoopbackRpcEvidence> {
  const { runtimeBinding, processIdentity, runtimeBindingSha256 } = prepareCollectorInput(input);
  const finality = await collectFinality(runtimeBinding, processIdentity, runtimeBindingSha256);
  const routeProbe = await collectRoutes(
    runtimeBinding,
    processIdentity,
    runtimeBindingSha256,
    finality.last.height,
  );
  return deepFreeze({ routeProbe, finality });
}

/** @internal First fixed RPC observation for the controller-owned ordered live session. */
export async function collectD1ALoopbackFinalizedHead(
  input: CollectD1ALoopbackRpcEvidenceInput,
): Promise<D1AFinalizedCheckpoint> {
  prepareCollectorInput(input);
  return checkpointFromMeta(await latestFinalizedMeta());
}

/**
 * @internal Completes the fixed route/finality observation only after the
 * separately observed baseline has advanced by exactly one finalized block.
 * No URL, transport, poll interval, callback, or parser is caller-selectable.
 */
export async function collectD1ALoopbackRpcEvidenceAfter(
  input: CollectD1ALoopbackRpcEvidenceInput,
  baseline: D1AFinalizedCheckpoint,
): Promise<D1ALoopbackRpcEvidence> {
  if (
    !Number.isSafeInteger(baseline.height) ||
    baseline.height <= 0 ||
    !sha256Schema.safeParse(baseline.blockHashSha256).success ||
    !sha256Schema.safeParse(baseline.appHashSha256).success
  ) {
    fail("AEN_D1A_RPC_COLLECTOR_INPUT_INVALID");
  }
  const { runtimeBinding, processIdentity, runtimeBindingSha256 } = prepareCollectorInput(input);
  const pair = await finalizedPairAfter(Object.freeze({ ...baseline }));
  const finality = finalizedReceipt(runtimeBinding, processIdentity, runtimeBindingSha256, pair);
  const routeProbe = await collectRoutes(
    runtimeBinding,
    processIdentity,
    runtimeBindingSha256,
    finality.last.height,
  );
  return deepFreeze({ routeProbe, finality });
}

export const D1A_LOOPBACK_RPC_COLLECTOR_FIXED_CONTRACT = deepFreeze({
  origin: RPC_ORIGIN,
  host: RPC_HOST,
  port: RPC_PORT,
  cometbftVersion: "v1.0.1" as const,
  routeFingerprintSha256: AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256,
  absentUnsafeOrAdminRoutes: AEN_A2_ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES,
  maxResponseBytes: MAX_RESPONSE_BYTES,
  maxHeaderBytes: MAX_HEADER_BYTES,
  connectTimeoutMs: CONNECT_TIMEOUT_MS,
  readTimeoutMs: READ_TIMEOUT_MS,
  overallTimeoutMs: OVERALL_TIMEOUT_MS,
  finalityProgressTimeoutMs: FINALITY_PROGRESS_TIMEOUT_MS,
  redirects: "DISABLED" as const,
  proxyEnvironment: "IGNORED_BY_DIRECT_NODE_HTTP_TRANSPORT" as const,
  transactionAuthority: "DISABLED" as const,
  publicNetworkAuthority: "NONE" as const,
  providerAuthority: "NONE" as const,
  realValueAuthority: "NONE" as const,
});
