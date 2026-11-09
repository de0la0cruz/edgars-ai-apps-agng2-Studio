import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { ONTOLOGY_DATABASE_SHA256, loadOntologyDatabase } from "../src/loader.js";
import { loadDefaultSourceFolderOverlays } from "../src/source-folder.js";
import {
  C18_NOTGOD_V5_FILENAME,
  C18_NOTGOD_V5_SOURCE_SHA256,
  LIBRARY_ARCHIVE_CATALOG_SHA256,
  LIBRARY_ARCHIVE_ID,
  LIBRARY_FOUNDATION_FILE_COUNT,
  LIBRARY_REGISTRY_SHA256,
  findRegexArchiveDirectory,
  loadRegexArchiveCatalog,
  loadRegexLibrarySuiteRegistry,
} from "../src/library.js";

const loadedBase = loadOntologyDatabase();

describe("REGEX Library / Suite / Registry", () => {
  it("archives C01–C18 including NotGod v5 as history, not as the live pin", () => {
    const archive = loadRegexArchiveCatalog(loadedBase.path);
    expect(archive.status).toBe("archived_history_not_live_foundation");
    expect(archive.archive_id).toBe(LIBRARY_ARCHIVE_ID);
    expect(archive.sources).toHaveLength(18);
    expect(archive.sources.map((source) => source.corpus_id)).toEqual(
      Array.from({ length: 18 }, (_, index) => `C${String(index + 1).padStart(2, "0")}`),
    );
    const c18 = archive.sources[17];
    expect(c18).toMatchObject({
      corpus_id: "C18",
      filename: C18_NOTGOD_V5_FILENAME,
      source_sha256: C18_NOTGOD_V5_SOURCE_SHA256,
    });
    expect(
      archive.compiled_layer_identities.every((layer) => layer.live_source_pin === false),
    ).toBe(true);
    const catalogPath = join(
      findRegexArchiveDirectory(loadedBase.path),
      "C01_C18_ARCHIVED_PINNED_CONTRACT.v1.json",
    );
    expect(createHash("sha256").update(readFileSync(catalogPath)).digest("hex")).toBe(
      LIBRARY_ARCHIVE_CATALOG_SHA256,
    );
  });

  it("preserves the exact registry build snapshot without capping the growing archive", () => {
    const { registry, checksum } = loadRegexLibrarySuiteRegistry(loadedBase.path);
    expect(checksum).toBe(LIBRARY_REGISTRY_SHA256);
    expect(registry.live_foundation.kind).toBe("regex_source_291");
    expect(registry.live_foundation.file_count).toBe(LIBRARY_FOUNDATION_FILE_COUNT);
    expect(registry.archived_history.status).toBe("archived_not_live_pin");
    const [overlay] = loadDefaultSourceFolderOverlays(loadedBase.path);
    expect(registry.live_foundation.sources).toHaveLength(LIBRARY_FOUNDATION_FILE_COUNT);
    // Both immutable artifacts are checksum-verified by their loaders. Compare their
    // complete revision manifests, not today's directory against an August snapshot.
    const identity = (source: { filename: string; sha256: string; bytes: number }) => ({
      filename: source.filename,
      sha256: source.sha256,
      bytes: source.bytes,
    });
    expect(registry.live_foundation.sources.map(identity)).toEqual(
      overlay?.overlay.sources.map(identity),
    );
    const livePins = registry.suite.layers.filter((layer) => layer.live_source_pin);
    expect(livePins).toHaveLength(1);
    expect(livePins[0]?.id).toBe("regex-source-291");
  });

  it("leaves the three preserved ontology artifacts byte-identical", () => {
    const knowledge = dirname(loadedBase.path);
    const preserved = {
      "Phenomenological_Differential_Topologics_Regex_Database.json":
        "6282609efd8f88126b6cf4d7b81e82fa49b95d1125a98b21f51aacde7c5ee9d9",
      "Phenomenological_Differential_Topologics_Terms.txt":
        "673675af7ff6658ba350dacc3bde1d28917ba20a2df025db8d53926845d14607",
      "Phenomenological_Differential_Topologics_Regex_Guide.md":
        "c7730916ae1819045feb410a2172cb1280b8c5dd7f113a259b6655826936efcc",
    };
    for (const [filename, expected] of Object.entries(preserved)) {
      const digest = createHash("sha256")
        .update(readFileSync(join(knowledge, filename)))
        .digest("hex");
      expect(digest, filename).toBe(expected);
    }
    expect(loadedBase.checksum).toBe(ONTOLOGY_DATABASE_SHA256);
  });

  it("keeps register discipline: hits are lexical correspondences, not truth verdicts", () => {
    const { registry } = loadRegexLibrarySuiteRegistry(loadedBase.path);
    expect(
      registry.register_discipline.corpus_names_are_lexical_correspondences_not_truth_verdicts,
    ).toBe(true);
    expect(registry.register_discipline.no_fifteenth_category).toBe(true);
    expect(registry.load.function).toBe("loadRegexLibrarySuiteRegistry");
    expect(registry.load.recipe).toContain("loadRegexLibrarySuiteRegistry");
  });
});
