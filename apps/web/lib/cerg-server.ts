import { execFile, spawn } from "node:child_process";
import { readdir, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type {
  CergJob,
  CergResult,
  CergRuntime,
  CergSource,
  CergSources,
  CergStage,
  CergStartRequest,
  CergRecoveryStartRequest,
  CergTransportRecoveryStartRequest,
} from "./cerg-browser-types";
import { createRecoveryCli } from "./cerg-recovery-cli";
import { createTransportRecoveryCli } from "./cerg-transport-recovery-cli";
import {
  isTransportRecoveryJob,
  transportRecoveryEligibility,
  transportRecoveryJob,
  transportRecoveryResult,
  startTransportRecovery,
} from "./cerg-transport-recovery";
import {
  isRecoveryJob,
  recoveryEligibility,
  recoveryJob,
  recoveryResult,
  startRecovery,
} from "./cerg-recovery";
import { CERG_OWNER } from "./cerg-access";
import {
  CergError,
  fail,
  isExists,
  isMissing,
  object,
  physical,
  privateDirectory,
  readBounded,
  readJson,
  sameJson,
  sha256,
  verifyRef,
  writeAtomic,
  writeOnce,
} from "./cerg-storage";

export type RuntimeVersion = "1.2.0" | "1.3.0" | "1.3.1" | "1.3.2";
export const RUNTIME_PATHS = {
  "1.2.0": {
    entrypoint: "bin/cerg-play",
    installation: "runtime/studio-runtime/installation.json",
    canaryId: "installation-canary",
  },
  "1.3.0": {
    entrypoint: "bin/cerg-play-v1.3",
    installation: "runtime/studio-runtime-v1.3/installation.json",
    canaryId: "installation-canary-v1.3",
  },
  "1.3.1": {
    entrypoint: "bin/cerg-play-v1.3.1",
    installation: "runtime/studio-runtime-v1.3.1/installation.json",
    canaryId: "installation-canary-v1.3.1",
  },
  "1.3.2": {
    entrypoint: "bin/cerg-play-v1.3.2",
    installation: "runtime/studio-runtime-v1.3.2/installation.json",
    canaryId: "installation-canary-v1.3.2",
  },
} as const;
const RUNTIME_VERSIONS = ["1.2.0", "1.3.0", "1.3.1", "1.3.2"] as const;
export const STAGES: CergStage[] = [
  "freeze",
  "lenses",
  "generate",
  "critique",
  "revise",
  "validate",
  "audit",
  "register",
  "complete",
];
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
export const jobIdSchema = z
  .string()
  .regex(/^(?:[a-f0-9]{32}|installation-canary|installation-canary-v1\.3(?:\.[12])?)$/u);
export const startSchema = z
  .object({
    sources: z
      .array(z.object({ id: hash, sha256: hash }).strict())
      .min(1)
      .max(4),
    question: z.string().trim().min(1).max(4000),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,100}$/u),
  })
  .strict()
  .refine(
    (value) => new Set(value.sources.map((source) => source.id)).size === value.sources.length,
  );
const sourceName = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (name) =>
      !name.startsWith("/") &&
      !/[\\\x00-\x1f\x7f]/u.test(name) &&
      name.split("/").every((part) => part && part !== "." && part !== ".."),
  );
const inventorySchema = z.object({
  sources: z
    .array(
      z.object({
        relative_path: sourceName,
        bytes: z.number().int().nonnegative(),
        status: z.enum(["PENDING", "SELECTABLE_UTF8_VALIDATED_ON_RUN"]),
        reason: z.string().nullable(),
      }),
    )
    .max(10000),
});
const internalSource = z
  .object({
    id: hash,
    name: sourceName,
    bytes: z.number().int().positive(),
    sha256: hash,
  })
  .strict();
const jobRequestSchema = z
  .object({
    schema: z.literal("cerg-web-job-v1"),
    runtimeVersion: z.enum(RUNTIME_VERSIONS).default("1.2.0"),
    owner: z.literal(CERG_OWNER),
    id: z.string().regex(/^[a-f0-9]{32}$/u),
    runId: z.string().regex(/^web-[a-f0-9]{32}$/u),
    createdAt: z.string(),
    question: z.string().min(1).max(4000),
    sources: z.array(internalSource).min(1).max(4),
    payloadSha: hash,
  })
  .strict();
export type JobRequest = z.infer<typeof jobRequestSchema>;
interface JobState {
  status: CergJob["status"];
  updatedAt: string;
  completedStages: CergStage[];
  activeStage: CergStage | null;
  hold: CergJob["hold"];
}
export interface CliResult {
  exitCode: number | null;
  signal: string | null;
  value: Record<string, unknown>;
  outputValid: boolean;
}
export interface CliOptions {
  timeoutMs?: number;
  effectful?: boolean;
  onEvent?: (event: { event: string; stage: CergStage }) => void;
  onSpawn?: (pid: number) => Promise<void>;
}
export interface CergDependencies {
  cli(args: string[], options?: CliOptions): Promise<CliResult>;
  recoveryCli?: (args: string[], options?: CliOptions) => Promise<CliResult>;
  transportRecoveryCli?: (args: string[], options?: CliOptions) => Promise<CliResult>;
  dispatch(jobId: string): Promise<void>;
  now(): string;
  processIdentity(pid: number): Promise<string | null>;
}
export function cergRepo(): string {
  let current = path.resolve(process.cwd());
  for (let count = 0; count < 6; count++) {
    if (
      existsSync(path.join(current, "bin/cerg-play")) &&
      existsSync(path.join(current, "apps/web/package.json"))
    )
      return current;
    current = path.dirname(current);
  }
  return fail("STUDIO_ROOT_UNAVAILABLE", "The local Studio installation is unavailable.");
}
export function childEnvironment(): NodeJS.ProcessEnv {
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
export function processIdentity(pid: number): Promise<string | null> {
  if (!Number.isSafeInteger(pid) || pid <= 0)
    return Promise.reject(
      new CergError(503, "PROCESS_IDENTITY_INVALID", "Supervisor identity could not be checked."),
    );
  return new Promise((resolve, reject) => {
    execFile(
      "/bin/ps",
      ["-p", String(pid), "-o", "lstart="],
      {
        encoding: "utf8",
        timeout: 2000,
        maxBuffer: 4096,
        env: { NODE_ENV: "production", PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C", TZ: "UTC" },
      },
      (error, stdout) => {
        if (error && error.code !== 1) {
          reject(
            new CergError(
              503,
              "PROCESS_IDENTITY_UNKNOWN",
              "Supervisor identity could not be checked.",
            ),
          );
          return;
        }
        resolve(stdout.trim() || null);
      },
    );
  });
}
export function createCli(
  repo: string,
  version: RuntimeVersion = "1.2.0",
): CergDependencies["cli"] {
  return (args, options = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(path.join(repo, RUNTIME_PATHS[version].entrypoint), args, {
        cwd: repo,
        shell: false,
        env: childEnvironment(),
        stdio: ["ignore", "pipe", "pipe"],
      });
      const decoders = {
        stdout: new TextDecoder("utf-8", { fatal: true }),
        stderr: new TextDecoder("utf-8", { fatal: true }),
      };
      const lineBuffers = { stdout: "", stderr: "" };
      const runOption = args.indexOf("--run-id");
      const expectedRun =
        runOption >= 0
          ? args[runOption + 1]
          : args.find((arg) => arg.startsWith("--run-id="))?.slice(9);
      const cap = args[0] === "sources" ? 10 * 1024 * 1024 : 2 * 1024 * 1024;
      let stdout = "",
        total = 0,
        outputValid = true,
        settled = false;
      const timer = setTimeout(
        () => {
          if (settled) return;
          settled = true;
          // Effectful runtime workers own separate process groups. Never kill only their parent.
          if (!options.effectful) child.kill("SIGTERM");
          reject(
            new CergError(
              503,
              "CLI_OUTCOME_UNCERTAIN",
              "The run outcome requires reconciliation; it was not retried.",
            ),
          );
        },
        options.timeoutMs ?? (version !== "1.2.0" && args[0] === "verify" ? 600_000 : 90_000),
      );
      child.on("spawn", () => {
        if (child.pid)
          void options.onSpawn?.(child.pid).catch(() => {
            outputValid = false;
          });
      });
      const consume = (stream: "stdout" | "stderr", text: string, final = false) => {
        if (stream === "stdout") stdout += text;
        lineBuffers[stream] += text;
        if (final && lineBuffers[stream]) lineBuffers[stream] += "\n";
        for (;;) {
          const newline = lineBuffers[stream].indexOf("\n");
          if (newline < 0) break;
          const line = lineBuffers[stream].slice(0, newline);
          lineBuffers[stream] = lineBuffers[stream].slice(newline + 1);
          if (settled || !expectedRun || !line.startsWith('{"event"')) continue;
          try {
            const event = object(JSON.parse(line));
            if (
              ["stage_started", "stage_complete"].includes(String(event.event)) &&
              STAGES.includes(event.stage as CergStage)
            ) {
              if (event.run_id !== expectedRun) {
                outputValid = false;
                continue;
              }
              options.onEvent?.({ event: String(event.event), stage: event.stage as CergStage });
            }
          } catch {
            outputValid = false;
          }
        }
      };
      for (const stream of ["stdout", "stderr"] as const) {
        child[stream].on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > cap) {
            outputValid = false;
            return;
          }
          try {
            consume(stream, decoders[stream].decode(chunk, { stream: true }));
          } catch {
            outputValid = false;
          }
        });
      }
      child.on("error", () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(new CergError(503, "CLI_START_FAILED", "The local runtime could not start."));
        }
      });
      child.on("close", (exitCode, signal) => {
        clearTimeout(timer);
        if (settled) return;
        for (const stream of ["stdout", "stderr"] as const) {
          try {
            consume(stream, decoders[stream].decode(), true);
          } catch {
            outputValid = false;
          }
        }
        settled = true;
        let value: Record<string, unknown> = {};
        try {
          const start = stdout.lastIndexOf("\n{");
          value = object(JSON.parse(start >= 0 ? stdout.slice(start + 1) : stdout));
        } catch {
          outputValid = false;
        }
        resolve({ exitCode, signal, value, outputValid });
      });
    });
}
function cleanCode(value: unknown): string {
  return typeof value === "string" && /^[A-Z0-9_]{1,120}$/u.test(value) ? value : "RUNTIME_HOLD";
}
export function nativeLocatorLabel(locator: Record<string, unknown>): string {
  const number = (key: string) =>
    typeof locator[key] === "number" && Number.isFinite(locator[key]) ? String(locator[key]) : "?";
  const text = (key: string) =>
    typeof locator[key] === "string" ? String(locator[key]).slice(0, 400) : "";
  const segment =
    typeof locator.segment === "number" && locator.segment > 1
      ? ` · part ${number("segment")}`
      : "";
  switch (locator.kind) {
    case "source_lines":
    case "metadata_line":
      return `Original lines ${number("line_start")}–${number("line_end")}${segment}`;
    case "pdf_page":
      return `PDF page ${number("page")}${locator.ocr_line ? ` · OCR line ${number("ocr_line")}` : ""}${segment}`;
    case "docx_paragraph":
      return `${text("part") || "Document"} · paragraph ${number("paragraph")}${segment}`;
    case "docx_table_cell":
      return `Table ${number("table")} · row ${number("row")} · column ${number("column")}${segment}`;
    case "json_pointer":
      return `JSON ${text("pointer") || "/"} · source line ${number("source_line")}${locator.value_segment ? ` · value part ${number("value_segment")}` : ""}`;
    case "jsonl_record":
      return `JSONL record ${number("record")} · ${text("pointer") || "/"} · source line ${number("source_line")}`;
    case "html_block":
      return `HTML block ${number("block")} · source line ${number("source_line")}${segment}`;
    case "svg_element":
      return `SVG text element ${number("element")}${segment}`;
    case "rtf_paragraph":
      return `Decoded RTF paragraph ${number("paragraph")}${segment}`;
    case "pages_paragraph":
      return `Converted Pages paragraph ${number("paragraph")}${segment}`;
    case "image_ocr":
      return `Image OCR line ${number("ocr_line")}${segment}`;
    case "audio_segment":
      return `Audio ${number("start_seconds")}–${number("end_seconds")} seconds · segment ${number("segment_index")}${segment}`;
    case "video_frame":
      return `Video ${number("timestamp_seconds")} seconds · frame ${number("frame")} · OCR line ${number("ocr_line")}${segment}`;
    default:
      return JSON.stringify(locator);
  }
}

function publicExtractionCoverage(encoded?: string) {
  if (!encoded) return {};
  const value = object(JSON.parse(encoded));
  const count = (key: string) =>
    Number.isSafeInteger(value[key]) && Number(value[key]) >= 0 ? Number(value[key]) : undefined;
  return {
    ...(count("processed_units") === undefined
      ? {}
      : { extractionProcessedUnits: count("processed_units")! }),
    ...(count("omitted_units") === undefined
      ? {}
      : { extractionOmittedUnits: count("omitted_units")! }),
    extractionCoverage: {
      blocks: count("blocks"),
      characters: count("characters"),
      lines: count("lines"),
      completeTextExtraction: value.complete_text_extraction === true,
      methods: Array.isArray(value.methods)
        ? value.methods
            .filter(
              (method) => typeof method === "string" && /^[A-Za-z0-9_.:-]{1,100}$/u.test(method),
            )
            .slice(0, 30)
        : [],
      omissionCount: Array.isArray(value.omissions) ? value.omissions.length : 0,
    },
  };
}
export function reviewedAuditSummary(
  candidate: Record<string, unknown>,
  review: Record<string, unknown>,
): NonNullable<CergResult["auditSummary"]> {
  const body = z
    .object({
      claims: z.array(z.unknown()).min(1).max(8),
      limitations: z.array(z.string()).min(1).max(6),
    })
    .safeParse(candidate);
  const verdicts = z
    .object({
      decision: z.literal("PASS"),
      per_claim: z
        .array(
          z.object({
            claim_id: z.string(),
            grounded: z.literal(true),
            source_attribution_correct: z.literal(true),
            issues: z.array(z.string()).length(0),
          }),
        )
        .min(4)
        .max(11),
      per_limitation: z
        .array(
          z.object({
            limitation_id: z.string(),
            supported: z.literal(true),
            scope_correct: z.literal(true),
            issues: z.array(z.string()).length(0),
          }),
        )
        .min(1)
        .max(6),
    })
    .safeParse(review);
  if (!body.success || !verdicts.success) fail("RESULT_AUDIT_COVERAGE_MISMATCH");
  const claimIds = [
    "summary",
    ...body.data.claims.map((_, index) => `claims.${index}`),
    "alternative",
    "counterpressure",
  ];
  const actualClaims = verdicts.data.per_claim.map((row) => row.claim_id);
  const limitationIds = body.data.limitations.map((_, index) => `limitations.${index}`);
  if (
    actualClaims.length !== claimIds.length ||
    new Set(actualClaims).size !== claimIds.length ||
    claimIds.some((id) => !actualClaims.includes(id)) ||
    !sameJson(
      verdicts.data.per_limitation.map((row) => row.limitation_id),
      limitationIds,
    )
  )
    fail("RESULT_AUDIT_COVERAGE_MISMATCH");
  return {
    reviewedClaims: claimIds.length,
    reviewedLimitations: limitationIds.length,
    decision: "PASS",
  };
}
const holdMessage =
  "The runtime held this draft. Its evidence is preserved; no automatic retry was made.";
export class CergBridge {
  readonly state: string;
  readonly runs: string;
  readonly deps: CergDependencies;
  readonly version: RuntimeVersion;
  private readonly injectedCli: CergDependencies["cli"] | undefined;
  private cachedSources: { at: number; value: CergSources } | undefined;
  constructor(
    readonly repo: string,
    dependencies: Partial<CergDependencies> = {},
  ) {
    const selectedVersion = process.env.CERG_WEB_RUNTIME_VERSION;
    this.version =
      selectedVersion === "1.3.2" || selectedVersion === "1.3.1" || selectedVersion === "1.3.0"
        ? selectedVersion
        : "1.2.0";
    this.injectedCli = dependencies.cli;
    this.state = path.join(repo, "runtime/studio-web");
    this.runs = path.join(repo, `GENERATIONS/RLDLOMLAN/studio-v${this.version}`);
    this.deps = {
      cli: createCli(repo, this.version),
      now: () => new Date().toISOString(),
      processIdentity,
      dispatch: async (id) => {
        const script = path.join(repo, "apps/web/scripts/cerg-job-runner.ts");
        const tsx = path.join(repo, "node_modules/tsx/dist/loader.mjs");
        const child = spawn(process.execPath, ["--import", tsx, script, id], {
          cwd: repo,
          shell: false,
          detached: true,
          stdio: "ignore",
          env: childEnvironment(),
        });
        await new Promise<void>((resolve, reject) => {
          child.once("spawn", resolve);
          child.once("error", reject);
        });
        await writeOnce(path.join(this.jobDirectory(id), "supervisor-spawn.json"), {
          pid: child.pid,
          identity: child.pid ? await this.deps.processIdentity(child.pid) : null,
          at: this.deps.now(),
        });
        child.unref();
      },
      ...dependencies,
    };
  }
  async initialize(): Promise<void> {
    await privateDirectory(this.state);
    await privateDirectory(path.join(this.state, "jobs"));
    await privateDirectory(path.join(this.state, "requests"));
  }
  jobDirectory(id: string): string {
    if (!/^[a-f0-9]{32}$/u.test(id)) fail("JOB_NOT_FOUND", "The run was not found.", 404);
    return path.join(this.state, "jobs", id);
  }
  cli(version: RuntimeVersion = this.version): CergDependencies["cli"] {
    return this.injectedCli ?? createCli(this.repo, version);
  }
  recoveryCli(): CergDependencies["cli"] {
    return this.deps.recoveryCli ?? createRecoveryCli(this.repo);
  }
  recoveryEligibility(parentId: string) {
    return recoveryEligibility(this, parentId);
  }
  startRecovery(parentId: string, input: CergRecoveryStartRequest) {
    return startRecovery(this, parentId, input);
  }
  transportRecoveryCli(): CergDependencies["cli"] {
    return this.deps.transportRecoveryCli ?? createTransportRecoveryCli(this.repo);
  }
  transportRecoveryEligibility(parentId: string) {
    return transportRecoveryEligibility(this, parentId);
  }
  startTransportRecovery(parentId: string, input: CergTransportRecoveryStartRequest) {
    return startTransportRecovery(this, parentId, input);
  }
  runDirectory(id: string, version: RuntimeVersion = this.version): string {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u.test(id)) fail("INVALID_RUN_ID");
    return path.join(this.repo, `GENERATIONS/RLDLOMLAN/studio-v${version}`, id);
  }
  async request(id: string): Promise<JobRequest> {
    const value = jobRequestSchema.parse(
      await readJson(path.join(this.jobDirectory(id), "request.json"), 32_768, true),
    );
    if (value.id !== id) fail("JOB_IDENTITY_MISMATCH");
    return value;
  }
  async active(): Promise<{ jobId: string } | null> {
    try {
      const value = z
        .object({ jobId: z.string().regex(/^[a-f0-9]{32}$/u), owner: z.literal(CERG_OWNER) })
        .passthrough()
        .parse(await readJson(path.join(this.state, "ACTIVE.json"), 4096, true));
      return { jobId: value.jobId };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }
  async runtime(version: RuntimeVersion = this.version): Promise<CergRuntime> {
    const response = await this.cli(version)(["doctor"]);
    const checks = object(response.value.checks ?? {});
    const issues = Array.isArray(response.value.issues)
      ? response.value.issues.map(cleanCode).slice(0, 50)
      : ["RUNTIME_UNAVAILABLE"];
    const versionMatches = response.value.runtime_version === version;
    if (!versionMatches) issues.unshift("RUNTIME_VERSION_MISMATCH");
    const ready =
      versionMatches &&
      response.outputValid &&
      response.exitCode === 0 &&
      response.value.ready_for_local_run === true &&
      response.value.local_playable_verified === true;
    return {
      version,
      mode: "HYBRID_NONCANONICAL",
      networkScope: "LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW",
      ready,
      verifiedInstallation: ready,
      issues: ready ? [] : issues.length ? issues : ["INSTALLATION_NOT_VERIFIED"],
      provider: { name: "Anthropic Claude", model: "claude-opus-5-5" },
      health: {
        database: checks.neo4j_loopback_listener === true,
        embedding: typeof checks.embedding_manifest === "string",
        account: object(checks.review_auth ?? {}).loggedIn === true,
      },
      limits: { sources: 4, questionCharacters: 4000, selectedCharacters: 12000 },
      activeJobId: (await this.active())?.jobId ?? null,
    };
  }
  async sources(fresh = false): Promise<CergSources> {
    if (!fresh && this.cachedSources && Date.now() - this.cachedSources.at < 30_000)
      return this.cachedSources.value;
    const response = await this.deps.cli(["sources"]);
    if (response.exitCode !== 0 || !response.outputValid)
      fail("SOURCE_INVENTORY_UNAVAILABLE", "The local source inventory is unavailable.");
    if (this.version !== "1.2.0") {
      const rows = z
        .array(
          z.object({
            source_id: hash,
            display_name: sourceName,
            logical_key: z.string().max(8192),
            original: z.object({
              relative_path: sourceName,
              sha256: hash.nullable(),
              bytes: z.number().int().nonnegative(),
            }),
            detected_format: z.string().max(80),
            status: z.enum(["selectable", "container", "metadata", "pending"]),
            selectable: z.boolean(),
            reason: z.string().nullable(),
            evidence_class: z.string().max(80),
            chain: z
              .array(
                z.object({
                  member_path: sourceName,
                  bytes: z.number().int().nonnegative().optional(),
                }),
              )
              .max(4),
            parent_source_id: hash.nullable().optional(),
            ancestor_source_ids: z.array(hash).max(4).optional(),
            extraction_status: z
              .enum(["not_prepared", "complete", "partial", "empty", "unsupported", "failed"])
              .optional(),
            extraction_receipt_sha256: hash.nullable().optional(),
            extraction_warnings: z.array(z.string()).max(100).optional(),
          }),
        )
        .max(20000)
        .parse(response.value.sources);
      const sources: CergSource[] = rows.map((row) => ({
        id: row.source_id,
        name: row.display_name,
        bytes: row.chain.at(-1)?.bytes ?? row.original.bytes,
        sha256: row.original.sha256,
        status: row.status,
        selectable: row.selectable,
        reason: row.reason ? cleanCode(row.reason) : null,
        kind:
          row.status === "container"
            ? "container"
            : row.status === "metadata"
              ? "metadata"
              : "source",
        logicalKey: row.logical_key,
        ...(row.parent_source_id === undefined ? {} : { parentSourceId: row.parent_source_id }),
        ...(row.ancestor_source_ids === undefined
          ? {}
          : { ancestorSourceIds: row.ancestor_source_ids }),
        ...(row.status === "container" ? { browsePrefix: row.display_name + " › " } : {}),
        detectedFormat: row.detected_format,
        evidenceClass:
          row.evidence_class === "OCR_TEXT"
            ? "OCR"
            : row.evidence_class === "TRANSCRIPT"
              ? "TRANSCRIPT"
              : row.evidence_class === "METADATA_ONLY"
                ? "METADATA_ONLY"
                : "EXTRACTED_TEXT",
        extractionStatus: row.extraction_status ?? "not_prepared",
        extractionWarnings: (row.extraction_warnings ?? []).map(cleanCode),
        extractionReceiptSha256: row.extraction_receipt_sha256 ?? null,
        originalRootName: row.original.relative_path,
        memberNames: row.chain.map((member) => member.member_path),
      }));
      const value = {
        sources,
        selectableCount: sources.filter((source) => source.selectable).length,
        pendingCount: sources.filter((source) => !source.selectable && source.kind !== "container")
          .length,
      };
      this.cachedSources = { at: Date.now(), value };
      return value;
    }
    const inventory = inventorySchema.parse(response.value);
    const sources: CergSource[] = [];
    for (const item of inventory.sources) {
      let status: CergSource["status"] = item.status === "PENDING" ? "pending" : "selectable";
      let reason = item.reason ? cleanCode(item.reason) : null;
      let pin: string | null = null;
      if (status === "selectable") {
        try {
          const raw = await this.sourceBytes(item.relative_path);
          new TextDecoder("utf-8", { fatal: true }).decode(raw);
          pin = sha256(raw);
        } catch {
          status = "pending";
          reason = "SOURCE_NOT_READABLE_AS_BOUNDED_UTF8";
        }
      }
      sources.push({
        id: sha256(`cerg-source-v1:${item.relative_path}`),
        name: item.relative_path,
        bytes: item.bytes,
        sha256: pin,
        status,
        reason,
      });
    }
    const value = {
      sources,
      selectableCount: sources.filter((source) => source.status === "selectable").length,
      pendingCount: sources.filter((source) => source.status === "pending").length,
    };
    this.cachedSources = { at: Date.now(), value };
    return value;
  }
  async sourceBytes(name: string): Promise<Buffer> {
    sourceName.parse(name);
    const root = path.join(this.repo, "CERG-R(ASe)LDLOMLAN SOURCE");
    await physical(root);
    return readBounded(path.join(root, name), 2 * 1024 * 1024);
  }
  async start(input: CergStartRequest): Promise<{ job: CergJob; reused: boolean }> {
    const parsed = startSchema.parse(input);
    await this.initialize();
    const payloadSha = sha256(
      JSON.stringify({ sources: parsed.sources, question: parsed.question }),
    );
    const keyPath = path.join(
      this.state,
      "requests",
      sha256(`${CERG_OWNER}:${parsed.idempotencyKey}`) + ".json",
    );
    const existing = async (): Promise<{ job: CergJob; reused: boolean } | null> => {
      try {
        const saved = z
          .object({ jobId: z.string().regex(/^[a-f0-9]{32}$/u), payloadSha: hash })
          .strict()
          .parse(await readJson(keyPath, 4096, true));
        if (saved.payloadSha !== payloadSha)
          throw new CergError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "This request key belongs to different inputs.",
          );
        return { job: await this.job(saved.jobId), reused: true };
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    };
    const prior = await existing();
    if (prior) return prior;
    if (!(await this.runtime()).ready)
      throw new CergError(
        503,
        "RUNTIME_NOT_READY",
        "The verified runtime is not ready. Check the service status.",
      );
    const inventory = await this.sources();
    const sources: JobRequest["sources"] = [];
    for (const requested of parsed.sources) {
      const source = inventory.sources.find((entry) => entry.id === requested.id);
      if (
        !source ||
        (this.version !== "1.2.0" ? source.selectable !== true : source.status !== "selectable") ||
        source.sha256 !== requested.sha256 ||
        (this.version === "1.2.0" &&
          sha256(await this.sourceBytes(source.name)) !== requested.sha256)
      )
        throw new CergError(
          409,
          "SOURCE_REVISION_CHANGED",
          "A selected source changed. Refresh the source list and select its current revision.",
        );
      sources.push({
        id: source.id,
        name: source.name,
        sha256: requested.sha256,
        bytes: source.bytes,
      });
    }
    const id = randomBytes(16).toString("hex"),
      createdAt = this.deps.now();
    try {
      await writeOnce(path.join(this.state, "ACTIVE.json"), {
        jobId: id,
        owner: CERG_OWNER,
        createdAt,
      });
    } catch (error) {
      if (!isExists(error)) throw error;
      // The winner may still be committing its create-once request binding. Observe only; never dispatch here.
      for (let count = 0; count < 80; count++) {
        const committed = await existing();
        if (committed) return committed;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new CergError(
        409,
        "JOB_ACTIVE",
        "A run is active or requires reconciliation. Observe it before starting another.",
      );
    }
    // A concurrent request may have finished while this request was in preflight.
    // This newly acquired lock has no effect yet; reconcile the original key before any new metadata/dispatch.
    try {
      const committed = await existing();
      if (committed) {
        await this.release(id);
        return committed;
      }
    } catch (error) {
      if ((await this.active())?.jobId === id) await this.release(id);
      throw error;
    }
    const directory = this.jobDirectory(id);
    await privateDirectory(directory);
    const request: JobRequest = {
      schema: "cerg-web-job-v1",
      runtimeVersion: this.version,
      owner: CERG_OWNER,
      id,
      runId: `web-${id}`,
      createdAt,
      question: parsed.question,
      sources,
      payloadSha,
    };
    await writeOnce(path.join(directory, "request.json"), request);
    await writeOnce(path.join(directory, "state.json"), {
      status: "queued",
      updatedAt: createdAt,
      completedStages: [],
      activeStage: null,
      hold: null,
    });
    await writeOnce(keyPath, { jobId: id, payloadSha });
    // Durable claim comes before spawn. An uncertain outcome is never dispatched again.
    await writeOnce(path.join(directory, "dispatch.json"), { at: createdAt, runId: request.runId });
    try {
      await this.deps.dispatch(id);
    } catch {
      await this.update(id, {
        status: "hold",
        hold: { code: "DISPATCH_UNCERTAIN", message: holdMessage },
      });
    }
    return { job: await this.job(id), reused: false };
  }
  async update(id: string, change: Partial<JobState>): Promise<void> {
    const filename = path.join(this.jobDirectory(id), "state.json");
    const previous = object(await readJson(filename, 16_384, true));
    await writeAtomic(filename, { ...previous, ...change, updatedAt: this.deps.now() });
  }
  private async journalProgress(request: JobRequest): Promise<{
    completedStages: CergStage[];
    activeStage: CergStage | null;
  }> {
    const progress: { completedStages: CergStage[]; activeStage: CergStage | null } = {
      completedStages: [],
      activeStage: null,
    };
    const run = this.runDirectory(request.runId, request.runtimeVersion);
    // The sealed writer creates each receipt before finishing its bytes. A partial/current
    // receipt is not yet observable; keep the validated prefix and poll again without writes.
    const observe = async (name: string, cap: number) => {
      try {
        const filename = path.join(run, name);
        const bytes = await readBounded(filename, cap);
        const value = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
        return { value, ref: { path: filename, bytes: bytes.length, sha256: sha256(bytes) } };
      } catch {
        return null;
      }
    };
    const plan = await observe("plan.json", 1024 * 1024);
    if (!plan || plan.value.run_id !== request.runId) return progress;
    const predecessors: { path: string; bytes: number; sha256: string }[] = [];
    const matches = (value: Record<string, unknown>, stage: CergStage, time: string) =>
      value.run_id === request.runId &&
      value.stage === stage &&
      sameJson(value.plan, plan.ref) &&
      typeof value[time] === "string" &&
      Number.isFinite(Date.parse(value[time]));
    for (const stage of STAGES) {
      const started = await observe(`${stage}.started.json`, 16_384);
      if (!started || !matches(started.value, stage, "started_at")) break;
      progress.activeStage = stage;
      const done = await observe(`${stage}.done.json`, 128 * 1024);
      if (
        !done ||
        !matches(done.value, stage, "completed_at") ||
        !sameJson(done.value.predecessors, predecessors) ||
        !Array.isArray(done.value.artifacts) ||
        !sameJson(done.value.artifacts[0], started.ref)
      )
        break;
      progress.completedStages.push(stage);
      progress.activeStage = null;
      predecessors.push(done.ref);
    }
    return progress;
  }
  async job(id: string): Promise<CergJob> {
    jobIdSchema.parse(id);
    if (id === "installation-canary") return this.canaryJob("1.2.0");
    if (id === "installation-canary-v1.3") return this.canaryJob("1.3.0");
    if (id === "installation-canary-v1.3.1") return this.canaryJob("1.3.1");
    if (id === "installation-canary-v1.3.2") return this.canaryJob("1.3.2");
    if (await isTransportRecoveryJob(this, id)) return transportRecoveryJob(this, id);
    if (await isRecoveryJob(this, id)) return recoveryJob(this, id);
    let request: JobRequest;
    try {
      request = await this.request(id);
    } catch (error) {
      if (isMissing(error)) throw new CergError(404, "JOB_NOT_FOUND", "The run was not found.");
      throw error;
    }
    const raw = object(
      await readJson(path.join(this.jobDirectory(id), "state.json"), 16_384, true),
    );
    const completed = Array.isArray(raw.completedStages)
      ? raw.completedStages.filter((stage): stage is CergStage =>
          STAGES.includes(stage as CergStage),
        )
      : [];
    let status = ["queued", "running", "complete", "hold"].includes(String(raw.status))
      ? (raw.status as CergJob["status"])
      : "hold";
    let hold = raw.hold ? object(raw.hold) : null;
    if (status === "running" || status === "queued") {
      try {
        const claim = object(
          await readJson(path.join(this.jobDirectory(id), "supervisor-claim.json"), 4096, true),
        );
        if (
          !Number.isSafeInteger(claim.pid) ||
          Number(claim.pid) <= 0 ||
          typeof claim.identity !== "string" ||
          (await this.deps.processIdentity(Number(claim.pid))) !== claim.identity
        ) {
          status = "hold";
          hold = { code: "SUPERVISOR_OUTCOME_UNCERTAIN" };
        }
      } catch (error) {
        if (!isMissing(error)) throw error;
        let uncertain = Date.parse(this.deps.now()) - Date.parse(request.createdAt) > 15_000;
        try {
          const spawned = object(
            await readJson(path.join(this.jobDirectory(id), "supervisor-spawn.json"), 4096, true),
          );
          if (
            Number.isSafeInteger(spawned.pid) &&
            Number(spawned.pid) > 0 &&
            typeof spawned.identity === "string"
          ) {
            uncertain ||=
              (await this.deps.processIdentity(Number(spawned.pid))) !== spawned.identity;
          }
        } catch (spawnError) {
          if (!isMissing(spawnError)) throw spawnError;
        }
        if (uncertain) {
          status = "hold";
          hold = { code: "SUPERVISOR_START_UNCERTAIN" };
        }
      }
    }
    const journal = await this.journalProgress(request);
    const completedStages = STAGES.filter(
      (stage) => completed.includes(stage) || journal.completedStages.includes(stage),
    );
    const savedActive = STAGES.includes(raw.activeStage as CergStage)
      ? (raw.activeStage as CergStage)
      : null;
    let activeStage = savedActive;
    if (
      (status === "running" || status === "queued") &&
      journal.activeStage &&
      (!activeStage || STAGES.indexOf(journal.activeStage) >= STAGES.indexOf(activeStage))
    )
      activeStage = journal.activeStage;
    if (status === "complete" || (activeStage && completedStages.includes(activeStage)))
      activeStage = null;
    return {
      id,
      runId: request.runId,
      runtimeVersion: request.runtimeVersion,
      status,
      createdAt: request.createdAt,
      updatedAt: String(raw.updatedAt),
      question: request.question,
      sources: request.sources.map(({ id, name, sha256 }) => ({ id, name, sha256 })),
      completedStages,
      activeStage,
      hold: hold ? { code: cleanCode(hold.code), message: holdMessage } : null,
      resultAvailable: status === "complete",
      active: (await this.active())?.jobId === id,
    };
  }
  async canaryJob(version: RuntimeVersion = "1.2.0"): Promise<CergJob> {
    const installation = object(
      await readJson(path.join(this.repo, RUNTIME_PATHS[version].installation)),
    );
    const runId = String(installation.canary_run_id);
    const run = this.runDirectory(runId, version);
    const plan = object(await readJson(path.join(run, "plan.json")));
    const selection = object(await readJson(path.join(run, "selection.json")));
    const sources = z
      .array(z.object({ relative_path: sourceName, sha256: hash }))
      .parse(selection.sources);
    return {
      id: RUNTIME_PATHS[version].canaryId,
      runId,
      runtimeVersion: version,
      status: "complete",
      createdAt: String(plan.created_at),
      updatedAt: String(installation.checked_at),
      question: String(plan.question),
      sources: sources.map((source) => ({
        id: sha256(`cerg-source-v1:${source.relative_path}`),
        name: source.relative_path,
        sha256: source.sha256,
      })),
      completedStages: [...STAGES],
      activeStage: null,
      hold: null,
      resultAvailable: true,
      active: false,
    };
  }
  async jobs(): Promise<{ jobs: CergJob[]; activeJobId: string | null }> {
    await this.initialize();
    const ids = (await readdir(path.join(this.state, "jobs"))).filter((id) =>
      /^[a-f0-9]{32}$/u.test(id),
    );
    if (ids.length > 1000) fail("JOB_HISTORY_LIMIT");
    const jobs = await Promise.all(ids.map((id) => this.job(id)));
    for (const version of RUNTIME_VERSIONS) {
      try {
        jobs.push(await this.canaryJob(version));
      } catch {
        /* Each immutable installation has independent acceptance. */
      }
    }
    return {
      jobs: jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100),
      activeJobId: (await this.active())?.jobId ?? null,
    };
  }
  async result(id: string, verifyingPendingCompletion = false): Promise<CergResult> {
    const job = await this.job(id);
    if (job.executionKind === "transport_recovery")
      return transportRecoveryResult(this, id, verifyingPendingCompletion);
    if (job.executionKind === "review_recovery")
      return recoveryResult(this, id, verifyingPendingCompletion);
    if (job.status !== "complete" && !verifyingPendingCompletion)
      throw new CergError(
        409,
        "RESULT_NOT_COMPLETE",
        "A verified result is available only after the run completes.",
      );
    const version = job.runtimeVersion ?? "1.2.0";
    const verified = await this.cli(version)(["verify", "--run-id", job.runId]);
    if (
      verified.exitCode !== 0 ||
      !verified.outputValid ||
      verified.value.terminal !== "CERG_LOCAL_COMPLETE" ||
      verified.value.source_revisions_reverified !== true
    )
      fail(
        "RESULT_VERIFICATION_FAILED",
        "The completed result could not be verified against current evidence.",
      );
    const run = this.runDirectory(job.runId, version);
    const result = object(await readJson(path.join(run, "result.json")));
    if (
      result.run_id !== job.runId ||
      result.terminal !== "CERG_LOCAL_COMPLETE" ||
      result.provider !== "anthropic_claude_cli" ||
      result.review_provider !== "anthropic_claude_cli" ||
      result.canonical_admission !== false ||
      result.production_green !== false ||
      result.output_class !== "PROPOSED_NOT_CANONICAL_NOT_APPROVED" ||
      result.network_scope !== "LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW"
    )
      fail("RESULT_SCOPE_MISMATCH");
    if (version !== "1.2.0" && result.runtime_version !== version)
      fail("RESULT_RUNTIME_VERSION_MISMATCH");
    if (version !== "1.2.0" && result.engine_evidence_scope !== "SELECTED_EXTRACTED_TEXT_ONLY")
      fail("RESULT_ENGINE_SCOPE_MISMATCH");
    const candidate = object(JSON.parse((await verifyRef(result.candidate, run)).toString("utf8")));
    const audit = object(
      JSON.parse((await verifyRef(result.semantic_audit, run)).toString("utf8")),
    );
    const validation = object(
      JSON.parse((await verifyRef(result.validation, run)).toString("utf8")),
    );
    if (
      !sameJson(audit.candidate, result.candidate) ||
      !sameJson(validation.candidate, result.candidate) ||
      !sameJson(audit.mechanical_validation, result.validation) ||
      object(audit.review).decision !== "PASS" ||
      validation.result !== "PASS"
    )
      fail("RESULT_ACCEPTANCE_BINDING_MISMATCH");
    if (id === RUNTIME_PATHS[version].canaryId) {
      const installed = object(
        await readJson(path.join(this.repo, RUNTIME_PATHS[version].installation)),
      );
      if (installed.canary_run_id !== job.runId) fail("INSTALLATION_CANARY_MISMATCH");
      const accepted = object(
        JSON.parse(
          (await verifyRef(installed.independent_canary_review, this.repo)).toString("utf8"),
        ),
      );
      const recordedResult = await verifyRef(installed.canary_result, run);
      if (
        !recordedResult.equals(await readBounded(path.join(run, "result.json"), 1024 * 1024)) ||
        object(installed.canary_result).path !== path.join(run, "result.json") ||
        !sameJson(accepted.result_artifact, installed.canary_result)
      )
        fail("INSTALLATION_CANARY_RESULT_MISMATCH");
      if (
        accepted.result !== "PASS" ||
        accepted.run_id !== job.runId ||
        !sameJson(accepted.candidate, result.candidate)
      )
        fail("INSTALLATION_CANARY_REVIEW_MISMATCH");
    }
    return this.projectAcceptedArtifacts(job.runId, version, run, result, candidate, audit);
  }
  /** Rendering only: callers must first verify the execution-specific acceptance contract. */
  async projectAcceptedArtifacts(
    runId: string,
    version: RuntimeVersion,
    run: string,
    result: Record<string, unknown>,
    candidate: Record<string, unknown>,
    audit: Record<string, unknown>,
  ): Promise<CergResult> {
    const markdown = new TextDecoder("utf-8", { fatal: true }).decode(
      await verifyRef(result.result, run, 128 * 1024),
    );
    const selection = object(
      JSON.parse((await verifyRef(candidate.selection, run)).toString("utf8")),
    );
    const spans = z
      .array(
        z.object({
          span_id: z.string(),
          source_relative_path: sourceName,
          source_sha256: hash,
          line_start: z.number().int().positive(),
          line_end: z.number().int().positive(),
          text: z.string(),
          source_id: hash.optional(),
          text_sha256: hash.optional(),
          extraction_sha256: hash.optional(),
          native_locator_json: z.string().max(32768).optional(),
          quality: z.string().max(80).optional(),
        }),
      )
      .max(48)
      .parse(selection.spans);
    const body = object(candidate.candidate);
    const auditSummary =
      version === "1.3.2" ? reviewedAuditSummary(body, object(audit.review)) : undefined;
    const claims = [
      body.summary,
      ...z.array(z.unknown()).max(8).parse(body.claims),
      body.alternative,
      body.counterpressure,
    ];
    const citations = new Map<string, CergResult["citations"][number]>();
    for (const claim of claims) {
      const evidence = z
        .array(
          z.object({
            quote_id: z.string().regex(/^D[1-4]Q[0-9]{3,6}$/u),
            span_id: z.string(),
            quote: z.string().min(12).max(400),
          }),
        )
        .max(8)
        .parse(object(claim).evidence);
      for (const quote of evidence) {
        const span = spans.find((item) => item.span_id === quote.span_id);
        if (!span || !span.text.includes(quote.quote)) fail("CITATION_BINDING_MISMATCH");
        let native: Partial<CergResult["citations"][number]> = {};
        if (version !== "1.2.0") {
          if (
            !span.native_locator_json ||
            !span.text_sha256 ||
            !span.extraction_sha256 ||
            !span.source_id
          )
            fail("NATIVE_CITATION_MISSING");
          const selectedSource = z
            .array(z.object({ source_id: hash, extraction_receipt_json: z.string().max(131072) }))
            .max(4)
            .parse(selection.sources)
            .find((source) => source.source_id === span.source_id);
          if (!selectedSource) fail("CITATION_SOURCE_NOT_SELECTED");
          const receipt = object(JSON.parse(selectedSource.extraction_receipt_json));
          const original = z
            .object({ relative_path: sourceName, sha256: hash })
            .parse(receipt.original);
          if (
            original.sha256 !== span.source_sha256 ||
            object(receipt.text).sha256 !== span.text_sha256
          )
            fail("NATIVE_CITATION_REVISION_MISMATCH");
          const locator = object(JSON.parse(span.native_locator_json));
          // Native fields are inert data; bounded JSON label never creates links or private paths.
          const label = JSON.stringify(locator);
          if (label.length > 4096 || label.includes(this.repo) || label.includes("/Users/"))
            fail("NATIVE_LOCATOR_NOT_PUBLIC");
          const chain = z
            .array(z.object({ member_path: sourceName }))
            .max(4)
            .parse(receipt.chain);
          native = {
            nativeLocator: locator,
            nativeLocatorLabel: nativeLocatorLabel(locator),
            originalRootName: original.relative_path,
            memberNames: chain.map((member) => member.member_path),
            derivativeSha256: span.text_sha256,
            extractionReceiptSha256: span.extraction_sha256,
            evidenceClass:
              span.quality === "OCR_DERIVED"
                ? "OCR"
                : span.quality === "ASR_DERIVED"
                  ? "TRANSCRIPT"
                  : span.quality === "METADATA_ONLY"
                    ? "METADATA_ONLY"
                    : "EXTRACTED_TEXT",
            extractionWarnings:
              span.quality === "OCR_DERIVED"
                ? ["OCR_TEXT_REQUIRES_VISUAL_CONFIRMATION"]
                : span.quality === "ASR_DERIVED"
                  ? ["TRANSCRIPT_MAY_OMIT_AUDIO_DETAIL"]
                  : [],
          };
        }
        const value = {
          ...native,
          id: quote.quote_id,
          source_name: span.source_relative_path,
          line_start: span.line_start,
          line_end: span.line_end,
          source_sha256: span.source_sha256,
          quote: quote.quote,
        };
        if (citations.has(value.id) && !sameJson(citations.get(value.id), value))
          fail("CITATION_ID_COLLISION");
        citations.set(value.id, value);
      }
    }
    const coverage = z
      .object({
        selected_windows: z.number().int().min(1).max(48),
        selected_characters: z.number().int().min(1).max(12000),
        files: z
          .array(
            z.object({
              source_relative_path: sourceName,
              selected_bytes: z.number().int().nonnegative(),
              omitted_bytes: z.number().int().nonnegative(),
              total_lines: z.number().int().positive(),
              original_bytes: z.number().int().positive().optional(),
              extracted_bytes: z.number().int().positive().optional(),
              extraction_coverage_json: z.string().max(131072).optional(),
            }),
          )
          .min(1)
          .max(4),
      })
      .parse(selection.coverage);
    return {
      runId,
      verified: true,
      ...(auditSummary ? { auditSummary } : {}),
      markdown,
      citations: [...citations.values()],
      coverage: {
        selectedWindows: coverage.selected_windows,
        selectedCharacters: coverage.selected_characters,
        files: coverage.files.map((file) => ({
          name: file.source_relative_path,
          selectedBytes: file.selected_bytes,
          omittedBytes: file.omitted_bytes,
          totalLines: file.total_lines,
          ...(file.extracted_bytes === undefined
            ? {}
            : {
                ...(file.original_bytes === undefined
                  ? {}
                  : { originalBytes: file.original_bytes }),
                extractedBytes: file.extracted_bytes,
                ...publicExtractionCoverage(file.extraction_coverage_json),
              }),
        })),
      },
      provider: { generation: "claude-opus-5-5", review: "claude-opus-5-5", sameModel: true },
      outputClass: "PROPOSED_NOT_CANONICAL_NOT_APPROVED",
      canonicalAdmission: false,
      productionGreen: false,
    };
  }
  async release(id: string): Promise<void> {
    if ((await this.active())?.jobId !== id) fail("ACTIVE_JOB_IDENTITY_MISMATCH");
    await unlink(path.join(this.state, "ACTIVE.json"));
  }
}
let bridge: CergBridge | undefined;
export function cergBridge(): CergBridge {
  return (bridge ??= new CergBridge(cergRepo()));
}
