import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  buildEngineRegistryExchangeProjection,
  materializeEngineRegistryExchangeProjection,
  verifyEngineRegistryExchangeProjection,
} from "../src/engine-registry-v1.mjs";
import { sha256 } from "../src/canonical.mjs";

const sourcePath = fileURLToPath(
  new URL("../../../REGEX GENERATIONS/REGISTRY/registry.yaml", import.meta.url),
);
const expectedSourceSha256 = "68da53e1c415a157db5ebe966896b7e0cee97164c77153f97b73a9f5a73527a5";

test("engine-registry-v1 builds a current-source exchange mapping without mutation", async () => {
  const sourceBytes = await readFile(sourcePath);
  const before = sha256(sourceBytes);
  const projection = buildEngineRegistryExchangeProjection(sourceBytes, {
    expectedSha256: expectedSourceSha256,
    filename: "REGEX GENERATIONS/REGISTRY/registry.yaml",
  });

  assert.equal(before, expectedSourceSha256);
  assert.equal(projection.sourceRegistry.schema, "engine-registry-v1");
  assert.equal(projection.sourceRegistry.sizeBytes, 218543);
  assert.equal(projection.parity.declaredCoreCount, 168);
  assert.equal(projection.parity.observedCoreCount, 168);
  assert.equal(projection.parity.unmappedCoreCount, 0);
  assert.equal(projection.coreToExchange.length, 168);
  assert.equal(
    new Set(projection.coreToExchange.flatMap((item) => item.exchangeIds)).size,
    projection.entries.length,
  );
  assert.ok(projection.entries.length > projection.parity.observedCoreCount);
  assert.equal(sha256(await readFile(sourcePath)), before);
});

test("engine-registry-v1 projection reproduction is deterministic", async () => {
  const sourceBytes = await readFile(sourcePath);
  const first = buildEngineRegistryExchangeProjection(sourceBytes, {
    expectedSha256: expectedSourceSha256,
  });
  const second = buildEngineRegistryExchangeProjection(sourceBytes, {
    expectedSha256: expectedSourceSha256,
    filename: "/a/different/host/path/registry.yaml",
  });
  assert.deepEqual(first, second);
  assert.equal(
    verifyEngineRegistryExchangeProjection(sourceBytes, first, {
      expectedSha256: expectedSourceSha256,
    }).state,
    "REGULAR_EXCHANGE_ENGINE_V1_PROJECTION_VERIFIED",
  );
});

test("engine-registry-v1 derives literal surface entries from bound source patterns", async () => {
  const sourceBytes = await readFile(sourcePath);
  const surfaces = [
    "pornotheological",
    "Pornotheological",
    "parareal register",
    "parareally",
    "parareal level",
    "Parareally",
    "parareal world",
    "parareal association",
    "parareality",
    "nonreplacement",
  ];
  const projection = buildEngineRegistryExchangeProjection(sourceBytes, {
    expectedSha256: expectedSourceSha256,
    literalSurfaces: surfaces,
  });
  assert.equal(projection.sourceRegistry.sha256, expectedSourceSha256);
  assert.equal(projection.literalSurfaceMapping.status, "DERIVED_FROM_BOUND_SOURCE_PATTERNS");
  assert.equal(projection.literalSurfaceMapping.surfaces.length, 10);
  assert.equal(projection.parity.literalSurfaceCount, 10);
  assert.equal(projection.parity.literalMappingEntryCount, 9);
  const parareality = projection.literalSurfaceMapping.surfaces.find(
    (item) => item.surface === "parareality",
  );
  assert.deepEqual(
    parareality.mappings.map((item) => item.coreId),
    ["NG-CORE-0130", "NG-CORE-0131"],
  );
  assert.equal(
    verifyEngineRegistryExchangeProjection(sourceBytes, projection, {
      expectedSha256: expectedSourceSha256,
      literalSurfaces: surfaces,
    }).state,
    "REGULAR_EXCHANGE_ENGINE_V1_PROJECTION_VERIFIED",
  );
});

test("engine-registry-v1 rejects a literal surface absent from source patterns", async () => {
  const sourceBytes = await readFile(sourcePath);
  assert.throws(
    () =>
      buildEngineRegistryExchangeProjection(sourceBytes, {
        expectedSha256: expectedSourceSha256,
        literalSurfaces: ["not-authorized-by-registry"],
      }),
    /ENGINE_LITERAL_SURFACE_NOT_AUTHORIZED_BY_SOURCE/u,
  );
});

test("engine-registry-v1 rejects the historical JSON digest", async () => {
  const sourceBytes = await readFile(sourcePath);
  assert.throws(
    () =>
      buildEngineRegistryExchangeProjection(sourceBytes, {
        expectedSha256: "6282609efd8f88126b6cf4d7b81e82fa49b95d1125a98b21f51aacde7c5ee9d9",
      }),
    /SOURCE_DIGEST_MISMATCH/u,
  );
});

test("engine-registry-v1 rejects a core-count mismatch", () => {
  const yaml = [
    "schema: engine-registry-v1",
    'generated: "2026-08-19T23:39:47Z"',
    "authority: test@1.0.0",
    "core_count: 2",
    "cores:",
    "  - id: NG-CORE-0001",
    "    name: First",
    "    patterns:",
    "      - First",
    "    pattern_family: []",
    "    locked_terminology:",
    "      - First",
  ].join("\n");
  assert.throws(
    () => buildEngineRegistryExchangeProjection(Buffer.from(yaml)),
    /CORE_COUNT_MISMATCH/u,
  );
});

test("engine-registry-v1 materializes a digest-addressed read-only projection", async () => {
  const yaml = [
    "schema: engine-registry-v1",
    'generated: "2026-08-19T23:39:47Z"',
    "authority: test@1.0.0",
    "core_count: 1",
    "cores:",
    "  - id: NG-CORE-0001",
    "    name: First",
    "    patterns:",
    "      - First",
    "    pattern_family:",
    "      - Family",
    "    locked_terminology:",
    "      - Locked",
  ].join("\n");
  const outputRoot = await mkdtemp(join(tmpdir(), "agng-s12a-engine-"));
  let materialized;
  try {
    materialized = await materializeEngineRegistryExchangeProjection(Buffer.from(yaml), {
      outputRoot,
    });
    const repeat = await materializeEngineRegistryExchangeProjection(Buffer.from(yaml), {
      outputRoot,
    });
    assert.equal(
      materialized.state,
      "REGULAR_EXCHANGE_ENGINE_V1_PROJECTION_MATERIALIZED_READ_ONLY",
    );
    assert.equal(repeat.state, "REGULAR_EXCHANGE_ENGINE_V1_PROJECTION_ALREADY_MATERIALIZED");
    assert.match(
      materialized.projectionPath,
      new RegExp(`/${materialized.projectionSha256}/projection\\.json$`, "u"),
    );
    assert.equal((await stat(materialized.projectionPath)).mode & 0o777, 0o444);
    assert.equal((await stat(materialized.sidecarPath)).mode & 0o777, 0o444);
    assert.equal(
      JSON.parse(await readFile(materialized.projectionPath, "utf8")).parity.exchangeEntryCount,
      4,
    );
  } finally {
    if (materialized) await chmod(join(outputRoot, materialized.projectionSha256), 0o755);
    await rm(outputRoot, { recursive: true, force: true });
  }
});
