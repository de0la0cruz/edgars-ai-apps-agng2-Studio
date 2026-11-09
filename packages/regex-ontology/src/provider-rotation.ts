import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { z } from "zod";

import { loadOntologyDatabase } from "./loader.js";

export const PROVIDER_ROTATION_AMENDMENT_FILENAME =
  "EDGAR_REGISTRY_PROVIDER_ROTATION_AMENDMENT.v1.json";
export const PROVIDER_ROTATION_AMENDMENT_SHA256 =
  "b832fc2523a9b7103ec0c51d09560c21ca7e2e7aa6a6441bd0a1c51e5891ffbc";
export const PROVIDER_ROTATION_AMENDMENT_BYTES = 2_166;
export const PROVIDER_ROTATION = ["openai", "claude", "xai"] as const;

export type GenerationProvider = (typeof PROVIDER_ROTATION)[number];

const checksumSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const providerSchema = z.enum(PROVIDER_ROTATION);

const providerRotationAmendmentSchema = z
  .object({
    schema_version: z.literal("agng-edgar-registry-provider-rotation-amendment-v1"),
    amendment_id: z.literal("edgar-registry-provider-rotation-amendment"),
    amendment_version: z.literal("1.0.0"),
    status: z.literal("BINDING"),
    authorized_on: z.literal("2026-10-16"),
    authorization: z
      .object({
        basis: z.literal("owner_direct_instruction"),
        instruction: z.string().trim().min(1),
      })
      .strict(),
    base_canon: z
      .object({
        canon_id: z.literal("edgar-registry-derivation-canon"),
        canon_version: z.literal("1.0.0"),
        path: z.literal("knowledge/regex/canon/EDGAR_REGISTRY_DERIVATION_CANON.v1.json"),
        sha256: z.literal("b215537ba6f915d83884236487b85d28a6ccf4a5e0b73f8e6b99f40e09fd5c5b"),
        bytes: z.literal(4_977),
      })
      .strict(),
    supersession: z
      .object({
        rule_id: z.literal("EDC-02"),
        scope: z.string().trim().min(1),
        preserved_requirements: z.array(z.string().trim().min(1)).min(4),
        preserved_base_bytes: z.literal(true),
      })
      .strict(),
    provider_rotation: z
      .object({
        order: z.tuple([z.literal("openai"), z.literal("claude"), z.literal("xai")]),
        display_names: z
          .object({
            openai: z.literal("OpenAI Codex"),
            claude: z.literal("Anthropic Claude"),
            xai: z.literal("xAI Grok"),
          })
          .strict(),
        one_provider_per_run: z.literal(true),
        mixed_provider_run_forbidden: z.literal(true),
        ledger: z.literal("knowledge/regex/canon/provider-alternation.jsonl"),
        effective_from_run_index: z.literal(8),
        continuity: z
          .object({
            prior_run_index: z.literal(7),
            prior_provider: z.literal("openai"),
            next_provider: z.literal("claude"),
          })
          .strict(),
      })
      .strict(),
    enforcement: z
      .object({
        level: z.literal("BINDING_CANON_AMENDMENT"),
        on_violation: z.string().trim().min(1),
        non_authorities: z.array(z.string().trim().min(1)).min(2),
      })
      .strict(),
  })
  .strict();

const ledgerEntrySchema = z
  .object({
    run_index: z.number().int().positive(),
    provider: providerSchema,
  })
  .passthrough();

export interface ProviderRotationState {
  amendmentSha256: string;
  journalSha256: string;
  lastProvider: GenerationProvider;
  lastRunIndex: number;
  nextProvider: GenerationProvider;
  nextRunIndex: number;
}

export interface CompletedGenerationRun {
  runId: string;
  provider: GenerationProvider;
  startedAtUtc: string;
  completedAtUtc: string;
  artifact: string;
  registrySha256: string;
  graphifyQueries: string[];
  status: string;
}

function digest(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function nextGenerationProvider(provider: GenerationProvider): GenerationProvider {
  const index = PROVIDER_ROTATION.indexOf(provider);
  return PROVIDER_ROTATION[(index + 1) % PROVIDER_ROTATION.length]!;
}

export function loadProviderRotationState(baseDatabasePath?: string): ProviderRotationState {
  const start = baseDatabasePath ?? loadOntologyDatabase().path;
  const canonDirectory = join(dirname(start), "canon");
  const amendmentBytes = readFileSync(join(canonDirectory, PROVIDER_ROTATION_AMENDMENT_FILENAME));
  if (amendmentBytes.byteLength !== PROVIDER_ROTATION_AMENDMENT_BYTES) {
    throw new Error(
      `Provider-rotation amendment byte mismatch: expected ${PROVIDER_ROTATION_AMENDMENT_BYTES}, received ${amendmentBytes.byteLength}.`,
    );
  }
  const amendmentSha256 = digest(amendmentBytes);
  if (amendmentSha256 !== PROVIDER_ROTATION_AMENDMENT_SHA256) {
    throw new Error(
      `Provider-rotation amendment checksum mismatch: expected ${PROVIDER_ROTATION_AMENDMENT_SHA256}, received ${amendmentSha256}.`,
    );
  }
  const amendment = providerRotationAmendmentSchema.parse(
    JSON.parse(amendmentBytes.toString("utf8")) as unknown,
  );

  const baseCanonBytes = readFileSync(
    join(canonDirectory, "EDGAR_REGISTRY_DERIVATION_CANON.v1.json"),
  );
  if (
    baseCanonBytes.byteLength !== amendment.base_canon.bytes ||
    digest(baseCanonBytes) !== amendment.base_canon.sha256
  ) {
    throw new Error("The provider-rotation amendment's base derivation canon does not match disk.");
  }

  const journalPath = join(canonDirectory, "provider-alternation.jsonl");
  const journalBytes = readFileSync(journalPath);
  const journalSha256 = digest(journalBytes);
  const sidecar = readFileSync(`${journalPath}.sha256`, "utf8").trim().split(/\s+/u)[0];
  if (sidecar !== journalSha256 || !checksumSchema.safeParse(sidecar).success) {
    throw new Error("Provider-alternation journal checksum sidecar does not match the journal.");
  }
  const entries = journalBytes
    .toString("utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => ledgerEntrySchema.parse(JSON.parse(line) as unknown));
  if (entries.length === 0) throw new Error("Provider-alternation journal is empty.");

  for (let index = 1; index < entries.length; index += 1) {
    const previous = entries[index - 1]!;
    const current = entries[index]!;
    if (current.run_index !== previous.run_index + 1) {
      throw new Error("Provider-alternation journal run indexes are not contiguous.");
    }
    if (current.run_index >= amendment.provider_rotation.effective_from_run_index) {
      const expected = nextGenerationProvider(previous.provider);
      if (current.provider !== expected) {
        throw new Error(
          `EDC-02 provider rotation mismatch at run ${current.run_index}: expected ${expected}, received ${current.provider}.`,
        );
      }
    }
  }

  const continuity = amendment.provider_rotation.continuity;
  const continuityEntry = entries.find((entry) => entry.run_index === continuity.prior_run_index);
  if (continuityEntry?.provider !== continuity.prior_provider) {
    throw new Error("Provider-rotation amendment continuity anchor does not match the journal.");
  }
  const last = entries.at(-1)!;
  return {
    amendmentSha256,
    journalSha256,
    lastProvider: last.provider,
    lastRunIndex: last.run_index,
    nextProvider: nextGenerationProvider(last.provider),
    nextRunIndex: last.run_index + 1,
  };
}

export function assertGenerationProviderTurn(
  provider: GenerationProvider,
  baseDatabasePath?: string,
): ProviderRotationState {
  const state = loadProviderRotationState(baseDatabasePath);
  if (provider !== state.nextProvider) {
    throw new Error(
      `EDC-02 provider turn mismatch: run ${state.nextRunIndex} requires ${state.nextProvider}, received ${provider}.`,
    );
  }
  return state;
}

export function recordCompletedGenerationRun(
  run: CompletedGenerationRun,
  baseDatabasePath?: string,
): ProviderRotationState {
  const start = baseDatabasePath ?? loadOntologyDatabase().path;
  const canonDirectory = join(dirname(start), "canon");
  const journalPath = join(canonDirectory, "provider-alternation.jsonl");
  const lockPath = `${journalPath}.lock`;
  const lock = openSync(lockPath, "wx");
  const temporaryJournalPath = `${journalPath}.${process.pid}.tmp`;
  const temporarySidecarPath = `${journalPath}.sha256.${process.pid}.tmp`;
  let recordedState: ProviderRotationState | undefined;
  let failure: unknown;
  try {
    const state = assertGenerationProviderTurn(run.provider, start);
    const existing = readFileSync(journalPath, "utf8");
    const entry = {
      run_index: state.nextRunIndex,
      run_id: run.runId,
      provider: run.provider,
      prior_provider: state.lastProvider,
      started_at_utc: run.startedAtUtc,
      completed_at_utc: run.completedAtUtc,
      artifact: run.artifact,
      registry_sha256: run.registrySha256,
      graphify_queries: run.graphifyQueries,
      generation_provider_rotation_satisfied: true,
      provider_rotation_amendment_sha256: state.amendmentSha256,
      prior_journal_sha256: state.journalSha256,
      status: run.status,
    };
    const updated = `${existing}${JSON.stringify(entry)}\n`;
    const updatedDigest = digest(updated);
    writeFileSync(temporaryJournalPath, updated, { encoding: "utf8", flag: "wx" });
    writeFileSync(temporarySidecarPath, `${updatedDigest}  provider-alternation.jsonl\n`, {
      encoding: "utf8",
      flag: "wx",
    });
    renameSync(temporaryJournalPath, journalPath);
    renameSync(temporarySidecarPath, `${journalPath}.sha256`);
    recordedState = loadProviderRotationState(start);
  } catch (error) {
    failure = error;
  }
  closeSync(lock);
  for (const temporaryPath of [temporaryJournalPath, temporarySidecarPath, lockPath]) {
    try {
      unlinkSync(temporaryPath);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
        failure ??= error;
      }
    }
  }
  if (failure) {
    throw failure instanceof Error
      ? failure
      : new Error("Provider generation run recording failed with a non-Error value.");
  }
  if (!recordedState) throw new Error("Provider generation run was not recorded.");
  return recordedState;
}
