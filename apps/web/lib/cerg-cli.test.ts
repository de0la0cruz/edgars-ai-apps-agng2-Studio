import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import type * as ChildProcessTypes from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCli } from "./cerg-server";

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
beforeEach(() => {
  child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    pid: 123456,
    kill: vi.fn(),
  });
  vi.mocked(spawn).mockReturnValue(child as never);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("fixed sealed CLI transport", () => {
  it.each([
    ["1.2.0", "cerg-play"],
    ["1.3.0", "cerg-play-v1.3"],
    ["1.3.1", "cerg-play-v1.3.1"],
    ["1.3.2", "cerg-play-v1.3.2"],
  ] as const)("uses the sealed %s entrypoint", async (version, entrypoint) => {
    const pending = createCli("/synthetic/studio", version)(["face"]);
    child.stdout.write(JSON.stringify({ version }) + "\n");
    child.emit("close", 0, null);
    expect((await pending).value.version).toBe(version);
    expect(spawn).toHaveBeenLastCalledWith(
      `/synthetic/studio/bin/${entrypoint}`,
      ["face"],
      expect.objectContaining({ shell: false }),
    );
  });
  it.each(["1.3.0", "1.3.1", "1.3.2"] as const)(
    "retains the bounded large-source verification timeout for %s",
    async (version) => {
      vi.useFakeTimers();
      const pending = createCli("/synthetic/studio", version)(["verify", "--run-id", "synthetic"]);
      await vi.advanceTimersByTimeAsync(90_001);
      expect(child.kill).not.toHaveBeenCalled();
      child.stdout.write('{"terminal":"CERG_LOCAL_COMPLETE"}\n');
      child.emit("close", 0, null);
      expect((await pending).exitCode).toBe(0);
    },
  );
  it("keeps arbitrary question text in one argv value without a shell or credential environment", async () => {
    const question = '--anything $(touch /synthetic/never-created); "quoted"';
    const pending = createCli("/synthetic/studio")([
      "run",
      `--question=${question}`,
      "--run-id",
      "web-test",
    ]);
    child.stdout.write('{"terminal":"CERG_LOCAL_HOLD","code":"SYNTHETIC"}\n');
    child.emit("close", 2, null);
    const value = await pending;
    expect(value.exitCode).toBe(2);
    expect(value.outputValid).toBe(true);
    expect(spawn).toHaveBeenCalledWith(
      "/synthetic/studio/bin/cerg-play",
      ["run", `--question=${question}`, "--run-id", "web-test"],
      expect.objectContaining({ shell: false, cwd: "/synthetic/studio" }),
    );
    expect(vi.mocked(spawn).mock.calls[0]?.[2]?.env).not.toHaveProperty("ANTHROPIC_API_KEY");
  });
  it("decodes split multi-byte Unicode correctly while parsing metadata-only progress", async () => {
    const onEvent = vi.fn();
    const pending = createCli("/synthetic/studio")(["run", "--run-id", "web-test"], { onEvent });
    const progress = Buffer.from(
      "Private diagnostic — never returned\n" +
        JSON.stringify({
          event: "stage_started",
          stage: "freeze",
          run_id: "web-test",
          private: "never returned",
        }) +
        "\n",
    );
    const bytes = Buffer.from(
      JSON.stringify({ sources: [{ relative_path: "Parábola — source.txt" }] }, null, 2) + "\n",
    );
    // The actual producer writes progress to stderr. Independent decoders must tolerate
    // interleaved chunks splitting multibyte characters in both streams.
    for (let index = 0; index < Math.max(bytes.length, progress.length); index++) {
      if (index < bytes.length) child.stdout.write(bytes.subarray(index, index + 1));
      if (index < progress.length) child.stderr.write(progress.subarray(index, index + 1));
    }
    child.stdout.write('{"event":"stage_complete","stage":"freeze","run_id":"web-test"}\n');
    // Terminal JSON is the stdout payload; progress is projected independently.
    child.stdout.write(
      JSON.stringify({ sources: [{ relative_path: "Parábola — source.txt" }] }) + "\n",
    );
    child.emit("close", 0, null);
    const result = await pending;
    expect(result.outputValid).toBe(true);
    expect(result.value).toEqual({ sources: [{ relative_path: "Parábola — source.txt" }] });
    expect(onEvent.mock.calls).toEqual([
      [{ event: "stage_started", stage: "freeze" }],
      [{ event: "stage_complete", stage: "freeze" }],
    ]);
    expect(JSON.stringify(result)).not.toContain("Private diagnostic");
    expect(JSON.stringify(onEvent.mock.calls)).not.toContain("never returned");
  });
  it("does not forward metadata for a different run or unknown stage", async () => {
    const onEvent = vi.fn();
    const pending = createCli("/synthetic/studio")(["resume", "--run-id=web-test"], { onEvent });
    child.stderr.write('{"event":"stage_started","stage":"generate","run_id":"web-other"}\n');
    child.stderr.write('{"event":"stage_started","stage":"arbitrary","run_id":"web-test"}\n');
    child.stdout.write('{"terminal":"CERG_LOCAL_PAUSED"}\n');
    child.emit("close", 0, null);
    expect((await pending).outputValid).toBe(false);
    expect(onEvent).not.toHaveBeenCalled();
  });
  it("does not kill an effectful parent or forward late progress after uncertain timeout", async () => {
    vi.useFakeTimers();
    const onEvent = vi.fn();
    const pending = createCli("/synthetic/studio")(["resume", "--run-id", "web-test"], {
      effectful: true,
      timeoutMs: 10,
      onEvent,
    });
    const assertion = expect(pending).rejects.toMatchObject({ code: "CLI_OUTCOME_UNCERTAIN" });
    await vi.advanceTimersByTimeAsync(11);
    await assertion;
    child.stderr.write('{"event":"stage_started","stage":"generate","run_id":"web-test"}\n');
    child.stdout.write('{"event":"stage_started","stage":"generate","run_id":"web-test"}\n');
    child.emit("close", 0, null);
    expect(onEvent).not.toHaveBeenCalled();
    expect(child.kill).not.toHaveBeenCalled();
  });
  it("caps combined output and rejects incomplete UTF-8 or unparseable terminal metadata", async () => {
    let pending = createCli("/synthetic/studio")(["sources"]);
    child.stdout.write(Buffer.alloc(2 * 1024 * 1024 + 1, 65));
    child.emit("close", 0, null);
    expect((await pending).outputValid).toBe(false);
    child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      pid: 123456,
      kill: vi.fn(),
    });
    vi.mocked(spawn).mockReturnValue(child as never);
    pending = createCli("/synthetic/studio")(["sources"]);
    child.stdout.write('{"terminal":"CERG_LOCAL_PAUSED"}\n');
    child.stderr.write(Buffer.from([0xe2, 0x82]));
    child.emit("close", 0, null);
    expect((await pending).outputValid).toBe(false);
  });
});
