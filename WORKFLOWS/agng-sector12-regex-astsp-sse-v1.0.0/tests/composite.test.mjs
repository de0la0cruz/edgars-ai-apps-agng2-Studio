import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildCompositeRuntimeIdentity } from "../src/composite.mjs";

test("composite identity is ordered and binds every parser/model component", async () => {
  const projection = JSON.parse(
    await readFile(
      new URL("../knowledge/regular-exchange/base-projection.v1.json", import.meta.url),
      "utf8",
    ),
  );
  const components = [
    {
      order: 0,
      kind: "immutable_base",
      id: "base",
      version: "v1",
      sha256: projection.sourceRegistry.sha256,
    },
    { order: 1, kind: "field_modulation", id: "field", version: "1.0.0", sha256: "1".repeat(64) },
    { order: 2, kind: "seed_terminology", id: "seed", version: "1.0.0", sha256: "2".repeat(64) },
    {
      order: 3,
      kind: "corpus17_correction",
      id: "corpus17",
      version: "1.0.0",
      sha256: "3".repeat(64),
    },
  ];
  const identity = buildCompositeRuntimeIdentity({
    projection,
    components,
    parserProfileSha256: "4".repeat(64),
    chunkerProfileSha256: "5".repeat(64),
    embeddingProfileSha256: "6".repeat(64),
  });
  assert.match(identity.runtimeIdentityId, /^s12runtime_[0-9a-f]{32}$/u);
  assert.equal(identity.orderedOntologyComponents.length, 4);
  assert.throws(
    () =>
      buildCompositeRuntimeIdentity({
        projection,
        components: [...components].reverse(),
        parserProfileSha256: "4".repeat(64),
        chunkerProfileSha256: "5".repeat(64),
      }),
    /ORDER/u,
  );
});
