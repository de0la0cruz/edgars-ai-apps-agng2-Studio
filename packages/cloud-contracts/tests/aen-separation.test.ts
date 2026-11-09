import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { BridgeOperationEnvelopeSchema, CLOUD_PROTOCOL_VERSION } from "../src/index.js";

const deviceId = "9f9467d1-7236-44f0-9f4c-fb3f4fc890e0";
const operationId = "37958a5c-67a0-45d9-9156-465bf28a0990";

const heartbeat = {
  protocolVersion: CLOUD_PROTOCOL_VERSION,
  operation: "heartbeat",
  deviceId,
  operationId,
  idempotencyKey: "aen-separation-heartbeat-0001",
  buildIdentity: "agng-contract-build-0001",
  availability: "online",
  capacity: "available",
  queueSummary: { queued: 0, leased: 0, running: 0, deliveryPending: 0 },
  heartbeatAt: "2026-07-20T12:00:00.000Z",
} as const;

const ownerExport = {
  protocolVersion: CLOUD_PROTOCOL_VERSION,
  operation: "execute_owner_command",
  deviceId,
  operationId,
  idempotencyKey: "aen-separation-owner-command-0001",
  command: {
    commandVersion: "agng-owner-command-v1",
    commandId: "123e4567-e89b-42d3-a456-426614174003",
    commandKind: "export_member_data",
    idempotencyKey: "aen-separation-export-0001",
    commandSha256: "1".repeat(64),
    actorEvidenceSha256: "2".repeat(64),
    expectedBeforeSha256: "3".repeat(64),
    intendedAfterSha256: "4".repeat(64),
    reasonCode: "owner_requested_export",
    issuedAt: "2026-07-20T12:00:00.000Z",
    memberId: "123e4567-e89b-42d3-a456-426614174004",
    expectedRowVersion: 2,
    exportFormat: "agng-member-export-v1",
  },
} as const;

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`cloud source contains a symbolic link: ${target}`);
    if (entry.isDirectory()) files.push(...(await sourceFiles(target)));
    if (entry.isFile() && /\.(?:[cm]?js|tsx?|json|toml|ya?ml)$/u.test(entry.name)) {
      files.push(target);
    }
  }
  return files.sort();
}

describe("cloud bridge / AEN authority separation", () => {
  it("rejects AEN RPC, transaction, wallet, and signer fields even when nested", () => {
    expect(BridgeOperationEnvelopeSchema.safeParse(heartbeat).success).toBe(true);
    for (const nested of [
      { aenRpcEndpoint: "http://127.0.0.1:27657" },
      { aenP2pEndpoint: "tcp://127.0.0.1:27656" },
      { aenChainId: "agng-aen-devnet-1" },
      { transactionBody: "signed-aen-transaction" },
      { walletIdentifier: "agng1test" },
      { signerCommand: "sign-and-broadcast" },
    ]) {
      expect(
        BridgeOperationEnvelopeSchema.safeParse({
          ...heartbeat,
          queueSummary: { ...heartbeat.queueSummary, ...nested },
        }).success,
      ).toBe(false);
    }
    expect(
      BridgeOperationEnvelopeSchema.safeParse({
        ...ownerExport,
        command: { ...ownerExport.command, signerCommand: "sign-and-broadcast" },
      }).success,
    ).toBe(false);
  });

  it("rejects blockchain method names as bridge operations", () => {
    for (const operation of [
      "broadcast_tx_sync",
      "broadcast_tx_commit",
      "eth_sendRawTransaction",
      "aen_sign_transaction",
    ]) {
      expect(BridgeOperationEnvelopeSchema.safeParse({ ...heartbeat, operation }).success).toBe(
        false,
      );
    }
  });

  it("keeps every cloud runtime/deploy source free of AEN endpoint and transaction bindings", async () => {
    const applicationRoot = path.resolve(import.meta.dirname, "../../..");
    const roots = [
      path.join(applicationRoot, "apps/cloud-bridge/src"),
      path.join(applicationRoot, "apps/cloud-web/app"),
      path.join(applicationRoot, "apps/cloud-web/components"),
      path.join(applicationRoot, "apps/cloud-web/lib"),
      path.join(applicationRoot, "apps/cloud-web/netlify"),
      path.join(applicationRoot, "apps/cloud-web/scripts"),
    ];
    const explicitFiles = [
      path.join(applicationRoot, "apps/cloud-bridge/package.json"),
      path.join(applicationRoot, "apps/cloud-web/next.config.ts"),
      path.join(applicationRoot, "apps/cloud-web/package.json"),
      path.join(applicationRoot, "netlify.deletion-storage.toml"),
      path.join(applicationRoot, "netlify.device.toml"),
      path.join(applicationRoot, "netlify.retention.toml"),
      path.join(applicationRoot, "netlify.toml"),
    ];
    const forbidden = [
      /AGNG_AEN_/u,
      /agng-aen-devnet-1/u,
      /(?:^|\D)27?65[67](?:\D|$)/u,
      /broadcast_tx_(?:async|sync|commit)/u,
      /eth_sendRawTransaction/u,
    ];
    const filenames = [
      ...(await Promise.all(roots.map((root) => sourceFiles(root)))).flat(),
      ...explicitFiles,
    ].sort();
    expect(new Set(filenames).size).toBe(filenames.length);
    for (const filename of filenames) {
      const source = await readFile(filename, "utf8");
      for (const pattern of forbidden) {
        expect(
          source,
          `${path.relative(applicationRoot, filename)} contains ${pattern}`,
        ).not.toMatch(pattern);
      }
    }
  });
});
