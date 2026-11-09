/** Separate bounded transport for the zero-model, preserved-audit recovery component. */
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { CergDependencies } from "./cerg-server";
import type { CergStage } from "./cerg-browser-types";
import { CergError, object } from "./cerg-storage";

export const TRANSPORT_RECOVERY_STAGES = ["audit", "register", "complete"] as const;
export const TRANSPORT_INHERITED_STAGES = [
  "freeze",
  "lenses",
  "generate",
  "critique",
  "revise",
  "validate",
] as const;

function transportRecoveryEnvironment(): NodeJS.ProcessEnv {
  const account = os.userInfo();
  return {
    NODE_ENV: "production",
    PATH: "/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    HOME: account.homedir,
    USER: account.username,
    LOGNAME: account.username,
    SHELL: account.shell || "/bin/zsh",
    LANG: "en_US.UTF-8",
    PYTHONDONTWRITEBYTECODE: "1",
    HF_HUB_OFFLINE: "1",
    TRANSFORMERS_OFFLINE: "1",
    ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
  };
}

export function createTransportRecoveryCli(repo: string): CergDependencies["cli"] {
  return (args, options = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(path.join(repo, "bin/cerg-recover-transport-v1"), args, {
        cwd: repo,
        shell: false,
        env: transportRecoveryEnvironment(),
        stdio: ["ignore", "pipe", "pipe"],
      });
      const index = args.indexOf("--recovery-id");
      const expected = index >= 0 ? args[index + 1] : undefined;
      const decoders = {
        stdout: new TextDecoder("utf-8", { fatal: true }),
        stderr: new TextDecoder("utf-8", { fatal: true }),
      };
      const lines = { stdout: "", stderr: "" };
      let stdout = "",
        bytes = 0,
        valid = true,
        settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (!options.effectful) child.kill("SIGTERM");
        reject(
          new CergError(
            503,
            "TRANSPORT_RECOVERY_OUTCOME_UNCERTAIN",
            "Recovery requires reconciliation; it was not repeated.",
          ),
        );
      }, options.timeoutMs ?? 25_000);
      child.on("spawn", () => {
        if (child.pid)
          void options.onSpawn?.(child.pid).catch(() => {
            valid = false;
          });
      });
      const consume = (stream: "stdout" | "stderr", text: string, final = false) => {
        if (stream === "stdout") stdout += text;
        lines[stream] += text;
        if (final && lines[stream]) lines[stream] += "\n";
        for (;;) {
          const newline = lines[stream].indexOf("\n");
          if (newline < 0) break;
          const line = lines[stream].slice(0, newline);
          lines[stream] = lines[stream].slice(newline + 1);
          if (settled || !line.startsWith('{"event"')) continue;
          try {
            const value = object(JSON.parse(line));
            if (
              !["stage_started", "stage_complete"].includes(String(value.event)) ||
              !TRANSPORT_RECOVERY_STAGES.includes(
                value.stage as (typeof TRANSPORT_RECOVERY_STAGES)[number],
              ) ||
              !expected ||
              value.recovery_id !== expected ||
              value.run_id !== expected
            ) {
              valid = false;
              continue;
            }
            options.onEvent?.({ event: String(value.event), stage: value.stage as CergStage });
          } catch {
            valid = false;
          }
        }
      };
      for (const stream of ["stdout", "stderr"] as const)
        child[stream].on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 2 * 1024 * 1024) {
            valid = false;
            return;
          }
          try {
            consume(stream, decoders[stream].decode(chunk, { stream: true }));
          } catch {
            valid = false;
          }
        });
      child.on("error", () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(
            new CergError(
              503,
              "TRANSPORT_RECOVERY_START_FAILED",
              "The recovery component could not start.",
            ),
          );
        }
      });
      child.on("close", (exitCode, signal) => {
        clearTimeout(timer);
        if (settled) return;
        for (const stream of ["stdout", "stderr"] as const) {
          try {
            consume(stream, decoders[stream].decode(), true);
          } catch {
            valid = false;
          }
        }
        settled = true;
        let value: Record<string, unknown> = {};
        try {
          const start = stdout.lastIndexOf("\n{");
          value = object(JSON.parse(start < 0 ? stdout : stdout.slice(start + 1)));
        } catch {
          valid = false;
        }
        resolve({ exitCode, signal, value, outputValid: valid });
      });
    });
}
