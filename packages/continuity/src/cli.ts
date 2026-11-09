import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { JsonValue } from "@agng/cloud-contracts";

import { canonicalRecordBytes } from "./canonical.js";
import {
  ContinuityLifecycleError,
  CONTINUITY_RUN_TASK_IDS,
  assertNode24Runtime,
  auditContinuity,
  checkpointContinuity,
  runContinuityTask,
  resumeContinuity,
  validateContinuityRequest,
  type ContinuityAuditReport,
  type ContinuityLifecycleResult,
  type ContinuityOperation,
  type ContinuityRequest,
  type ContinuityResumeValidationResult,
} from "./lifecycle.js";

const OPERATIONS = ["audit", "checkpoint", "resume", "run"] as const;
const VALUE_FLAGS = [
  "--trigger",
  "--reason",
  "--objective-id",
  "--occurrence-id",
  "--accepted-relocation-receipt-sha256",
  "--accepted-public-checkpoint-sha256",
] as const;
type ValueFlag = (typeof VALUE_FLAGS)[number];

export class ContinuityCliError extends Error {
  readonly code = "INVALID_CLI";

  constructor(message: string) {
    super(message);
    this.name = "ContinuityCliError";
  }
}

function cliFail(message: string): never {
  throw new ContinuityCliError(message);
}

function isOperation(value: string): value is ContinuityOperation {
  return (OPERATIONS as readonly string[]).includes(value);
}

function isValueFlag(value: string): value is ValueFlag {
  return (VALUE_FLAGS as readonly string[]).includes(value);
}

export function parseContinuityCli(argv: readonly string[]): ContinuityRequest {
  const operationArgument = argv[0];
  if (!operationArgument || !isOperation(operationArgument)) {
    return cliFail("The first argument must be audit, checkpoint, resume, or run");
  }

  const taskId = operationArgument === "run" ? argv[1] : null;
  if (
    operationArgument === "run" &&
    (!taskId || !(CONTINUITY_RUN_TASK_IDS as readonly string[]).includes(taskId))
  ) {
    return cliFail("Run requires one positional allowlisted task ID");
  }
  const values = new Map<ValueFlag, string>();
  const firstFlagIndex = operationArgument === "run" ? 2 : 1;
  for (let index = firstFlagIndex; index < argv.length; index += 2) {
    const flag = argv[index];
    if (!flag || flag.includes("=") || !isValueFlag(flag)) {
      return cliFail("Every argument after the operation must be an allowlisted value flag");
    }
    if (values.has(flag)) return cliFail("Duplicate flags are forbidden");
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      return cliFail("Every flag requires one separate non-flag value");
    }
    values.set(flag, value);
  }

  if (values.size * 2 + firstFlagIndex !== argv.length) {
    return cliFail("Positional arguments and missing flag values are forbidden");
  }
  const triggerClass = values.get("--trigger");
  const triggerReason = values.get("--reason");
  if (!triggerClass || !triggerReason) {
    return cliFail("The trigger and reason flags are required");
  }
  if (operationArgument === "run" && values.has("--objective-id")) {
    return cliFail("Run takes its objective only from the allowlisted positional task ID");
  }
  const objectiveId = taskId ?? values.get("--objective-id") ?? null;
  if (operationArgument === "audit" && objectiveId !== null) {
    return cliFail("Audit forbids an objective ID");
  }
  if (operationArgument !== "audit" && objectiveId === null) {
    return cliFail("Checkpoint and resume require an objective ID");
  }
  if (
    operationArgument === "checkpoint" &&
    objectiveId === "RECOVERY_STATE_RECONSTRUCTION" &&
    (!values.has("--accepted-relocation-receipt-sha256") ||
      !values.has("--accepted-public-checkpoint-sha256"))
  ) {
    return cliFail("Reconstruction requires both explicit public trust-anchor digests");
  }

  try {
    return validateContinuityRequest({
      operation: operationArgument,
      triggerClass: triggerClass as ContinuityRequest["triggerClass"],
      triggerReason,
      objectiveId: objectiveId as ContinuityRequest["objectiveId"],
      occurrenceId: values.get("--occurrence-id") ?? null,
      acceptedRelocationReceiptSha256: values.get("--accepted-relocation-receipt-sha256") ?? null,
      acceptedPublicCheckpointSha256: values.get("--accepted-public-checkpoint-sha256") ?? null,
    });
  } catch (error) {
    if (error instanceof ContinuityCliError) throw error;
    return cliFail("The CLI request does not satisfy the continuity allowlists");
  }
}

export function assertTsxCacheDisabled(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): void {
  if (environment.TSX_DISABLE_CACHE !== "1") {
    cliFail("TSX_DISABLE_CACHE=1 is required at the continuity CLI boundary");
  }
}

export interface ContinuityCliDependencies {
  readonly audit: typeof auditContinuity;
  readonly checkpoint: typeof checkpointContinuity;
  readonly resume: typeof resumeContinuity;
  readonly run: typeof runContinuityTask;
}

const DEFAULT_CLI_DEPENDENCIES: ContinuityCliDependencies = Object.freeze({
  audit: auditContinuity,
  checkpoint: checkpointContinuity,
  resume: resumeContinuity,
  run: runContinuityTask,
});

export async function runContinuityCli(
  argv: readonly string[],
  dependencies: ContinuityCliDependencies = DEFAULT_CLI_DEPENDENCIES,
): Promise<ContinuityAuditReport | ContinuityLifecycleResult | ContinuityResumeValidationResult> {
  const request = parseContinuityCli(argv);
  if (request.operation === "audit") return dependencies.audit(request);
  if (request.operation === "checkpoint") return dependencies.checkpoint(request);
  if (request.operation === "resume") return dependencies.resume(request);
  if (!request.objectiveId) return cliFail("Run requires an allowlisted task ID");
  return dependencies.run(request, request.objectiveId);
}

export interface RedactedContinuityCliError {
  readonly kind: "agng.continuity.cli-error.v1";
  readonly schemaVersion: 1;
  readonly code: string;
}

export function redactContinuityCliError(error: unknown): RedactedContinuityCliError {
  const code =
    error instanceof ContinuityCliError
      ? error.code
      : error instanceof ContinuityLifecycleError
        ? error.code
        : error instanceof AggregateError
          ? "COORDINATOR_FINALIZATION_FAILED"
          : "CONTINUITY_OPERATION_BLOCKED";
  return Object.freeze({
    kind: "agng.continuity.cli-error.v1",
    schemaVersion: 1,
    code,
  });
}

async function main(argv: readonly string[]): Promise<void> {
  assertTsxCacheDisabled();
  assertNode24Runtime();
  const result = await runContinuityCli(argv);
  process.stdout.write(canonicalRecordBytes(result as unknown as JsonValue));
}

const isDirectExecution =
  process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(
      canonicalRecordBytes(redactContinuityCliError(error) as unknown as JsonValue),
    );
    process.exitCode = 1;
  });
}
