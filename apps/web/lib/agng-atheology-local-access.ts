import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { AtheologyError } from "./agng-atheology-server";

export const ATHEOLOGY_LOCAL_ORIGIN = "http://127.0.0.1:3210";
export const ATHEOLOGY_LOCAL_PRINCIPAL = "atheology-local-owner";
export const ATHEOLOGY_LOCAL_COOKIE = "agng_atheology_owner";
const RUN_ID = "agng-atheology-run8-20261016T163500Z";
const SESSION_MS = 8 * 60 * 60 * 1_000;
const reservedCentsPerAttempt = 10;
const totalBudgetCents = 100;
export function atheologyLocalStateDirectory(): string {
  return path.join(os.homedir(), ".agng-local", "atheology");
}
export function atheologyLocalMode(): boolean {
  return process.env.AGNG_ATHEOLOGY_LOCAL_OWNER === "true";
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function privateDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (
    info.isSymbolicLink() ||
    !info.isDirectory() ||
    (info.mode & 0o077) !== 0 ||
    (process.getuid && info.uid !== process.getuid())
  )
    throw new AtheologyError(503, "Local owner storage must be an owner-only directory.");
  if ((await realpath(directory)) !== directory)
    throw new AtheologyError(503, "Local owner storage cannot traverse a symlink.");
}

async function readPrivateFile(filename: string): Promise<string> {
  const info = await lstat(filename);
  if (
    !info.isFile() ||
    info.isSymbolicLink() ||
    (info.mode & 0o077) !== 0 ||
    info.size > 500_000 ||
    (process.getuid && info.uid !== process.getuid())
  )
    throw new AtheologyError(503, "Local owner state has invalid permissions or shape.");
  return readFile(filename, "utf8");
}

/** Explicit local setup; returns only a path, never the secret. */
export async function provisionAtheologyLocalAccess(
  directory = atheologyLocalStateDirectory(),
): Promise<{ capabilityFile: string; principal: string }> {
  await privateDirectory(directory);
  const capabilityFile = path.join(directory, "OWNER_CAPABILITY.json");
  try {
    await writeFile(
      capabilityFile,
      `${JSON.stringify({ schema: "agng-atheology-local-owner-v1", runId: RUN_ID, capability: randomBytes(32).toString("base64url") })}\n`,
      { flag: "wx", mode: 0o600 },
    );
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
  await readCapability(directory);
  return { capabilityFile, principal: ATHEOLOGY_LOCAL_PRINCIPAL };
}

async function readCapability(directory: string): Promise<string> {
  await privateDirectory(directory);
  const value = z
    .object({
      schema: z.literal("agng-atheology-local-owner-v1"),
      runId: z.literal(RUN_ID),
      capability: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
    })
    .parse(JSON.parse(await readPrivateFile(path.join(directory, "OWNER_CAPABILITY.json"))));
  return value.capability;
}

export function assertAtheologyLocalRequest(request: NextRequest, mutation = false): void {
  if (!atheologyLocalMode()) throw new AtheologyError(404, "Local owner access is disabled.");
  const forwardedHost = request.headers.get("x-forwarded-host");
  // NextURL normalizes 127.0.0.1 to localhost; the raw Host and mutation Origin
  // still require the one exact externally reachable loopback authority.
  const normalizedOriginAllowed = [ATHEOLOGY_LOCAL_ORIGIN, "http://localhost:3210"].includes(
    request.nextUrl.origin,
  );
  if (
    !normalizedOriginAllowed ||
    request.headers.get("host") !== "127.0.0.1:3210" ||
    (forwardedHost !== null && forwardedHost !== "127.0.0.1:3210")
  )
    throw new AtheologyError(403, "Local owner access requires the dedicated loopback origin.");
  if (mutation && request.headers.get("origin") !== ATHEOLOGY_LOCAL_ORIGIN)
    throw new AtheologyError(403, "Local owner origin validation failed.");
}

export async function issueAtheologyLocalSession(
  candidate: string,
  directory = atheologyLocalStateDirectory(),
  now = Date.now(),
): Promise<string> {
  const capability = await readCapability(directory);
  if (!safeEqual(candidate, capability))
    throw new AtheologyError(401, "The local owner capability did not match.");
  const body = Buffer.from(
    JSON.stringify({ runId: RUN_ID, sessionId: randomUUID(), expiresAt: now + SESSION_MS }),
  ).toString("base64url");
  return `${body}.${createHmac("sha256", capability).update(body).digest("base64url")}`;
}

export async function verifyAtheologyLocalSession(
  cookie: string | undefined,
  directory = atheologyLocalStateDirectory(),
  now = Date.now(),
): Promise<{ tenantId: string; userId: string; sessionId: string; mock: false }> {
  if (!cookie || cookie.length > 1_000)
    throw new AtheologyError(401, "Unlock the local Owner reading room.");
  const [body, signature, extra] = cookie.split(".");
  if (!body || !signature || extra)
    throw new AtheologyError(401, "The local Owner session is invalid.");
  const expected = createHmac("sha256", await readCapability(directory))
    .update(body)
    .digest("base64url");
  if (!safeEqual(signature, expected))
    throw new AtheologyError(401, "The local Owner session is invalid.");
  const session = z
    .object({ runId: z.literal(RUN_ID), sessionId: z.string().uuid(), expiresAt: z.number().int() })
    .parse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
  if (session.expiresAt <= now || session.expiresAt > now + SESSION_MS)
    throw new AtheologyError(401, "The local Owner session expired.");
  return {
    tenantId: ATHEOLOGY_LOCAL_PRINCIPAL,
    userId: ATHEOLOGY_LOCAL_PRINCIPAL,
    sessionId: session.sessionId,
    mock: false,
  };
}

const quotaSchema = z.object({
  schema: z.literal("agng-atheology-quota-v1"),
  reservedCents: z.number().int().min(0).max(totalBudgetCents),
  attempts: z
    .array(
      z.object({
        actorHash: z.string(),
        sessionHash: z.string(),
        requestHash: z.string(),
        at: z.number().int(),
        day: z.string(),
      }),
    )
    .max(10),
});

/** Local, single-server budget journal. Only hashes/timestamps/counters are persisted. */
export class AtheologyDurableQuota {
  constructor(
    private readonly directory = atheologyLocalStateDirectory(),
    private readonly now: () => number = Date.now,
  ) {}
  private hash(value: string): string {
    return createHash("sha256").update(value).digest("hex");
  }
  private async state() {
    await privateDirectory(this.directory);
    try {
      return quotaSchema.parse(
        JSON.parse(await readPrivateFile(path.join(this.directory, "QUOTA.json"))),
      );
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        return { schema: "agng-atheology-quota-v1" as const, reservedCents: 0, attempts: [] };
      throw error;
    }
  }
  async status(actor: string, session: string) {
    const state = await this.state();
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const actorHash = this.hash(actor);
    const sessionHash = this.hash(session);
    const dailyCount = state.attempts.filter(
      (attempt) => attempt.actorHash === actorHash && attempt.day === day,
    ).length;
    const sessionCount = state.attempts.filter(
      (attempt) => attempt.sessionHash === sessionHash,
    ).length;
    let active = false;
    try {
      await lstat(path.join(this.directory, "ACTIVE.json"));
      active = true;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    return {
      requestsRemaining: Math.max(
        0,
        Math.min(
          6 - Math.max(dailyCount, sessionCount),
          Math.floor((totalBudgetCents - state.reservedCents) / reservedCentsPerAttempt),
        ),
      ),
      active,
    };
  }
  async reserve(actor: string, session: string, requestId: string): Promise<() => Promise<void>> {
    await privateDirectory(this.directory);
    const lockPath = path.join(this.directory, "ACTIVE.json");
    const nonce = randomUUID();
    let lock;
    try {
      lock = await open(lockPath, "wx", 0o600);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EEXIST")
        throw new AtheologyError(
          409,
          "A generation is active or its interrupted outcome needs reconciliation. No replay was attempted.",
        );
      throw error;
    }
    await lock.writeFile(JSON.stringify({ nonce, pid: process.pid, startedAt: this.now() }));
    await lock.sync();
    await lock.close();
    const release = async () => {
      const value = JSON.parse(await readPrivateFile(lockPath)) as { nonce?: string };
      if (value.nonce === nonce) await unlink(lockPath);
    };
    try {
      const state = await this.state();
      const requestHash = this.hash(`${actor}:${requestId}`);
      if (state.attempts.some((attempt) => attempt.requestHash === requestHash))
        throw new AtheologyError(
          409,
          "This request was already attempted. Its outcome will not be replayed automatically.",
        );
      const status = await this.status(actor, session);
      if (status.requestsRemaining <= 0)
        throw new AtheologyError(
          429,
          "The session, daily or total generation allowance is exhausted.",
        );
      state.reservedCents += reservedCentsPerAttempt;
      state.attempts.push({
        actorHash: this.hash(actor),
        sessionHash: this.hash(session),
        requestHash,
        at: this.now(),
        day: new Date(this.now()).toISOString().slice(0, 10),
      });
      const temporary = path.join(this.directory, `QUOTA.${nonce}.tmp`);
      const file = await open(temporary, "wx", 0o600);
      try {
        await file.writeFile(`${JSON.stringify(state)}\n`);
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, path.join(this.directory, "QUOTA.json"));
      const directoryHandle = await open(this.directory, "r");
      try {
        await directoryHandle.sync();
      } finally {
        await directoryHandle.close();
      }
      return release;
    } catch (error) {
      await release();
      throw error;
    }
  }
}
export const atheologyDurableQuota = new AtheologyDurableQuota();
