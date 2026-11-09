import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import type * as ChildProcessTypes from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTransportRecoveryCli } from "./cerg-transport-recovery-cli";

vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof ChildProcessTypes>()),
  spawn: vi.fn(),
}));
let child: EventEmitter & {
  stdout: PassThrough;
  stderr: PassThrough;
  pid: number;
  kill: ReturnType<typeof vi.fn>;
};
const id = `transport-${"a".repeat(32)}`;
beforeEach(() => {
  child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    pid: 123456,
    kill: vi.fn(),
  });
  vi.mocked(spawn).mockReturnValue(child as never);
});
afterEach(() => vi.useRealTimers());

describe("isolated recovery transport", () => {
  it("uses only the fixed recovery executable with a scrubbed environment and no shell", async () => {
    const args = ["run", "--recovery-id", id, "--contract-sha256", "b".repeat(64)];
    const pending = createTransportRecoveryCli("/synthetic/studio")(args);
    child.stdout.write('{"terminal":"CERG_TRANSPORT_RECOVERY_HOLD"}\n');
    child.emit("close", 2, null);
    expect((await pending).outputValid).toBe(true);
    expect(spawn).toHaveBeenLastCalledWith(
      "/synthetic/studio/bin/cerg-recover-transport-v1",
      args,
      expect.objectContaining({ shell: false, cwd: "/synthetic/studio" }),
    );
    expect(vi.mocked(spawn).mock.calls[0]?.[2]?.env).not.toHaveProperty("ANTHROPIC_API_KEY");
  });
  it("projects only exact child progress and never treats inherited stages as freshly executed", async () => {
    const onEvent = vi.fn();
    const pending = createTransportRecoveryCli("/synthetic/studio")(["run", "--recovery-id", id], {
      onEvent,
    });
    child.stderr.write(
      JSON.stringify({
        event: "stage_started",
        stage: "audit",
        run_id: id,
        recovery_id: id,
        private: "NEVER_RETURN",
      }) + "\n",
    );
    child.stderr.write(
      JSON.stringify({ event: "stage_complete", stage: "freeze", run_id: id, recovery_id: id }) +
        "\n",
    );
    child.stderr.write(
      JSON.stringify({
        event: "stage_started",
        stage: "register",
        run_id: id,
        recovery_id: "other",
      }) + "\n",
    );
    child.stdout.write('{"terminal":"CERG_TRANSPORT_RECOVERY_HOLD"}\n');
    child.emit("close", 2, null);
    expect((await pending).outputValid).toBe(false);
    expect(onEvent.mock.calls).toEqual([[{ event: "stage_started", stage: "audit" }]]);
    expect(JSON.stringify(onEvent.mock.calls)).not.toContain("NEVER_RETURN");
  });
  it("bounds metadata reads to25seconds and only stops the read-only child on timeout", async () => {
    vi.useFakeTimers();
    const pending = createTransportRecoveryCli("/synthetic/studio")([
      "eligibility",
      "--parent-run-id",
      "web-parent",
    ]);
    const rejected = expect(pending).rejects.toMatchObject({
      code: "TRANSPORT_RECOVERY_OUTCOME_UNCERTAIN",
    });
    await vi.advanceTimersByTimeAsync(25_001);
    await rejected;
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
  });
  it("retains effectful processes and rejects late progress after an uncertain timeout", async () => {
    vi.useFakeTimers();
    const onEvent = vi.fn();
    const pending = createTransportRecoveryCli("/synthetic/studio")(["run", "--recovery-id", id], {
      timeoutMs: 10,
      effectful: true,
      onEvent,
    });
    const rejected = expect(pending).rejects.toMatchObject({
      code: "TRANSPORT_RECOVERY_OUTCOME_UNCERTAIN",
    });
    await vi.advanceTimersByTimeAsync(11);
    await rejected;
    child.stderr.write(
      JSON.stringify({ event: "stage_started", stage: "register", run_id: id, recovery_id: id }) +
        "\n",
    );
    child.emit("close", 0, null);
    expect(child.kill).not.toHaveBeenCalled();
    expect(onEvent).not.toHaveBeenCalled();
  });
  it.each(["output_limit", "invalid_utf8"])("fails closed for %s", async (failure) => {
    const pending = createTransportRecoveryCli("/synthetic/studio")([
      "status",
      "--recovery-id",
      id,
    ]);
    child.stdout.write('{"terminal":"CERG_TRANSPORT_RECOVERY_RUNNING"}\n');
    child.stderr.write(
      failure === "output_limit"
        ? Buffer.alloc(2 * 1024 * 1024 + 1, 65)
        : Buffer.from([0xe2, 0x82]),
    );
    child.emit("close", 0, null);
    expect((await pending).outputValid).toBe(false);
  });
});
