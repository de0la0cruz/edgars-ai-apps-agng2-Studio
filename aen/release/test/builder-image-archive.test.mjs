import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import {
  canonicalBuilderImageSubjectSha256,
  captureBuilderImageArchiveForTestOnly,
  PINNED_BUILDER_IMAGE,
  verifyBuilderImageArchiveBuffersForTestOnly,
} from "../scripts/builder-image-archive.mjs";
import { projectBuilderArchiveEvidenceForReceiptForTestOnly } from "../scripts/builder-image-scanner-lane.mjs";
import { sha256 } from "../scripts/lib.mjs";
import { canonicalReceipt } from "../scripts/scanner-capsule.mjs";

const HEX_A = "a".repeat(64);
const HEX_B = "b".repeat(64);

function json(value) {
  return Buffer.from(JSON.stringify(value), "utf8");
}

function octal(value, bytes) {
  return `${value.toString(8).padStart(bytes - 1, "0")}\0`;
}

function tarHeader(entry) {
  const header = Buffer.alloc(512);
  const name = Buffer.from(entry.path, "utf8");
  assert.ok(name.byteLength <= 100);
  name.copy(header, 0);
  const mode =
    entry.mode ??
    (entry.type === "5"
      ? 0o755
      : ["index.json", "manifest.json"].includes(entry.path)
        ? 0o644
        : 0o444);
  header.write(octal(mode, 8), 100, "ascii");
  header.write(octal(0, 8), 108, "ascii");
  header.write(octal(0, 8), 116, "ascii");
  header.write(octal(entry.body?.byteLength ?? 0, 12), 124, "ascii");
  header.write(octal(0, 12), 136, "ascii");
  header.fill(0x20, 148, 156);
  header[156] = (entry.type ?? "0").charCodeAt(0);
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

function descriptor(body, mediaType, annotations) {
  const value = {
    mediaType,
    size: body.byteLength,
    digest: `sha256:${sha256(body)}`,
  };
  if (annotations !== undefined) value.annotations = annotations;
  return value;
}

function provenanceSubject(digest, overrides = {}) {
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-provenance-subject.v1",
    status: "BUILDER_IMAGE_PROVENANCE_BOUND",
    repository: PINNED_BUILDER_IMAGE.repository,
    digest,
    digestAlgorithm: "sha256",
    reference: `${PINNED_BUILDER_IMAGE.repository}@sha256:${digest}`,
    platform: "linux/arm64/v8",
    provenanceUri: `pkg:docker/golang?digest=sha256:${digest}&platform=linux%2Farm64`,
    occurrenceCount: 4,
    lanes: [
      { lane: "A", count: 2, provenanceMaterialsSha256: HEX_A },
      { lane: "B", count: 2, provenanceMaterialsSha256: HEX_B },
    ],
    activationAuthority: "NONE",
    ...overrides,
  };
}

function fixture(options = {}) {
  const rawLayers = Array.from({ length: 5 }, (_, index) =>
    Buffer.from(`uncompressed-layer-${index}-${"x".repeat(index + 1)}\n`, "utf8"),
  );
  const compressedLayers = rawLayers.map((body) => gzipSync(body, { level: 9, mtime: 0 }));
  const diffIds = rawLayers.map((body) => `sha256:${sha256(body)}`);
  if (options.wrongDiffOrder === true) [diffIds[0], diffIds[1]] = [diffIds[1], diffIds[0]];
  const configBody = json({
    architecture: options.architecture ?? "arm64",
    os: options.os ?? "linux",
    config: { Env: [`GOLANG_VERSION=${options.goVersion ?? "1.25.12"}`, "PATH=/usr/bin"] },
    rootfs: { type: "layers", diff_ids: diffIds },
  });
  const configDescriptor = descriptor(configBody, "application/vnd.oci.image.config.v1+json");
  const layerDescriptors = compressedLayers.map((body) =>
    descriptor(body, "application/vnd.oci.image.layer.v1.tar+gzip"),
  );
  const rawManifestBody = json({
    schemaVersion: 2,
    mediaType: "application/vnd.oci.image.manifest.v1+json",
    config: configDescriptor,
    layers: layerDescriptors,
    annotations: { "com.docker.official-images.bashbrew.arch": "arm64v8" },
  });
  const manifestDigest = sha256(rawManifestBody);

  const attestationLayers = [
    Buffer.from('{"_type":"https://in-toto.io/Statement/v0.1","predicateType":"spdx"}\n'),
    Buffer.from('{"_type":"https://in-toto.io/Statement/v0.1","predicateType":"slsa"}\n'),
  ];
  const attestationLayerDescriptors = [
    descriptor(attestationLayers[0], "application/vnd.in-toto+json", {
      "in-toto.io/predicate-type": "https://spdx.dev/Document",
    }),
    descriptor(attestationLayers[1], "application/vnd.in-toto+json", {
      "in-toto.io/predicate-type": "https://slsa.dev/provenance/v0.2",
    }),
  ];
  const attestationConfigBody = json({
    architecture: "unknown",
    os: "unknown",
    config: {},
    rootfs: {
      type: "layers",
      diff_ids: attestationLayerDescriptors.map((entry) => entry.digest),
    },
  });
  const attestationConfigDescriptor = descriptor(
    attestationConfigBody,
    "application/vnd.oci.image.config.v1+json",
  );
  const attestationManifestBody = json({
    schemaVersion: 2,
    mediaType: "application/vnd.oci.image.manifest.v1+json",
    config: attestationConfigDescriptor,
    layers: attestationLayerDescriptors,
  });
  const attestationManifestDescriptor = descriptor(
    attestationManifestBody,
    "application/vnd.oci.image.manifest.v1+json",
    { "io.containerd.manifest.subject": `sha256:${manifestDigest}` },
  );
  const imageManifestDescriptor = {
    mediaType: "application/vnd.oci.image.manifest.v1+json",
    size: rawManifestBody.byteLength,
    digest: `sha256:${manifestDigest}`,
    annotations: { "containerd.io/distribution.source.docker.io": "library/golang" },
  };
  const indexBody = json({
    schemaVersion: 2,
    mediaType: "application/vnd.oci.image.index.v1+json",
    manifests: [imageManifestDescriptor, attestationManifestDescriptor],
  });
  const dockerManifestBody = json([
    {
      Config: `blobs/sha256/${configDescriptor.digest.slice(7)}`,
      RepoTags: null,
      Layers: layerDescriptors.map((entry) => `blobs/sha256/${entry.digest.slice(7)}`),
    },
  ]);
  const blobs = [
    [rawManifestBody, imageManifestDescriptor],
    [configBody, configDescriptor],
    ...compressedLayers.map((body, index) => [body, layerDescriptors[index]]),
    [attestationManifestBody, attestationManifestDescriptor],
    [attestationConfigBody, attestationConfigDescriptor],
    ...attestationLayers.map((body, index) => [body, attestationLayerDescriptors[index]]),
  ];
  const entries = [
    { path: "blobs/", type: "5" },
    { path: "blobs/sha256/", type: "5" },
    ...blobs
      .map(([body, identity]) => ({ path: `blobs/sha256/${identity.digest.slice(7)}`, body }))
      .sort((left, right) => left.path.localeCompare(right.path)),
    { path: "index.json", body: indexBody },
    { path: "manifest.json", body: dockerManifestBody },
    { path: "oci-layout", body: json({ imageLayoutVersion: "1.0.0" }) },
  ];
  return {
    archiveBody: tar(entries),
    attestationManifestDescriptor,
    configDescriptor,
    dockerManifestBody,
    entries,
    indexBody,
    layerDescriptors,
    manifestDigest,
    rawLayers,
    rawManifestBody,
    subject: provenanceSubject(manifestDigest),
  };
}

function verify(value) {
  return verifyBuilderImageArchiveBuffersForTestOnly({
    archiveBody: value.archiveBody,
    rawManifestBody: value.rawManifestBody,
    builderImageSubject: value.subject,
    expectedManifestSha256: value.manifestDigest,
  });
}

test("builder acquisition receipt projection excludes raw OCI annotation maps without weakening key safety", () => {
  const archiveEvidence = verify(fixture());

  assert.throws(
    () => canonicalReceipt(archiveEvidence),
    /AEN_D1A_SCANNER_RECEIPT_INVALID: receipt contains an unsafe key/u,
  );
  assert.throws(
    () =>
      canonicalReceipt({
        annotations: { "containerd.io/distribution.source.docker.io": "library/golang" },
      }),
    /AEN_D1A_SCANNER_RECEIPT_INVALID: receipt contains an unsafe key/u,
  );

  const projected = projectBuilderArchiveEvidenceForReceiptForTestOnly(archiveEvidence);
  assert.doesNotThrow(() => canonicalReceipt(projected));
  assert.equal(projected.imageBindingSha256, archiveEvidence.imageBindingSha256);
  assert.equal(Object.hasOwn(projected.imageBinding.registryManifest, "annotations"), false);
  assert.equal(
    Object.hasOwn(projected.imageBinding.archiveTopology.ociIndex.image, "annotations"),
    false,
  );
  assert.equal(
    Object.hasOwn(projected.imageBinding.archiveTopology.ociIndex.attestation, "annotations"),
    false,
  );
});

function withEntryBody(value, entryPath, body) {
  return {
    ...value,
    archiveBody: tar(
      value.entries.map((entry) => (entry.path === entryPath ? { ...entry, body } : entry)),
    ),
  };
}

function temporaryRoot(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "agng-builder-image-"));
  chmodSync(root, 0o700);
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return realpathSync(root);
}

function pathFixture(t) {
  const value = fixture();
  const root = temporaryRoot(t);
  const archivePath = path.join(root, "builder.tar");
  const rawManifestPath = path.join(root, "manifest.json");
  writeFileSync(archivePath, value.archiveBody, { mode: 0o600 });
  writeFileSync(rawManifestPath, value.rawManifestBody, { mode: 0o600 });
  chmodSync(archivePath, 0o600);
  chmodSync(rawManifestPath, 0o600);
  return { ...value, root, archivePath, rawManifestPath };
}

test("Docker 29 image archive binds the pinned graph, compressed blobs, and diff IDs path-neutrally", () => {
  const value = fixture();
  const result = verify(value);
  assert.equal(result.status, "BUILDER_IMAGE_ARCHIVE_VERIFIED_AUDIT_PENDING");
  assert.equal(result.activationAuthority, "NONE");
  assert.equal(result.networkAuthority, "NONE");
  assert.equal(result.filesystemPathAuthority, "NONE_PATH_NEUTRAL");
  assert.equal(result.builderImageSubject.digest, value.manifestDigest);
  assert.equal(result.imageBinding.registryManifest.sha256, value.manifestDigest);
  assert.equal(result.imageBinding.archiveTopology.regularFileCount, 14);
  assert.equal(result.imageBinding.archiveTopology.directoryCount, 2);
  assert.equal(result.imageBinding.layers.length, 5);
  assert.deepEqual(
    result.imageBinding.layers.map((entry) => entry.uncompressedSha256),
    value.rawLayers.map((body) => sha256(body)),
  );
  assert.deepEqual(
    result.imageBinding.auxiliaryAttestation.layers.map((entry) => entry.predicateType),
    ["https://spdx.dev/Document", "https://slsa.dev/provenance/v0.2"],
  );
  assert.equal(
    result.imageBinding.auxiliaryAttestation.activationAuthority,
    "NONE_AUXILIARY_ATTESTATION",
  );
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.imageBinding.layers[0]), true);
  assert.equal(verify(fixture()).imageBindingSha256, result.imageBindingSha256);
  assert.doesNotMatch(JSON.stringify(result), /private|builder\.tar/u);
});

test("builder-image subject identity is canonical across equivalent key orderings", () => {
  const value = fixture();
  const archive = verify(value);
  const reordered = Object.fromEntries(Object.entries(value.subject).reverse());

  assert.equal(
    canonicalBuilderImageSubjectSha256(value.subject),
    archive.builderImageSubjectSha256,
  );
  assert.equal(canonicalBuilderImageSubjectSha256(reordered), archive.builderImageSubjectSha256);
});

test("raw registry bytes are the direct subject and indexes or duplicate JSON keys fail closed", () => {
  const value = fixture();
  assert.throws(
    () =>
      verifyBuilderImageArchiveBuffersForTestOnly({
        archiveBody: value.archiveBody,
        rawManifestBody: Buffer.concat([value.rawManifestBody, Buffer.from("\n")]),
        builderImageSubject: value.subject,
        expectedManifestSha256: value.manifestDigest,
      }),
    /AEN_D1A_BUILDER_REGISTRY_MANIFEST_INVALID/u,
  );

  const index = json({
    schemaVersion: 2,
    mediaType: "application/vnd.oci.image.index.v1+json",
    manifests: [],
  });
  const indexDigest = sha256(index);
  assert.throws(
    () =>
      verifyBuilderImageArchiveBuffersForTestOnly({
        archiveBody: value.archiveBody,
        rawManifestBody: index,
        builderImageSubject: provenanceSubject(indexDigest),
        expectedManifestSha256: indexDigest,
      }),
    /registry index or manifest list/u,
  );

  const duplicate = Buffer.from(
    '{"schemaVersion":2,"schema\\u0056ersion":2,"mediaType":"application/vnd.oci.image.manifest.v1+json","config":{},"layers":[],"annotations":{}}',
  );
  const duplicateDigest = sha256(duplicate);
  assert.throws(
    () =>
      verifyBuilderImageArchiveBuffersForTestOnly({
        archiveBody: value.archiveBody,
        rawManifestBody: duplicate,
        builderImageSubject: provenanceSubject(duplicateDigest),
        expectedManifestSha256: duplicateDigest,
      }),
    /duplicate object key/u,
  );
});

test("the four-occurrence two-lane provenance subject is exact and non-spoofable", () => {
  const value = fixture();
  for (const override of [
    { occurrenceCount: 3 },
    { activationAuthority: "START" },
    { platform: "linux/amd64" },
    { repository: "example.invalid/golang" },
    { provenanceUri: "pkg:docker/golang" },
    { lanes: [{ lane: "A", count: 4, provenanceMaterialsSha256: HEX_A }] },
    {
      lanes: [
        { lane: "A", count: 2, provenanceMaterialsSha256: HEX_A },
        { lane: "B", count: 2, provenanceMaterialsSha256: HEX_A },
      ],
    },
  ]) {
    assert.throws(
      () => verify({ ...value, subject: provenanceSubject(value.manifestDigest, override) }),
      /AEN_D1A_BUILDER_PROVENANCE_SUBJECT_INVALID/u,
    );
  }
});

test("config identity, platform, Go version, and ordered uncompressed layers fail closed", () => {
  for (const options of [
    { architecture: "amd64" },
    { os: "darwin" },
    { goVersion: "1.25.11" },
    { wrongDiffOrder: true },
  ]) {
    assert.throws(
      () => verify(fixture(options)),
      /AEN_D1A_BUILDER_(?:IMAGE_CONFIG|LAYER)_INVALID/u,
    );
  }
  const value = fixture();
  const configPath = `blobs/sha256/${value.configDescriptor.digest.slice(7)}`;
  assert.throws(
    () => verify(withEntryBody(value, configPath, Buffer.from("substituted config"))),
    /AEN_D1A_BUILDER_ARCHIVE_TOPOLOGY_INVALID/u,
  );
  const layerPath = `blobs/sha256/${value.layerDescriptors[0].digest.slice(7)}`;
  assert.throws(
    () => verify(withEntryBody(value, layerPath, Buffer.from("substituted layer"))),
    /AEN_D1A_BUILDER_ARCHIVE_TOPOLOGY_INVALID/u,
  );
  const dockerManifest = JSON.parse(value.dockerManifestBody.toString("utf8"));
  [dockerManifest[0].Layers[0], dockerManifest[0].Layers[1]] = [
    dockerManifest[0].Layers[1],
    dockerManifest[0].Layers[0],
  ];
  assert.throws(
    () => verify(withEntryBody(value, "manifest.json", json(dockerManifest))),
    /AEN_D1A_BUILDER_ARCHIVE_TOPOLOGY_INVALID/u,
  );
});

test("OCI support metadata is exact, graph-reachable, hashed, and nonauthorizing", () => {
  const value = fixture();
  const extra = Buffer.from("unreferenced\n");
  assert.throws(
    () =>
      verify({
        ...value,
        archiveBody: tar([
          ...value.entries,
          { path: `blobs/sha256/${sha256(extra)}`, body: extra },
        ]),
      }),
    /missing or unreferenced graph blob/u,
  );
  assert.throws(
    () =>
      verify({
        ...value,
        archiveBody: tar(value.entries.filter((entry) => entry.path !== "oci-layout")),
      }),
    /AEN_D1A_BUILDER_ARCHIVE_TOPOLOGY_INVALID/u,
  );
  const badLayout = json({ imageLayoutVersion: "1.1.0" });
  assert.throws(() => verify(withEntryBody(value, "oci-layout", badLayout)), /OCI layout version/u);
  const badIndex = JSON.parse(value.indexBody.toString("utf8"));
  badIndex.manifests[1].annotations["io.containerd.manifest.subject"] = `sha256:${"0".repeat(64)}`;
  assert.throws(
    () => verify(withEntryBody(value, "index.json", json(badIndex))),
    /OCI attestation annotations/u,
  );
});

test("outer tar rejects traversal, aliases, normalization collisions, and duplicate names", () => {
  const value = fixture();
  const hostiles = [
    { path: "../escape", body: Buffer.from("x") },
    { path: "/absolute", body: Buffer.from("x") },
    { path: "back\\slash", body: Buffer.from("x") },
    { path: "not-nfc-e\u0301", body: Buffer.from("x") },
    { path: "INDEX.JSON", body: Buffer.from("x") },
    { path: "index.json", body: Buffer.from("x") },
  ];
  for (const hostile of hostiles) {
    assert.throws(
      () => verify({ ...value, archiveBody: tar([...value.entries, hostile]) }),
      /AEN_D1A_BUILDER_ARCHIVE_INVALID/u,
    );
  }
});

test("outer tar rejects links, special entries, PAX/GNU extensions, and hidden trailers", () => {
  const value = fixture();
  for (const type of ["1", "2", "3", "4", "6", "x", "g", "L", "K"]) {
    assert.throws(
      () =>
        verify({
          ...value,
          archiveBody: tar([
            ...value.entries,
            {
              path: `hostile-${type}`,
              type,
              link: type === "1" || type === "2" ? "index.json" : "",
            },
          ]),
        }),
      /links, special files, PAX, or GNU extensions/u,
    );
  }
  const hidden = Buffer.from(value.archiveBody);
  hidden[hidden.byteLength - 1] = 1;
  assert.throws(
    () => verify({ ...value, archiveBody: hidden }),
    /(?:single zero block|hidden data after its end marker)/u,
  );
  const checksum = Buffer.from(value.archiveBody);
  checksum[0] ^= 1;
  assert.throws(
    () => verify({ ...value, archiveBody: checksum }),
    /tar header checksum is invalid/u,
  );
});

test("outer tar rejects hidden padding and noncanonical header metadata", () => {
  const value = fixture();
  const firstFileIndex = value.entries.findIndex((entry) => entry.body !== undefined);
  let firstFileOffset = 0;
  for (let index = 0; index < firstFileIndex; index += 1) {
    const bytes = value.entries[index].body?.byteLength ?? 0;
    firstFileOffset += 512 + Math.ceil(bytes / 512) * 512;
  }
  const hiddenPadding = Buffer.from(value.archiveBody);
  const firstBody = value.entries[firstFileIndex].body;
  hiddenPadding[firstFileOffset + 512 + firstBody.byteLength] = 1;
  assert.throws(
    () => verify({ ...value, archiveBody: hiddenPadding }),
    /entry padding must be all zero/u,
  );

  const noncanonicalMode = value.entries.map((entry, index) =>
    index === firstFileIndex ? { ...entry, mode: 0o600 } : entry,
  );
  assert.throws(
    () => verify({ ...value, archiveBody: tar(noncanonicalMode) }),
    /header metadata differs from canonical Docker 29 output/u,
  );
});

test("owner-private no-follow capture returns the same path-neutral binding", (t) => {
  const value = pathFixture(t);
  const captured = captureBuilderImageArchiveForTestOnly({
    archivePath: value.archivePath,
    rawManifestPath: value.rawManifestPath,
    builderImageSubject: value.subject,
    expectedManifestSha256: value.manifestDigest,
  });
  assert.equal(captured.imageBindingSha256, verify(value).imageBindingSha256);
  assert.doesNotMatch(JSON.stringify(captured), new RegExp(value.root.replaceAll("/", "\\/"), "u"));
});

test("capture rejects unsafe parent, symlink, hardlink, and same-inode inputs", (t) => {
  const value = pathFixture(t);
  chmodSync(value.root, 0o755);
  assert.throws(
    () =>
      captureBuilderImageArchiveForTestOnly({
        archivePath: value.archivePath,
        rawManifestPath: value.rawManifestPath,
        builderImageSubject: value.subject,
        expectedManifestSha256: value.manifestDigest,
      }),
    /AEN_D1A_BUILDER_CAPTURE_OWNER_INVALID/u,
  );
  chmodSync(value.root, 0o700);
  const linkPath = path.join(value.root, "archive-link.tar");
  symlinkSync(value.archivePath, linkPath);
  assert.throws(
    () =>
      captureBuilderImageArchiveForTestOnly({
        archivePath: linkPath,
        rawManifestPath: value.rawManifestPath,
        builderImageSubject: value.subject,
        expectedManifestSha256: value.manifestDigest,
      }),
    /AEN_D1A_BUILDER_CAPTURE_INVALID/u,
  );
  const hardlinkPath = path.join(value.root, "archive-hardlink.tar");
  linkSync(value.archivePath, hardlinkPath);
  assert.throws(
    () =>
      captureBuilderImageArchiveForTestOnly({
        archivePath: value.archivePath,
        rawManifestPath: value.rawManifestPath,
        builderImageSubject: value.subject,
        expectedManifestSha256: value.manifestDigest,
      }),
    /AEN_D1A_BUILDER_CAPTURE_INVALID/u,
  );
});

test("capture rejects owner-private synchronized-storage paths", (t) => {
  const value = fixture();
  const root = temporaryRoot(t);
  const synchronizedRoot = path.join(root, "Dropbox", "private");
  mkdirSync(synchronizedRoot, { mode: 0o700, recursive: true });
  chmodSync(path.join(root, "Dropbox"), 0o700);
  chmodSync(synchronizedRoot, 0o700);
  const archivePath = path.join(synchronizedRoot, "builder.tar");
  const rawManifestPath = path.join(synchronizedRoot, "manifest.json");
  writeFileSync(archivePath, value.archiveBody, { mode: 0o600 });
  writeFileSync(rawManifestPath, value.rawManifestBody, { mode: 0o600 });
  assert.throws(
    () =>
      captureBuilderImageArchiveForTestOnly({
        archivePath,
        rawManifestPath,
        builderImageSubject: value.subject,
        expectedManifestSha256: value.manifestDigest,
      }),
    /AEN_D1A_BUILDER_CAPTURE_OWNER_INVALID/u,
  );
});

test("capture detects descriptor mutation and pathname replacement after verification", (t) => {
  const mutation = pathFixture(t);
  assert.throws(
    () =>
      captureBuilderImageArchiveForTestOnly({
        archivePath: mutation.archivePath,
        rawManifestPath: mutation.rawManifestPath,
        builderImageSubject: mutation.subject,
        expectedManifestSha256: mutation.manifestDigest,
        beforeFinalStat() {
          writeFileSync(mutation.archivePath, mutation.archiveBody, { mode: 0o600 });
          chmodSync(mutation.archivePath, 0o600);
        },
      }),
    /AEN_D1A_BUILDER_CAPTURE_DRIFT/u,
  );

  const replacement = pathFixture(t);
  assert.throws(
    () =>
      captureBuilderImageArchiveForTestOnly({
        archivePath: replacement.archivePath,
        rawManifestPath: replacement.rawManifestPath,
        builderImageSubject: replacement.subject,
        expectedManifestSha256: replacement.manifestDigest,
        beforeFinalStat() {
          const displaced = path.join(replacement.root, "displaced.tar");
          renameSync(replacement.archivePath, displaced);
          writeFileSync(replacement.archivePath, replacement.archiveBody, { mode: 0o600 });
          chmodSync(replacement.archivePath, 0o600);
        },
      }),
    /AEN_D1A_BUILDER_CAPTURE_DRIFT/u,
  );
});

test("capture rejects parent-directory replacement during the final identity check", (t) => {
  const value = pathFixture(t);
  const displaced = `${value.root}-displaced`;
  t.after(() => rmSync(displaced, { force: true, recursive: true }));
  assert.throws(
    () =>
      captureBuilderImageArchiveForTestOnly({
        archivePath: value.archivePath,
        rawManifestPath: value.rawManifestPath,
        builderImageSubject: value.subject,
        expectedManifestSha256: value.manifestDigest,
        beforeFinalStat() {
          renameSync(value.root, displaced);
          mkdirSync(value.root, { mode: 0o700 });
          writeFileSync(value.archivePath, value.archiveBody, { mode: 0o600 });
          writeFileSync(value.rawManifestPath, value.rawManifestBody, { mode: 0o600 });
        },
      }),
    /AEN_D1A_BUILDER_CAPTURE_DRIFT/u,
  );
});
