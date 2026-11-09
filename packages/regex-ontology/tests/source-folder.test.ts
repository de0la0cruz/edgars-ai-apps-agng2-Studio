import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { ONTOLOGY_DATABASE_SHA256, loadOntologyDatabase } from "../src/loader.js";
import { RegexOntology } from "../src/ontology.js";
import {
  SOURCE_FOLDER_FILE_COUNT,
  SOURCE_FOLDER_OVERLAY_SHA256,
  findSourceFolderDirectory,
  loadDefaultSourceFolderOverlays,
  loadSourceFolderManifest,
} from "../src/source-folder.js";

const loadedBase = loadOntologyDatabase();
const context = { documentId: "doc-source-folder", revisionId: "rev-source-folder" };
const sourceFolderDirectory = findSourceFolderDirectory(loadedBase.path);

describe("REGEX SOURCE 291-file comprehensive calibration overlay", () => {
  it("preserves all historical snapshot members without asserting current archive cardinality", () => {
    const [loaded] = loadDefaultSourceFolderOverlays(loadedBase.path);
    expect(loaded?.overlay.sources).toHaveLength(SOURCE_FOLDER_FILE_COUNT);
    const overlayNames = loaded?.overlay.sources.map((source) => source.filename).sort();
    expect(new Set(overlayNames).size).toBe(SOURCE_FOLDER_FILE_COUNT);
    expect(loaded?.checksum).toBe(SOURCE_FOLDER_OVERLAY_SHA256);
    for (const source of loaded?.overlay.sources ?? []) {
      expect(source.sha256).toMatch(/^[a-f0-9]{64}$/u);
      expect(source.bytes).toBeGreaterThan(0);
    }
  });

  it("leaves preserved ontology artifacts and pinned layers byte-identical", () => {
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
    const { manifest } = loadSourceFolderManifest(sourceFolderDirectory);
    expect(manifest.overlays[0]?.sha256).toBe(SOURCE_FOLDER_OVERLAY_SHA256);
  });

  it("matches new Holobrain and para-real headings without promoting generic nouns", () => {
    const ontology = new RegexOntology(loadedBase);
    const [holo] = ontology.match("Reposition HoloGenesis as a civic OS.", context);
    expect(holo).toMatchObject({
      canonicalTerm: "HoloGenesis",
      origin: "source_folder_calibration",
      componentId: "regex-source-291-calibration",
    });
    const prompt = ontology
      .match("A Para-real prompt is written here.", context)
      .find((match) => match.canonicalTerm === "Para-real prompt");
    expect(prompt).toMatchObject({
      canonicalTerm: "Para-real prompt",
      origin: "source_folder_calibration",
    });
    const bitcoin = ontology.match("JS VIII Book 1 Holographic Bitcoin is a title.", context);
    expect(bitcoin.some((match) => match.canonicalTerm === "Holographic Bitcoin")).toBe(true);
    const genericMonad = ontology.match("The monad remains unpromoted here.", context);
    expect(
      genericMonad.some(
        (match) =>
          match.origin === "source_folder_calibration" &&
          match.canonicalTerm.toLowerCase() === "the monad",
      ),
    ).toBe(false);
  });

  it("leaves the bound TET and Transcendental surfaces unoverwritten", () => {
    const ontology = new RegexOntology(loadedBase);
    const matches = ontology.match(
      "Extract one idea from Transcendental Encryption Theory.",
      context,
    );
    expect(matches.some((match) => match.matchedSurfaceForm.includes("Encryption Theory"))).toBe(
      true,
    );
    expect(
      ontology.sourceFolderOverlays[0]?.terms.some(
        (term) => term.canonical_term === "Transcendent Encryption Theory",
      ),
    ).toBe(false);
  });

  it("can be disabled without unloading seed or field-modulation layers", () => {
    const enabled = new RegexOntology(loadedBase);
    const disabled = new RegexOntology(loadedBase, { sourceFolderOverlays: [] });
    expect(disabled.sourceFolderOverlays).toHaveLength(0);
    expect(disabled.runtimeChecksum).not.toBe(enabled.runtimeChecksum);
    expect(disabled.overlays).toHaveLength(enabled.overlays.length);
    expect(disabled.terminologyComponents).toHaveLength(enabled.terminologyComponents.length);
  });
});
