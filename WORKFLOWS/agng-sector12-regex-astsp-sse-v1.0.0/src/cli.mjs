#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { atomicWrite, canonicalJson, sha256 } from "./canonical.mjs";
import { writeSynthesisCandidate } from "./candidate.mjs";
import { runDoctor } from "./doctor.mjs";
import { createDeterministicTestEmbedder, createOllamaEmbedder } from "./embedding.mjs";
import { indexCorpus } from "./indexer.mjs";
import { acquireSingleWriterLock } from "./lock.mjs";
import { hybridQuery } from "./query.mjs";
import { buildEngineRegistryExchangeProjection, materializeEngineRegistryExchangeProjection, verifyEngineRegistryExchangeProjection } from "./engine-registry-v1.mjs";
import { buildRegularExchangeProjection, SOURCE_REGISTRY_SHA256, verifyProjection } from "./registry.mjs";
import { parseStrictJson, publicError } from "./security.mjs";
import { Sector12Store } from "./store.mjs";

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith("--")) throw new Error(`UNEXPECTED_ARGUMENT:${token}`);
    const key = token.slice(2);
    if (rest[index + 1] && !rest[index + 1].startsWith("--")) flags[key] = rest[++index];
    else flags[key] = true;
  }
  return { command, flags };
}

function required(flags, key) {
  if (typeof flags[key] !== "string" || !flags[key]) throw new Error(`MISSING_FLAG:--${key}`);
  return flags[key];
}

async function readJson(path, label) {
  return parseStrictJson(await readFile(path, "utf8"), label);
}

async function embedderFromFlags(flags) {
  if (flags["test-embeddings"]) return createDeterministicTestEmbedder(Number(flags.dimensions ?? 32));
  if (flags["embedding-profile"]) return createOllamaEmbedder(await readJson(flags["embedding-profile"], "embedding profile"));
  return null;
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  if (command === "doctor") {
    return runDoctor({ sourceRegistryPath: flags["source-registry"], expectedSourceSha256: flags["expected-source-sha256"] ?? SOURCE_REGISTRY_SHA256 });
  }
  if (command === "project-registry") {
    const sourcePath = resolve(required(flags, "source"));
    const outPath = resolve(required(flags, "out"));
    const before = await readFile(sourcePath);
    const projection = buildRegularExchangeProjection(before, { expectedSha256: flags["expected-sha256"] ?? SOURCE_REGISTRY_SHA256 });
    await atomicWrite(outPath, canonicalJson(projection), 0o644);
    const after = await readFile(sourcePath);
    if (sha256(before) !== sha256(after)) throw new Error("SOURCE_REGISTRY_CHANGED_DURING_PROJECTION");
    return verifyProjection(after, projection, { expectedSha256: flags["expected-sha256"] ?? SOURCE_REGISTRY_SHA256 });
  }
  if (command === "verify-registry") {
    const source = await readFile(required(flags, "source"));
    const projection = await readJson(required(flags, "projection"), "Regular Exchange projection");
    return verifyProjection(source, projection, { expectedSha256: flags["expected-sha256"] ?? SOURCE_REGISTRY_SHA256 });
  }
  if (command === "verify-engine-registry") {
    const sourcePath = resolve(required(flags, "source"));
    const expectedSha256 = required(flags, "expected-sha256");
    const source = await readFile(sourcePath);
    const projection = buildEngineRegistryExchangeProjection(source, { expectedSha256, filename: sourcePath });
    return { ...verifyEngineRegistryExchangeProjection(source, projection, { expectedSha256, filename: sourcePath }), parity: projection.parity, projectionId: projection.projectionId };
  }
  if (command === "project-engine-registry") {
    const sourcePath = resolve(required(flags, "source"));
    const expectedSha256 = required(flags, "expected-sha256");
    const source = await readFile(sourcePath);
    return materializeEngineRegistryExchangeProjection(source, {
      expectedSha256,
      filename: sourcePath,
      outputRoot: required(flags, "out-root")
    });
  }
  if (command === "init") {
    const projection = await readJson(required(flags, "projection"), "Regular Exchange projection");
    const db = resolve(required(flags, "db"));
    const lock = await acquireSingleWriterLock(dirname(db));
    const store = new Sector12Store(db);
    try { return { state: "RUNTIME_INITIALIZED_NOT_ACTIVATED", projectionSha256: store.bindProjection(projection), databasePath: db }; }
    finally { store.close(); await lock.release(); }
  }
  if (command === "index") {
    const projection = await readJson(required(flags, "projection"), "Regular Exchange projection");
    const db = resolve(required(flags, "db"));
    const lock = await acquireSingleWriterLock(dirname(db));
    const store = new Sector12Store(db);
    try {
      return await indexCorpus({ store, projection, corpusRoot: required(flags, "corpus"), embedder: await embedderFromFlags(flags), maxChunkChars: Number(flags["max-chars"] ?? 2400) });
    } finally { store.close(); await lock.release(); }
  }
  if (command === "query") {
    const projection = await readJson(required(flags, "projection"), "Regular Exchange projection");
    const databasePath = resolve(required(flags, "db"));
    const lock = await acquireSingleWriterLock(dirname(databasePath));
    const store = new Sector12Store(databasePath);
    try { return await hybridQuery({ store, projection, query: required(flags, "text"), embedder: await embedderFromFlags(flags), limit: Number(flags.limit ?? 12) }); }
    finally { store.close(); await lock.release(); }
  }
  if (command === "spark-candidate") {
    const databasePath = resolve(required(flags, "db"));
    const lock = await acquireSingleWriterLock(dirname(databasePath));
    const store = new Sector12Store(databasePath);
    try {
      const content = await readFile(required(flags, "content-file"), "utf8");
      return await writeSynthesisCandidate({ store, queryId: required(flags, "query-id"), content, corpusRoot: required(flags, "corpus"), outputRoot: required(flags, "output-root"), outputPath: required(flags, "out") });
    } finally { store.close(); await lock.release(); }
  }
  if (command === "verify-runtime") {
    const store = new Sector12Store(resolve(required(flags, "db")), { readOnly: true });
    try { return store.verifyIntegrity(); } finally { store.close(); }
  }
  throw new Error("USAGE: agng-sector12 <doctor|project-registry|verify-registry|verify-engine-registry|project-engine-registry|init|index|query|spark-candidate|verify-runtime> [flags]");
}

try {
  process.stdout.write(`${JSON.stringify(await main(), null, 2)}\n`);
} catch (error) {
  process.stderr.write(`${JSON.stringify({ state: "SECTOR12_COMMAND_FAILED", error: publicError(error) })}\n`);
  process.exitCode = 1;
}
