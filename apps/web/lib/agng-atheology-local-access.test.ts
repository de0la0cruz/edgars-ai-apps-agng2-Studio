import { chmod, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AtheologyDurableQuota,
  assertAtheologyLocalRequest,
  issueAtheologyLocalSession,
  provisionAtheologyLocalAccess,
  verifyAtheologyLocalSession,
} from "./agng-atheology-local-access";

const directories: string[] = [];
async function privateTestDirectory() {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "atheology-local-test-")));
  directories.push(directory);
  await chmod(directory, 0o700);
  return directory;
}
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("Atheology local Owner capability", () => {
  it("issues run-scoped sessions and rejects tampering, wrong secrets and expiry", async () => {
    const directory = await privateTestDirectory();
    const provision = await provisionAtheologyLocalAccess(directory);
    expect(Object.keys(provision).sort()).toEqual(["capabilityFile", "principal"]);
    const { capability } = JSON.parse(await readFile(provision.capabilityFile, "utf8")) as {
      capability: string;
    };
    const now = Date.UTC(2026, 9, 16);
    await expect(issueAtheologyLocalSession("wrong-secret", directory, now)).rejects.toThrow(
      "did not match",
    );
    const session = await issueAtheologyLocalSession(capability, directory, now);
    await expect(verifyAtheologyLocalSession(session, directory, now)).resolves.toMatchObject({
      tenantId: "atheology-local-owner",
      mock: false,
    });
    await expect(verifyAtheologyLocalSession(`${session}x`, directory, now)).rejects.toThrow(
      "invalid",
    );
    await expect(
      verifyAtheologyLocalSession(session, directory, now + 8 * 60 * 60 * 1_000),
    ).rejects.toThrow("expired");
  });
  it("rejects nonprivate credential permissions", async () => {
    const directory = await privateTestDirectory();
    const { capabilityFile } = await provisionAtheologyLocalAccess(directory);
    await chmod(capabilityFile, 0o644);
    await expect(provisionAtheologyLocalAccess(directory)).rejects.toThrow("permissions");
  });
  it("requires opt-in, exact loopback host and exact mutation origin", () => {
    const make = (origin: string, host = "127.0.0.1:3210") =>
      new NextRequest("http://127.0.0.1:3210/api/owner-console/atheology", {
        method: "POST",
        headers: { host, origin },
      });
    vi.stubEnv("AGNG_ATHEOLOGY_LOCAL_OWNER", "false");
    expect(() => assertAtheologyLocalRequest(make("http://127.0.0.1:3210"), true)).toThrow(
      "disabled",
    );
    vi.stubEnv("AGNG_ATHEOLOGY_LOCAL_OWNER", "true");
    expect(() => assertAtheologyLocalRequest(make("http://127.0.0.1:3210"), true)).not.toThrow();
    expect(() => assertAtheologyLocalRequest(make("https://attacker.example"), true)).toThrow(
      "origin",
    );
    expect(() =>
      assertAtheologyLocalRequest(make("http://127.0.0.1:3210", "attacker.example"), true),
    ).toThrow("loopback");
  });
});

describe("Atheology durable bounded expenditure", () => {
  it("keeps one active call across instances and rejects replay after restart", async () => {
    const directory = await privateTestDirectory();
    const first = new AtheologyDurableQuota(directory);
    const restarted = new AtheologyDurableQuota(directory);
    const release = await first.reserve("actor", "session", "request-one");
    await expect(restarted.reserve("actor", "session", "request-two")).rejects.toThrow("active");
    await release();
    await expect(restarted.reserve("actor", "session", "request-one")).rejects.toThrow(
      "already attempted",
    );
    await expect(restarted.status("actor", "session")).resolves.toMatchObject({
      requestsRemaining: 5,
      active: false,
    });
  });
  it("persists six/day and the cumulative one-dollar reservation ceiling", async () => {
    const directory = await privateTestDirectory();
    let now = Date.UTC(2026, 9, 16, 10);
    for (let i = 0; i < 6; i++) {
      const release = await new AtheologyDurableQuota(directory, () => now).reserve(
        "actor",
        `session-${i}`,
        `request-${i}`,
      );
      await release();
    }
    await expect(
      new AtheologyDurableQuota(directory, () => now).reserve(
        "actor",
        "fresh-session",
        "request-six",
      ),
    ).rejects.toThrow("allowance");
    now += 24 * 60 * 60 * 1_000;
    for (let i = 6; i < 10; i++) {
      const release = await new AtheologyDurableQuota(directory, () => now).reserve(
        "actor",
        "day-two-session",
        `request-${i}`,
      );
      await release();
    }
    await expect(
      new AtheologyDurableQuota(directory, () => now).reserve(
        "different-actor",
        "another-session",
        "request-eleven",
      ),
    ).rejects.toThrow("allowance");
    const state = JSON.parse(await readFile(path.join(directory, "QUOTA.json"), "utf8")) as {
      reservedCents: number;
      attempts: Record<string, unknown>[];
    };
    expect(state.reservedCents).toBe(100);
    expect(state.attempts).toHaveLength(10);
    expect(JSON.stringify(state)).not.toContain('"actor"');
    expect(Object.keys(state.attempts[0]!).sort()).toEqual([
      "actorHash",
      "at",
      "day",
      "requestHash",
      "sessionHash",
    ]);
  });
  it("retains a failed or cancelled attempt's reserved amount", async () => {
    const directory = await privateTestDirectory();
    const quota = new AtheologyDurableQuota(directory);
    const release = await quota.reserve("actor", "session", "cancelled-request");
    await release();
    const state = JSON.parse(await readFile(path.join(directory, "QUOTA.json"), "utf8"));
    expect(state.reservedCents).toBe(10);
    await expect(
      new AtheologyDurableQuota(directory).status("actor", "session"),
    ).resolves.toMatchObject({ requestsRemaining: 5 });
  });
});
