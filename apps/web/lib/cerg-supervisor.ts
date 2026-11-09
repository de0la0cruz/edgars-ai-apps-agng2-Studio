/** Dedicated durable job supervisor. It never retries a consumed dispatch marker. */
import { readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { STAGES, type CergBridge, type CliResult, type RuntimeVersion } from "./cerg-server";
import type { CergStage } from "./cerg-browser-types";
import { isRecoveryJob, runCergRecoveryJob } from "./cerg-recovery";
import { isTransportRecoveryJob, runCergTransportRecoveryJob } from "./cerg-transport-recovery";
import {
  CergError,
  fail,
  isExists,
  isMissing,
  object,
  readJson,
  sameJson,
  sha256,
  writeOnce,
} from "./cerg-storage";

function closed(result: CliResult): boolean {
  return (
    result.outputValid && result.signal === null && (result.exitCode === 0 || result.exitCode === 2)
  );
}
/** Every dispatched sealed worker has an affirmative outer cleanup receipt before releasing the web lock. */
async function workersClosed(
  bridge: CergBridge,
  runId: string,
  version: RuntimeVersion,
): Promise<boolean> {
  const run = bridge.runDirectory(runId, version);
  let files: string[];
  try {
    files = await readdir(run);
  } catch (error) {
    return isMissing(error);
  }
  const requests = files.filter((name) =>
    /^(generation|revision|audit_revision|critique|audit)\.\d+\.request\.json$/u.test(name),
  );
  if (files.includes("lenses.started.json")) requests.push("lenses.0.request.json");
  for (const name of requests) {
    try {
      const value = object(
        await readJson(path.join(run, name.replace(".request.json", ".lifecycle.json"))),
      );
      if (
        value.process_group_observed_gone !== true ||
        value.timeout === true ||
        typeof value.exit_code !== "number"
      )
        return false;
    } catch {
      return false;
    }
  }
  return true;
}
export async function runCergWebJob(bridge: CergBridge, id: string): Promise<void> {
  if (await isTransportRecoveryJob(bridge, id)) return runCergTransportRecoveryJob(bridge, id);
  if (await isRecoveryJob(bridge, id)) return runCergRecoveryJob(bridge, id);
  const request = await bridge.request(id);
  const cli = bridge.cli(request.runtimeVersion);
  const directory = bridge.jobDirectory(id);
  if ((await bridge.active())?.jobId !== id) fail("ACTIVE_JOB_IDENTITY_MISMATCH");
  try {
    await writeOnce(path.join(directory, "supervisor-claim.json"), {
      pid: process.pid,
      identity: await bridge.deps.processIdentity(process.pid),
      at: bridge.deps.now(),
    });
  } catch (error) {
    if (isExists(error)) return;
    throw error;
  }
  let progress = Promise.resolve();
  let progressFailed = false;
  const completedStages: CergStage[] = [];
  let current: CergStage | null = null;
  const event = (value: { event: string; stage: CergStage }) => {
    if (value.event === "stage_complete" && !completedStages.includes(value.stage))
      completedStages.push(value.stage);
    current = value.event === "stage_started" ? value.stage : null;
    const snapshot = [...completedStages];
    const active = current;
    progress = progress
      .then(() =>
        bridge.update(id, { status: "running", completedStages: snapshot, activeStage: active }),
      )
      .catch(() => {
        progressFailed = true;
      });
  };
  const dispatch = async (phase: "freeze" | "resume", args: string[]) => {
    await writeOnce(path.join(directory, `${phase}.dispatch.json`), {
      phase,
      runId: request.runId,
      at: bridge.deps.now(),
    });
    const result = await cli(args, {
      effectful: true,
      timeoutMs:
        phase === "freeze" ? (request.runtimeVersion !== "1.2.0" ? 7_200_000 : 600_000) : 5_400_000,
      onEvent: event,
      onSpawn: async (pid) =>
        writeOnce(path.join(directory, `${phase}.process.json`), { pid, at: bridge.deps.now() }),
    });
    await progress;
    if (progressFailed) fail("PROGRESS_JOURNAL_UNCERTAIN");
    await writeOnce(path.join(directory, `${phase}.exit.json`), {
      exitCode: result.exitCode,
      signal: result.signal,
      outputValid: result.outputValid,
      at: bridge.deps.now(),
    });
    return result;
  };
  let safeToRelease = false;
  try {
    await bridge.update(id, { status: "running", hold: null });
    if (!(await bridge.runtime(request.runtimeVersion)).ready)
      throw new CergError(503, "RUNTIME_NOT_READY", "Runtime is not ready.");
    for (const source of request.sources) {
      if (
        request.runtimeVersion === "1.2.0" &&
        sha256(await bridge.sourceBytes(source.name)) !== source.sha256
      )
        throw new CergError(409, "SOURCE_REVISION_CHANGED", "A source revision changed.");
    }
    const frozen = await dispatch("freeze", [
      "run",
      ...request.sources.map(
        (source) => `--source=${request.runtimeVersion !== "1.2.0" ? source.id : source.name}`,
      ),
      `--question=${request.question}`,
      "--run-id",
      request.runId,
      "--stop-after",
      "freeze",
    ]);
    if (!closed(frozen)) fail("CLI_OUTCOME_UNCERTAIN");
    safeToRelease = await workersClosed(bridge, request.runId, request.runtimeVersion);
    if (
      frozen.exitCode !== 0 ||
      frozen.value.terminal !== "CERG_LOCAL_PAUSED" ||
      frozen.value.completed_stage !== "freeze" ||
      frozen.value.run_id !== request.runId
    )
      throw new CergError(
        409,
        typeof frozen.value.code === "string" && /^[A-Z0-9_]{1,120}$/u.test(frozen.value.code)
          ? frozen.value.code
          : "FREEZE_HELD",
        "Freeze held.",
      );
    const selection = object(
      await readJson(
        path.join(bridge.runDirectory(request.runId, request.runtimeVersion), "selection.json"),
      ),
    );
    const sources = z
      .array(
        z.object({
          relative_path: z.string(),
          sha256: z.string(),
          source_id: z.string().optional(),
        }),
      )
      .parse(selection.sources)
      .map((source) =>
        request.runtimeVersion !== "1.2.0"
          ? { id: source.source_id, sha256: source.sha256 }
          : { id: source.relative_path, sha256: source.sha256 },
      )
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    if (
      !sameJson(
        sources,
        request.sources
          .map((source) => ({
            id: request.runtimeVersion !== "1.2.0" ? source.id : source.name,
            sha256: source.sha256,
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      )
    )
      throw new CergError(
        409,
        "FROZEN_SOURCE_REVISION_MISMATCH",
        "Frozen source revision mismatch.",
      );
    const freezeVerification = await cli(["verify", "--run-id", request.runId]);
    if (
      !closed(freezeVerification) ||
      freezeVerification.exitCode !== 0 ||
      freezeVerification.value.source_revisions_reverified !== true
    )
      throw new CergError(409, "FREEZE_VERIFICATION_FAILED", "Frozen source verification failed.");
    await writeOnce(path.join(directory, "freeze-verified.json"), {
      runId: request.runId,
      sources,
      at: bridge.deps.now(),
    });
    safeToRelease = false;
    const result = await dispatch("resume", ["resume", "--run-id", request.runId]);
    if (!closed(result)) fail("CLI_OUTCOME_UNCERTAIN");
    safeToRelease = await workersClosed(bridge, request.runId, request.runtimeVersion);
    if (
      result.exitCode !== 0 ||
      result.value.terminal !== "CERG_LOCAL_COMPLETE" ||
      result.value.run_id !== request.runId
    )
      throw new CergError(
        409,
        typeof result.value.code === "string" && /^[A-Z0-9_]{1,120}$/u.test(result.value.code)
          ? result.value.code
          : "RUNTIME_HOLD",
        "Runtime held.",
      );
    if (!safeToRelease) fail("WORKER_CLEANUP_UNCERTAIN");
    // Admission stays running until the completed artifact and all references pass verification.
    const projected = await bridge.result(id, true);
    await writeOnce(path.join(directory, "verified-result.json"), {
      runId: projected.runId,
      verified: true,
      at: bridge.deps.now(),
    });
    await bridge.update(id, {
      status: "complete",
      completedStages: [...STAGES],
      activeStage: null,
      hold: null,
    });
    await bridge.release(id);
  } catch (error) {
    await progress.catch(() => undefined);
    const code = error instanceof CergError ? error.code : "SUPERVISOR_OUTCOME_UNCERTAIN";
    await bridge.update(id, {
      status: "hold",
      activeStage: current,
      hold: {
        code,
        message: "The run held. Its evidence is preserved; no automatic retry was made.",
      },
    });
    await writeOnce(path.join(directory, "hold.json"), {
      code,
      safeToRelease,
      at: bridge.deps.now(),
    }).catch(() => undefined);
    if (safeToRelease && (await bridge.active())?.jobId === id) await bridge.release(id);
  }
}
