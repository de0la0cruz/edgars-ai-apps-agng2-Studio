import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { ontologySchema, type OntologyDatabase } from "./schema.js";

export const ONTOLOGY_DATABASE_SHA256 =
  "6282609efd8f88126b6cf4d7b81e82fa49b95d1125a98b21f51aacde7c5ee9d9";
export const ONTOLOGY_DATABASE_FILENAME =
  "Phenomenological_Differential_Topologics_Regex_Database.json";

export interface LoadedOntology {
  database: OntologyDatabase;
  checksum: string;
  path: string;
  schemaVersion: "2026-07-13";
}

export function findOntologyDatabase(startDirectory = process.cwd()): string {
  let current = resolve(startDirectory);
  for (;;) {
    const candidate = join(current, "knowledge", "regex", ONTOLOGY_DATABASE_FILENAME);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error(`Could not locate knowledge/regex/${ONTOLOGY_DATABASE_FILENAME}.`);
}

export function loadOntologyDatabase(path = findOntologyDatabase()): LoadedOntology {
  const bytes = readFileSync(path);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  if (checksum !== ONTOLOGY_DATABASE_SHA256) {
    throw new Error(
      `Ontology checksum mismatch: expected ${ONTOLOGY_DATABASE_SHA256}, received ${checksum}.`,
    );
  }
  const parsed: unknown = JSON.parse(bytes.toString("utf8"));
  const database = ontologySchema.parse(parsed);
  return { database, checksum, path, schemaVersion: "2026-07-13" };
}
