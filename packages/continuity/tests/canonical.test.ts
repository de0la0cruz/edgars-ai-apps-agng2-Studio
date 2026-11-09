import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  CONTINUITY_CANONICAL_SERIALIZATION,
  PublicCheckpointSchema,
  PublicRepositoryPathSchema,
  PublicRelocationReceiptSchema,
  RelevantInputManifestSchema,
  SensitiveInputClasses,
  TestEvidenceSchema,
  canonicalRecordBytes,
  canonicalRecordSha256,
  parseCanonicalRecord,
} from "../src/index.js";

const projectId = "9c42bab6-b819-4451-b18a-4a066f59333c";
const sha = (character: string): string => character.repeat(64);

function relevantInputManifest() {
  return RelevantInputManifestSchema.parse({
    kind: "agng.continuity.relevant-input-manifest.v1",
    schemaVersion: 1,
    canonicalSerialization: CONTINUITY_CANONICAL_SERIALIZATION,
    digestAlgorithm: "sha256",
    projectId,
    complete: true,
    entries: [
      { inputClass: "TRACKED_TREE", identitySha256: sha("a") },
      { inputClass: "STAGED_INDEX", identitySha256: sha("b") },
      { inputClass: "UNSTAGED_PUBLIC_SOURCE", identitySha256: sha("c") },
      { inputClass: "RELEVANT_UNTRACKED_PUBLIC_SOURCE", identitySha256: sha("d") },
      { inputClass: "IGNORED_GENERATED_PUBLIC_INPUT", identitySha256: sha("e") },
      { inputClass: "LOCATION_SENSITIVE_PUBLIC_INPUT", identitySha256: sha("f") },
    ],
    forbiddenClasses: SensitiveInputClasses,
  });
}

describe("continuity canonical records", () => {
  it("allows source modules named state without admitting a private state root", () => {
    expect(PublicRepositoryPathSchema.parse("apps/web/app/api/state/route.ts")).toBe(
      "apps/web/app/api/state/route.ts",
    );
    expect(() => PublicRepositoryPathSchema.parse("state/bridge-runtime.json")).toThrow(
      /public repository-relative source path/u,
    );
  });

  it("uses sorted keys, exactly one LF, and rejects noncanonical or partial bytes", () => {
    const value = { zebra: 2, alpha: { two: true, one: false } } as const;
    const bytes = canonicalRecordBytes(value);
    expect(bytes.toString("utf8")).toBe('{"alpha":{"one":false,"two":true},"zebra":2}\n');

    expect(parseCanonicalRecord(bytes, RelevantInputManifestSchema.pick({}).passthrough())).toEqual(
      value,
    );
    expect(() =>
      parseCanonicalRecord(
        Buffer.from('{"zebra":2,"alpha":{"one":false,"two":true}}\n'),
        RelevantInputManifestSchema.pick({}).passthrough(),
      ),
    ).toThrow(/canonical JSON encoding/u);
    expect(() =>
      parseCanonicalRecord(
        Buffer.from('{"alpha":{"one":false,"two":true},"zebra":2'),
        RelevantInputManifestSchema.pick({}).passthrough(),
      ),
    ).toThrow();
    expect(() =>
      parseCanonicalRecord(
        Buffer.concat([bytes, Buffer.from("\n")]),
        RelevantInputManifestSchema.pick({}).passthrough(),
      ),
    ).toThrow(/exactly one LF/u);
  });

  it("requires every sensitive class exactly once and binds the full public-input manifest", () => {
    const manifest = relevantInputManifest();
    expect(manifest.forbiddenClasses).toEqual(SensitiveInputClasses);
    expect(() =>
      RelevantInputManifestSchema.parse({
        ...manifest,
        forbiddenClasses: Array.from({ length: 9 }, () => "ENV"),
      }),
    ).toThrow();

    const baseEvidence = {
      kind: "agng.continuity.test-evidence.v1",
      schemaVersion: 1,
      canonicalSerialization: CONTINUITY_CANONICAL_SERIALIZATION,
      digestAlgorithm: "sha256",
      testId: "continuity-canonical",
      commandIdentitySha256: sha("c"),
      exitStatus: 0,
      testedTreeOrDirtyStateSha256: sha("d"),
      relevantInputManifestSha256: canonicalRecordSha256(manifest),
      relevantInputManifest: manifest,
      excludedSensitiveClasses: SensitiveInputClasses,
      lockfileSha256: sha("1"),
      dependencyGraphSha256: sha("e"),
      publicConfigurationFingerprintSha256: null,
      publicConfigurationScope: "PUBLIC_NAMES_AND_NONSECRET_SETTINGS_ONLY",
      schemaMigrationFingerprintSha256: null,
      fixtureSeedSha256: null,
      toolchainIdentitySha256: sha("f"),
      executionIdentities: {
        runtime: sha("2"),
        compiler: sha("3"),
        browser: "NOT_APPLICABLE",
        container: "NOT_APPLICABLE",
        binaryOrImage: "NOT_APPLICABLE",
        environmentHardware: sha("4"),
      },
      startedAt: "2026-07-21T20:00:00.000Z",
      endedAt: "2026-07-21T20:00:01.000Z",
      resultArtifactSha256: sha("5"),
      classification: "PASS",
      claimScope: ["CANONICAL_SERIALIZATION"],
      evidenceClass: "DETERMINISTIC",
      observationAt: null,
      maximumAgeSeconds: null,
      readbackTarget: null,
      freshnessRule: null,
      previousRecordSha256: null,
    } as const;

    expect(TestEvidenceSchema.parse(baseEvidence).classification).toBe("PASS");
    expect(() =>
      TestEvidenceSchema.parse({ ...baseEvidence, relevantInputManifestSha256: sha("0") }),
    ).toThrow(/does not bind/u);
    expect(() =>
      TestEvidenceSchema.parse({ ...baseEvidence, classification: "CENSORED" }),
    ).not.toThrow();
    expect(() => TestEvidenceSchema.parse({ ...baseEvidence, exitStatus: 1 })).toThrow(
      /requires exit status zero/u,
    );
  });

  it("keeps the committed relocation receipt canonical and path-neutral", async () => {
    const receiptPath = path.resolve(
      import.meta.dirname,
      "../../../docs/operations/continuity/agng-storage-decoupling-20260721-g1.public-receipt.v1.json",
    );
    const bytes = await readFile(receiptPath);
    const receipt = parseCanonicalRecord(bytes, PublicRelocationReceiptSchema);
    expect(receipt.status).toBe("ICLOUD_DESKTOP_DECOUPLING_ACCEPTED");
    expect(receipt.externalMutation).toBe(false);
    expect(bytes.toString("utf8")).not.toMatch(
      /Users\/|Mobile Documents|CloudDocs|\.env|sk-[A-Za-z0-9]|gh[pousr]_|-----BEGIN/iu,
    );

    const checkpointBytes = await readFile(
      path.resolve(
        import.meta.dirname,
        "../../../docs/operations/continuity/last-accepted.public-checkpoint.v1.json",
      ),
    );
    const checkpoint = parseCanonicalRecord(checkpointBytes, PublicCheckpointSchema);
    expect(checkpoint.relocationReceiptSha256).toBe(canonicalRecordSha256(receipt));
    expect(checkpoint.externalMutation).toBe(false);
    expect(checkpointBytes.toString("utf8")).not.toMatch(
      /Users\/|Mobile Documents|CloudDocs|\.env|sk-[A-Za-z0-9]|gh[pousr]_|-----BEGIN/iu,
    );
  });
});
