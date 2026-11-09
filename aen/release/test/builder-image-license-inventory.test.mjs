import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { existsSync, readFileSync } from "node:fs";
import process from "node:process";
import test from "node:test";

import {
  PINNED_BUILDER_IMAGE,
  verifyBuilderImageArchiveBuffersForTestOnly,
} from "../scripts/builder-image-archive.mjs";
import {
  capturePinnedGoDistributionLicenseInventory,
  inspectGoDistributionLicenseLayersForTestOnly,
  PINNED_GO_DISTRIBUTION_LICENSE_INPUT_SET_SHA256,
  PINNED_GO_DISTRIBUTION_LICENSE_INPUTS,
} from "../scripts/builder-image-license-inventory.mjs";
import { sha256 } from "../scripts/lib.mjs";

const SPECIMEN =
  process.env.AGNG_BUILDER_IMAGE_SPECIMEN ??
  "/private/tmp/agng-builder-specimen-2d07219/golang.tar";
const EXPECTED_PINNED_SET_SHA256 =
  "ae22947fda273c9c469a6b33ffbb68f234f1fc4100595b9b9c8dad5119f42f42";

function octal(value, bytes) {
  return `${value.toString(8).padStart(bytes - 1, "0")}\0`;
}

function splitUstarPath(value) {
  if (Buffer.byteLength(value, "utf8") <= 100) return { name: value, prefix: "" };
  for (
    let separator = value.lastIndexOf("/");
    separator > 0;
    separator = value.lastIndexOf("/", separator - 1)
  ) {
    const prefix = value.slice(0, separator);
    const name = value.slice(separator + 1);
    if (Buffer.byteLength(prefix, "utf8") <= 155 && Buffer.byteLength(name, "utf8") <= 100) {
      return { name, prefix };
    }
  }
  throw new Error(`test path cannot be represented in ustar: ${value}`);
}

function tarHeader(entry) {
  const header = Buffer.alloc(512);
  const type = entry.type ?? "0";
  const directory = type === "5";
  const rawPath = directory && !entry.path.endsWith("/") ? `${entry.path}/` : entry.path;
  const { name, prefix } = splitUstarPath(rawPath);
  Buffer.from(name, "utf8").copy(header, 0);
  Buffer.from(prefix, "utf8").copy(header, 345);
  header.write(octal(directory ? 0o755 : 0o644, 8), 100, "ascii");
  header.write(octal(0, 8), 108, "ascii");
  header.write(octal(0, 8), 116, "ascii");
  header.write(octal(entry.body?.byteLength ?? 0, 12), 124, "ascii");
  header.write(octal(0, 12), 136, "ascii");
  header.fill(0x20, 148, 156);
  header[156] = type.charCodeAt(0);
  if (entry.link !== undefined) Buffer.from(entry.link, "utf8").copy(header, 157);
  Buffer.from("ustar\0", "ascii").copy(header, 257);
  Buffer.from("00", "ascii").copy(header, 263);
  header.write(octal(0, 8), 329, "ascii");
  header.write(octal(0, 8), 337, "ascii");
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return header;
}

function tar(entries) {
  const chunks = [];
  for (const entry of entries) {
    const body = entry.body ?? Buffer.alloc(0);
    chunks.push(tarHeader({ ...entry, body }), body);
    const padding = (512 - (body.byteLength % 512)) % 512;
    if (padding > 0) chunks.push(Buffer.alloc(padding));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

function paxRecord(key, value) {
  const payload = `${key}=${value}\n`;
  let length = Buffer.byteLength(payload, "utf8") + 2;
  for (;;) {
    const candidate = Buffer.from(`${length} ${payload}`, "utf8");
    if (candidate.byteLength === length) return candidate;
    length = candidate.byteLength;
  }
}

function file(path, text) {
  return { path, body: Buffer.from(text, "utf8") };
}

const BASE_ENTRIES = Object.freeze([
  { path: "usr", type: "5" },
  { path: "usr/local", type: "5" },
  { path: "usr/local/go", type: "5" },
  file("usr/local/go/LICENSE", "root license\n"),
  file("usr/local/go/PATENTS", "root patents\n"),
  file("usr/local/go/src/cmd/vendor/example.test/tool/LICENSE", "vendored license\n"),
  file("usr/local/go/src/crypto/internal/example/NOTICE.txt", "embedded notice\n"),
]);

function classification(relativePath) {
  if (!relativePath.includes("/")) return "GO_DISTRIBUTION_ROOT_LICENSE_INPUT";
  return relativePath.split("/").includes("vendor")
    ? "GO_DISTRIBUTION_VENDORED_THIRD_PARTY_LICENSE_INPUT"
    : "GO_DISTRIBUTION_EMBEDDED_THIRD_PARTY_LICENSE_INPUT";
}

function expectedInputs(entries = BASE_ENTRIES) {
  return entries
    .filter((entry) => {
      const basename = entry.path.slice(entry.path.lastIndexOf("/") + 1);
      return (
        entry.path.startsWith("usr/local/go/") &&
        /^(?:LICENSE|LICENCE|COPYING|NOTICE|PATENTS)(?:[._-][A-Z0-9][A-Z0-9._-]*)?$/iu.test(
          basename,
        ) &&
        (entry.type ?? "0") === "0"
      );
    })
    .map((entry) => {
      const relativePath = entry.path.slice("usr/local/go/".length);
      return {
        relativePath,
        bytes: entry.body.byteLength,
        sha256: sha256(entry.body),
        classification: classification(relativePath),
      };
    })
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath, "en-US"));
}

function inspect(layerEntries, expected = expectedInputs()) {
  return inspectGoDistributionLicenseLayersForTestOnly({
    layerBodies: layerEntries.map((entries) => tar(entries)),
    expectedInputs: expected,
  });
}

function assertInventoryFailure(callback, pattern) {
  assert.throws(callback, (error) => {
    assert.equal(error.code, "AEN_D1A_BUILDER_LICENSE_INVENTORY_INVALID");
    assert.match(error.message, pattern);
    return true;
  });
}

test("final-filesystem inventory exposes only path-neutral identities and no SPDX or legal claim", () => {
  const result = inspect([BASE_ENTRIES]);
  assert.deepEqual(result.inputs, expectedInputs());
  assert.equal(
    result.totalBytes,
    expectedInputs().reduce((sum, entry) => sum + entry.bytes, 0),
  );
  assert.equal(result.legalAdvice, false);
  assert.equal(result.legalConclusion, false);
  assert.equal(result.distributionAuthorized, false);
  assert.equal(result.artifactSpdxConjunctionClaim, false);
  assert.equal(result.activationAuthority, "NONE_TEST_ONLY");
  assert.equal(JSON.stringify(result).includes("root license"), false);
  assert.ok(
    result.inputs.every(
      (entry) => Object.keys(entry).sort().join(",") === "bytes,classification,relativePath,sha256",
    ),
  );
});

test("missing, hidden extra, and substituted license inputs fail the exact inventory pin", async (t) => {
  await t.test("missing", () => {
    const entries = BASE_ENTRIES.filter((entry) => entry.path !== "usr/local/go/PATENTS");
    assertInventoryFailure(() => inspect([entries]), /differs from the exact pinned set/u);
  });
  await t.test("hidden suffix family member", () => {
    const entries = [...BASE_ENTRIES, file("usr/local/go/src/hidden/LICENCE.md", "hidden\n")];
    assertInventoryFailure(() => inspect([entries]), /differs from the exact pinned set/u);
  });
  await t.test("substituted body", () => {
    const entries = BASE_ENTRIES.map((entry) =>
      entry.path === "usr/local/go/LICENSE" ? file(entry.path, "replacement\n") : entry,
    );
    assertInventoryFailure(() => inspect([entries]), /differs from the exact pinned set/u);
  });
});

test("ordered regular whiteouts and opaque directories operate on lower layers only", async (t) => {
  await t.test("ordinary whiteout", () => {
    const upper = [file("usr/local/go/.wh.LICENSE", "")];
    const expected = expectedInputs().filter((entry) => entry.relativePath !== "LICENSE");
    assert.deepEqual(inspect([BASE_ENTRIES, upper], expected).inputs, expected);
    assertInventoryFailure(
      () => inspect([BASE_ENTRIES, upper]),
      /differs from the exact pinned set/u,
    );
  });
  await t.test("opaque directory", () => {
    const upper = [file("usr/local/go/src/.wh..wh..opq", "")];
    const expected = expectedInputs().filter((entry) => !entry.relativePath.startsWith("src/"));
    assert.deepEqual(inspect([BASE_ENTRIES, upper], expected).inputs, expected);
  });
  await t.test("same-layer delete and recreation is ambiguous", () => {
    const entries = [
      ...BASE_ENTRIES.filter((entry) => entry.path !== "usr/local/go/LICENSE"),
      file("usr/local/go/.wh.LICENSE", ""),
      file("usr/local/go/LICENSE", "new\n"),
    ];
    assertInventoryFailure(() => inspect([entries]), /both whiteouts and recreates/u);
  });
  await t.test("case-fold whiteout target", () => {
    assertInventoryFailure(
      () => inspect([BASE_ENTRIES, [file("usr/local/go/.wh.license", "")]]),
      /case-fold alias.*whiteout/u,
    );
  });
  await t.test("duplicate ancestor whiteout", () => {
    const upper = [file("usr/local/.wh.go", ""), file("usr/local/.wh.go", "")];
    assertInventoryFailure(() => inspect([BASE_ENTRIES, upper]), /repeats or case-fold aliases/u);
  });
});

test("linked, special, duplicate, case-fold, and traversal aliases fail closed", async (t) => {
  const withoutLicense = BASE_ENTRIES.filter((entry) => entry.path !== "usr/local/go/LICENSE");
  await t.test("symbolic link", () => {
    assertInventoryFailure(
      () =>
        inspect([
          [...withoutLicense, { path: "usr/local/go/LICENSE", type: "2", link: "PATENTS" }],
        ]),
      /aliases the Go distribution/u,
    );
  });
  await t.test("hard link", () => {
    assertInventoryFailure(
      () =>
        inspect([
          [
            ...withoutLicense,
            { path: "usr/local/go/LICENSE", type: "1", link: "usr/local/go/PATENTS" },
          ],
        ]),
      /aliases the Go distribution/u,
    );
  });
  await t.test("special file", () => {
    assertInventoryFailure(
      () => inspect([[...withoutLicense, { path: "usr/local/go/LICENSE", type: "3" }]]),
      /aliases the Go distribution/u,
    );
  });
  await t.test("duplicate", () => {
    assertInventoryFailure(
      () => inspect([[...BASE_ENTRIES, file("usr/local/go/LICENSE", "duplicate\n")]]),
      /repeats or case-fold aliases/u,
    );
  });
  await t.test("case-fold alias", () => {
    assertInventoryFailure(
      () => inspect([[...BASE_ENTRIES, file("usr/local/go/license", "alias\n")]]),
      /repeats or case-fold aliases/u,
    );
  });
  await t.test("case-fold root alias", () => {
    assertInventoryFailure(
      () => inspect([[...BASE_ENTRIES, file("usr/local/Go/NOTICE", "alias\n")]]),
      /case-fold aliases the Go distribution/u,
    );
  });
  await t.test("path traversal", () => {
    assertInventoryFailure(
      () => inspect([[...BASE_ENTRIES, file("usr/local/go/../NOTICE", "alias\n")]]),
      /not canonical/u,
    );
  });
});

test("PAX is parsed for completeness but cannot alias a license input; GNU/global aliases fail", async (t) => {
  await t.test("non-license local PAX path is represented without authority", () => {
    const entries = [
      ...BASE_ENTRIES,
      {
        path: "usr/local/go/PaxHeaders.0/source.go",
        type: "x",
        body: paxRecord("path", "usr/local/go/src/Þsource.go"),
      },
      file("usr/local/go/src/source.go", "package source\n"),
    ];
    assert.deepEqual(inspect([entries]).inputs, expectedInputs());
  });
  await t.test("license input through local PAX path", () => {
    const entries = [
      ...withoutPath(BASE_ENTRIES, "usr/local/go/PATENTS"),
      {
        path: "usr/local/go/PaxHeaders.0/patents",
        type: "x",
        body: paxRecord("path", "usr/local/go/PATENTS"),
      },
      file("usr/local/go/patents-placeholder", "root patents\n"),
    ];
    assertInventoryFailure(() => inspect([entries]), /uses a PAX alias/u);
  });
  await t.test("repeated local PAX key", () => {
    const entries = [
      ...BASE_ENTRIES,
      {
        path: "usr/local/go/PaxHeaders.0/source.go",
        type: "x",
        body: Buffer.concat([
          paxRecord("path", "usr/local/go/src/source.go"),
          paxRecord("path", "usr/local/go/src/other.go"),
        ]),
      },
      file("usr/local/go/src/source.go", "package source\n"),
    ];
    assertInventoryFailure(() => inspect([entries]), /unsupported or repeated/u);
  });
  await t.test("linkpath metadata on a regular file", () => {
    const entries = [
      ...BASE_ENTRIES,
      {
        path: "usr/local/go/PaxHeaders.0/source.go",
        type: "x",
        body: paxRecord("linkpath", "usr/local/go/LICENSE"),
      },
      file("usr/local/go/src/source.go", "package source\n"),
    ];
    assertInventoryFailure(() => inspect([entries]), /linkpath metadata to a non-link/u);
  });
  for (const [label, type] of [
    ["global PAX", "g"],
    ["GNU long path", "L"],
    ["GNU long link", "K"],
  ]) {
    await t.test(label, () => {
      assertInventoryFailure(
        () =>
          inspect([
            [...BASE_ENTRIES, { path: "alias-metadata", type, body: Buffer.from("alias\0") }],
          ]),
        /global PAX or GNU alias/u,
      );
    });
  }
});

function withoutPath(entries, target) {
  return entries.filter((entry) => entry.path !== target);
}

function extractOuterFile(archiveBody, target) {
  let offset = 0;
  while (offset + 512 <= archiveBody.byteLength) {
    const header = archiveBody.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const nameEnd = header.indexOf(0);
    const name = header.subarray(0, nameEnd < 0 ? 100 : nameEnd).toString("utf8");
    const size = Number.parseInt(
      header.subarray(124, 136).toString("ascii").replace(/\0.*$/su, "").trim() || "0",
      8,
    );
    const dataOffset = offset + 512;
    if (name === target) return archiveBody.subarray(dataOffset, dataOffset + size);
    offset = dataOffset + Math.ceil(size / 512) * 512;
  }
  throw new Error(`outer archive lacks ${target}`);
}

function pinnedSubject() {
  const digest = PINNED_BUILDER_IMAGE.digest;
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-provenance-subject.v1",
    status: "BUILDER_IMAGE_PROVENANCE_BOUND",
    repository: PINNED_BUILDER_IMAGE.repository,
    digest,
    digestAlgorithm: "sha256",
    reference: PINNED_BUILDER_IMAGE.reference,
    platform: PINNED_BUILDER_IMAGE.platform,
    provenanceUri: `pkg:docker/golang?digest=sha256:${digest}&platform=linux%2Farm64`,
    occurrenceCount: 4,
    lanes: [
      { lane: "A", count: 2, provenanceMaterialsSha256: "a".repeat(64) },
      { lane: "B", count: 2, provenanceMaterialsSha256: "b".repeat(64) },
    ],
    activationAuthority: "NONE",
  };
}

test(
  "owner-private pinned image specimen binds the complete engineering input set without legal overclaim",
  { timeout: 30_000 },
  (t) => {
    if (!existsSync(SPECIMEN)) {
      t.skip("owner-private builder image specimen is absent; no authority is inferred");
      return;
    }
    const archiveBody = readFileSync(SPECIMEN);
    const rawManifestBody = extractOuterFile(
      archiveBody,
      `blobs/sha256/${PINNED_BUILDER_IMAGE.digest}`,
    );
    const archiveReceipt = verifyBuilderImageArchiveBuffersForTestOnly({
      archiveBody,
      rawManifestBody,
      builderImageSubject: pinnedSubject(),
      expectedManifestSha256: PINNED_BUILDER_IMAGE.digest,
    });
    const result = capturePinnedGoDistributionLicenseInventory({ archiveBody, archiveReceipt });
    assert.equal(result.status, "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND");
    assert.equal(result.licenseInputCount, 35);
    assert.equal(result.licenseInputBytes, 67_124);
    assert.equal(result.licenseInputSetSha256, EXPECTED_PINNED_SET_SHA256);
    assert.equal(PINNED_GO_DISTRIBUTION_LICENSE_INPUT_SET_SHA256, EXPECTED_PINNED_SET_SHA256);
    assert.deepEqual(result.licenseInputs, PINNED_GO_DISTRIBUTION_LICENSE_INPUTS);
    assert.equal(result.thirdPartyLicenseInputs.length, 33);
    assert.equal(result.rootLicense.relativePath, "LICENSE");
    assert.equal(result.legalAdvice, false);
    assert.equal(result.legalConclusion, false);
    assert.equal(result.distributionAuthorized, false);
    assert.equal(result.artifactSpdxConjunctionClaim, false);
    assert.equal(result.activationAuthority, "NONE");
    assert.equal(JSON.stringify(result).includes("Copyright"), false);
    const tamperedReceipt = JSON.parse(JSON.stringify(archiveReceipt));
    tamperedReceipt.imageBinding.config.goVersion = "1.25.11";
    assertInventoryFailure(
      () =>
        capturePinnedGoDistributionLicenseInventory({
          archiveBody,
          archiveReceipt: tamperedReceipt,
        }),
      /not the exact verified pinned-image binding/u,
    );
  },
);
