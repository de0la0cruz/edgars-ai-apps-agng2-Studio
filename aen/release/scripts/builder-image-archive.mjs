import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { TextDecoder } from "node:util";
import { gunzipSync } from "node:zlib";

import { SHA256_PATTERN, fail, sha256 } from "./lib.mjs";

const TAR_BLOCK_BYTES = 512;
const TAR_END_BYTES = TAR_BLOCK_BYTES * 2;
const PRIVATE_FILE_MODE_MASK = 0o077;
const OWNER_READ_BIT = 0o400;
const REGULAR_TYPE_FLAGS = new Set([0x30]);
const DIRECTORY_TYPE_FLAG = 0x35;
const JSON_WHITESPACE = new Set([0x09, 0x0a, 0x0d, 0x20]);
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

export const PINNED_BUILDER_IMAGE = Object.freeze({
  repository: "docker.io/library/golang",
  digestAlgorithm: "sha256",
  digest: "6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777",
  reference:
    "docker.io/library/golang@sha256:6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777",
  platform: "linux/arm64/v8",
  os: "linux",
  architecture: "arm64",
  variant: "v8",
  goVersion: "1.25.12",
});

export const BUILDER_IMAGE_ARCHIVE_LIMITS = Object.freeze({
  archiveBytes: 2 * 1024 * 1024 * 1024,
  configBytes: 4 * 1024 * 1024,
  entries: 512,
  jsonDepth: 128,
  layers: 128,
  layerUncompressedBytes: 1024 * 1024 * 1024,
  layersTotalUncompressedBytes: 1536 * 1024 * 1024,
  manifestBytes: 4 * 1024 * 1024,
  pathBytes: 1024,
  readChunkBytes: 1024 * 1024,
});

const PROVENANCE_SUBJECT_KEYS = Object.freeze([
  "schemaVersion",
  "kind",
  "status",
  "repository",
  "digest",
  "digestAlgorithm",
  "reference",
  "platform",
  "provenanceUri",
  "occurrenceCount",
  "lanes",
  "activationAuthority",
]);

const PROVENANCE_LANE_KEYS = Object.freeze(["lane", "count", "provenanceMaterialsSha256"]);

const REGISTRY_MANIFEST_MEDIA = Object.freeze({
  "application/vnd.docker.distribution.manifest.v2+json": Object.freeze({
    config: "application/vnd.docker.container.image.v1+json",
    layer: "application/vnd.docker.image.rootfs.diff.tar.gzip",
  }),
  "application/vnd.oci.image.manifest.v1+json": Object.freeze({
    config: "application/vnd.oci.image.config.v1+json",
    layer: "application/vnd.oci.image.layer.v1.tar+gzip",
  }),
});

function exactKeys(value, expected, code, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(code, `${label} must be an object`);
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    fail(code, `${label} keys must be exactly ${wanted.join(", ")}`);
  }
}

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    .join(",")}}`;
}

/**
 * The builder-image subject is consumed by both build capture and archive verification.
 * Its digest must therefore be independent of JavaScript property insertion order.
 */
export function canonicalBuilderImageSubjectSha256(value) {
  return sha256(Buffer.from(canonicalJson(value), "utf8"));
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function decodeUtf8(body, code, label) {
  try {
    return UTF8_DECODER.decode(body);
  } catch {
    fail(code, `${label} must be valid UTF-8`);
  }
}

function skipJsonWhitespace(text, state) {
  while (state.index < text.length && JSON_WHITESPACE.has(text.charCodeAt(state.index))) {
    state.index += 1;
  }
}

function scanJsonString(text, state, code, label) {
  const start = state.index;
  if (text[state.index] !== '"') fail(code, `${label} contains invalid JSON`);
  state.index += 1;
  while (state.index < text.length) {
    const value = text.charCodeAt(state.index);
    if (value === 0x22) {
      state.index += 1;
      const encoded = text.slice(start, state.index);
      try {
        return JSON.parse(encoded);
      } catch {
        fail(code, `${label} contains an invalid JSON string`);
      }
    }
    if (value < 0x20) fail(code, `${label} contains an unescaped control character`);
    if (value === 0x5c) {
      state.index += 1;
      if (state.index >= text.length || !'"\\/bfnrtu'.includes(text[state.index])) {
        fail(code, `${label} contains an invalid JSON escape`);
      }
      if (text[state.index] === "u") {
        const escape = text.slice(state.index + 1, state.index + 5);
        if (!/^[a-fA-F0-9]{4}$/u.test(escape)) {
          fail(code, `${label} contains an invalid Unicode escape`);
        }
        state.index += 4;
      }
    }
    state.index += 1;
  }
  fail(code, `${label} contains an unterminated JSON string`);
}

function scanJsonNumber(text, state, code, label) {
  const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/u.exec(
    text.slice(state.index),
  );
  if (!match) fail(code, `${label} contains an invalid JSON number`);
  state.index += match[0].length;
}

function scanJsonValue(text, state, code, label, depth) {
  if (depth > BUILDER_IMAGE_ARCHIVE_LIMITS.jsonDepth) {
    fail(code, `${label} exceeds the JSON nesting limit`);
  }
  skipJsonWhitespace(text, state);
  const token = text[state.index];
  if (token === '"') {
    scanJsonString(text, state, code, label);
    return;
  }
  if (token === "{") {
    state.index += 1;
    skipJsonWhitespace(text, state);
    const keys = new Set();
    if (text[state.index] === "}") {
      state.index += 1;
      return;
    }
    for (;;) {
      skipJsonWhitespace(text, state);
      const key = scanJsonString(text, state, code, label);
      if (keys.has(key)) fail(code, `${label} contains a duplicate object key`);
      keys.add(key);
      skipJsonWhitespace(text, state);
      if (text[state.index] !== ":") fail(code, `${label} contains an invalid object`);
      state.index += 1;
      scanJsonValue(text, state, code, label, depth + 1);
      skipJsonWhitespace(text, state);
      if (text[state.index] === "}") {
        state.index += 1;
        return;
      }
      if (text[state.index] !== ",") fail(code, `${label} contains an invalid object`);
      state.index += 1;
    }
  }
  if (token === "[") {
    state.index += 1;
    skipJsonWhitespace(text, state);
    if (text[state.index] === "]") {
      state.index += 1;
      return;
    }
    for (;;) {
      scanJsonValue(text, state, code, label, depth + 1);
      skipJsonWhitespace(text, state);
      if (text[state.index] === "]") {
        state.index += 1;
        return;
      }
      if (text[state.index] !== ",") fail(code, `${label} contains an invalid array`);
      state.index += 1;
    }
  }
  for (const literal of ["true", "false", "null"]) {
    if (text.startsWith(literal, state.index)) {
      state.index += literal.length;
      return;
    }
  }
  scanJsonNumber(text, state, code, label);
}

function parseStrictJson(body, maximumBytes, code, label) {
  if (!Buffer.isBuffer(body) || body.byteLength === 0 || body.byteLength > maximumBytes) {
    fail(code, `${label} must be a nonempty bounded buffer`);
  }
  const text = decodeUtf8(body, code, label);
  const state = { index: 0 };
  scanJsonValue(text, state, code, label, 0);
  skipJsonWhitespace(text, state);
  if (state.index !== text.length) fail(code, `${label} contains trailing JSON data`);
  try {
    return JSON.parse(text);
  } catch {
    fail(code, `${label} contains invalid JSON`);
  }
}

function assertSha256(value, code, label) {
  if (typeof value !== "string" || !SHA256_PATTERN.test(value)) {
    fail(code, `${label} must be a lowercase SHA-256`);
  }
}

function expectedProvenanceUri(digest) {
  return `pkg:docker/golang?digest=sha256:${digest}&platform=linux%2Farm64`;
}

function normalizeBuilderImageSubject(subject, expectedDigest) {
  const code = "AEN_D1A_BUILDER_PROVENANCE_SUBJECT_INVALID";
  exactKeys(subject, PROVENANCE_SUBJECT_KEYS, code, "builder-image provenance subject");
  if (
    subject.schemaVersion !== 1 ||
    subject.kind !== "agng.aen.d1a.builder-image-provenance-subject.v1" ||
    subject.status !== "BUILDER_IMAGE_PROVENANCE_BOUND" ||
    subject.repository !== PINNED_BUILDER_IMAGE.repository ||
    subject.digestAlgorithm !== PINNED_BUILDER_IMAGE.digestAlgorithm ||
    subject.digest !== expectedDigest ||
    subject.reference !== `${PINNED_BUILDER_IMAGE.repository}@sha256:${expectedDigest}` ||
    subject.platform !== PINNED_BUILDER_IMAGE.platform ||
    subject.provenanceUri !== expectedProvenanceUri(expectedDigest) ||
    subject.occurrenceCount !== 4 ||
    subject.activationAuthority !== "NONE" ||
    !Array.isArray(subject.lanes) ||
    subject.lanes.length !== 2
  ) {
    fail(code, "builder-image provenance subject is not the exact two-lane pinned contract");
  }
  const normalizedLanes = subject.lanes.map((lane, index) => {
    exactKeys(lane, PROVENANCE_LANE_KEYS, code, `builder-image provenance lane ${index}`);
    const expectedLane = index === 0 ? "A" : "B";
    if (lane.lane !== expectedLane || lane.count !== 2) {
      fail(code, "builder-image provenance lanes must be ordered A/B with two occurrences each");
    }
    assertSha256(lane.provenanceMaterialsSha256, code, "provenance material-set SHA-256");
    return {
      lane: lane.lane,
      count: lane.count,
      provenanceMaterialsSha256: lane.provenanceMaterialsSha256,
    };
  });
  if (
    normalizedLanes[0].provenanceMaterialsSha256 === normalizedLanes[1].provenanceMaterialsSha256
  ) {
    fail(code, "independent lanes must carry distinct provenance material-set identities");
  }
  return {
    schemaVersion: 1,
    kind: subject.kind,
    status: subject.status,
    repository: subject.repository,
    digest: subject.digest,
    digestAlgorithm: subject.digestAlgorithm,
    reference: subject.reference,
    platform: subject.platform,
    provenanceUri: subject.provenanceUri,
    occurrenceCount: subject.occurrenceCount,
    lanes: normalizedLanes,
    activationAuthority: subject.activationAuthority,
  };
}

function stringAnnotations(value, code, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(code, `${label} must be an object`);
  }
  const normalized = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key.length === 0 || typeof entry !== "string") {
      fail(code, `${label} must contain only nonempty string keys and string values`);
    }
    normalized[key] = entry;
  }
  return normalized;
}

function descriptor(value, expectedMediaType, code, label, annotations = "FORBIDDEN") {
  exactKeys(
    value,
    annotations === "FORBIDDEN"
      ? ["mediaType", "size", "digest"]
      : ["mediaType", "size", "digest", "annotations"],
    code,
    label,
  );
  const acceptedMediaTypes = Array.isArray(expectedMediaType)
    ? expectedMediaType
    : [expectedMediaType];
  if (
    !acceptedMediaTypes.includes(value.mediaType) ||
    !Number.isSafeInteger(value.size) ||
    value.size <= 0 ||
    typeof value.digest !== "string" ||
    !/^sha256:[a-f0-9]{64}$/u.test(value.digest)
  ) {
    fail(code, `${label} is not an exact SHA-256 descriptor`);
  }
  const normalized = { mediaType: value.mediaType, size: value.size, digest: value.digest };
  if (annotations !== "FORBIDDEN") {
    normalized.annotations = stringAnnotations(value.annotations, code, `${label} annotations`);
  }
  return normalized;
}

function parseRegistryManifest(body, expectedDigest) {
  const code = "AEN_D1A_BUILDER_REGISTRY_MANIFEST_INVALID";
  if (body.byteLength > BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes) {
    fail(code, "raw registry manifest exceeds the byte limit");
  }
  const actualDigest = sha256(body);
  if (actualDigest !== expectedDigest) {
    fail(code, "raw registry manifest bytes do not hash directly to the pinned digest");
  }
  const value = parseStrictJson(
    body,
    BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes,
    code,
    "raw registry manifest",
  );
  if (
    value &&
    typeof value === "object" &&
    ("manifests" in value ||
      value.mediaType === "application/vnd.docker.distribution.manifest.list.v2+json" ||
      value.mediaType === "application/vnd.oci.image.index.v1+json")
  ) {
    fail(code, "a registry index or manifest list is not a platform manifest");
  }
  exactKeys(
    value,
    ["schemaVersion", "mediaType", "config", "layers", "annotations"],
    code,
    "registry manifest",
  );
  const media = REGISTRY_MANIFEST_MEDIA[value.mediaType];
  if (value.schemaVersion !== 2 || !media) {
    fail(code, "registry manifest media type or schema version is unsupported");
  }
  const config = descriptor(value.config, media.config, code, "registry config descriptor");
  if (
    !Array.isArray(value.layers) ||
    value.layers.length === 0 ||
    value.layers.length > BUILDER_IMAGE_ARCHIVE_LIMITS.layers
  ) {
    fail(code, "registry manifest layers must be nonempty and bounded");
  }
  const layers = value.layers.map((entry, index) =>
    descriptor(entry, media.layer, code, `registry layer descriptor ${index}`),
  );
  const annotations = stringAnnotations(value.annotations, code, "registry manifest annotations");
  if (annotations["com.docker.official-images.bashbrew.arch"] !== "arm64v8") {
    fail(code, "registry manifest does not carry the pinned arm64v8 architecture annotation");
  }
  return {
    bytes: body.byteLength,
    sha256: actualDigest,
    mediaType: value.mediaType,
    config,
    layers,
    annotations,
  };
}

function readerFromBuffer(body) {
  if (!Buffer.isBuffer(body)) {
    fail("AEN_D1A_BUILDER_ARCHIVE_INVALID", "Docker archive must be a Buffer");
  }
  return {
    size: body.byteLength,
    read(offset, length) {
      if (
        !Number.isSafeInteger(offset) ||
        !Number.isSafeInteger(length) ||
        offset < 0 ||
        length < 0 ||
        offset + length > body.byteLength
      ) {
        fail("AEN_D1A_BUILDER_ARCHIVE_INVALID", "Docker archive read exceeds its bounds");
      }
      return body.subarray(offset, offset + length);
    },
  };
}

function readerFromDescriptor(descriptorNumber, size) {
  return {
    size,
    read(offset, length) {
      if (
        !Number.isSafeInteger(offset) ||
        !Number.isSafeInteger(length) ||
        offset < 0 ||
        length < 0 ||
        offset + length > size
      ) {
        fail("AEN_D1A_BUILDER_ARCHIVE_INVALID", "Docker archive read exceeds its bounds");
      }
      const body = Buffer.allocUnsafe(length);
      let received = 0;
      while (received < length) {
        const count = readSync(
          descriptorNumber,
          body,
          received,
          length - received,
          offset + received,
        );
        if (count === 0) {
          fail("AEN_D1A_BUILDER_ARCHIVE_DRIFT", "Docker archive ended during a stable read");
        }
        received += count;
      }
      return body;
    },
  };
}

function hashReaderRange(reader, offset, bytes) {
  const hash = createHash("sha256");
  let consumed = 0;
  while (consumed < bytes) {
    const length = Math.min(BUILDER_IMAGE_ARCHIVE_LIMITS.readChunkBytes, bytes - consumed);
    hash.update(reader.read(offset + consumed, length));
    consumed += length;
  }
  return hash.digest("hex");
}

function isZeroBlock(block) {
  return block.every((byte) => byte === 0);
}

function tarString(header, offset, bytes, code, label) {
  const field = header.subarray(offset, offset + bytes);
  const nul = field.indexOf(0);
  const body = nul < 0 ? field : field.subarray(0, nul);
  if (nul >= 0 && field.subarray(nul).some((byte) => byte !== 0)) {
    fail(code, `${label} has nonzero bytes after its terminator`);
  }
  return decodeUtf8(body, code, label);
}

function tarOctal(header, offset, bytes, code, label, allowEmpty = false) {
  const field = header.subarray(offset, offset + bytes);
  if ((field[0] & 0x80) !== 0) fail(code, `${label} uses unsupported base-256 encoding`);
  const text = field.toString("ascii");
  if (
    [...text].some((character) => {
      const value = character.charCodeAt(0);
      return value !== 0 && value !== 0x20 && (value < 0x30 || value > 0x37);
    })
  ) {
    fail(code, `${label} is not an octal field`);
  }
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) === 0x20) start += 1;
  while (end > start && [0, 0x20].includes(text.charCodeAt(end - 1))) end -= 1;
  const trimmed = text.slice(start, end);
  if (trimmed === "") {
    if (allowEmpty) return 0;
    fail(code, `${label} is empty`);
  }
  if (!/^[0-7]+$/u.test(trimmed)) fail(code, `${label} is not canonical octal`);
  const value = Number.parseInt(trimmed, 8);
  if (!Number.isSafeInteger(value)) fail(code, `${label} exceeds safe integer range`);
  return value;
}

function tarChecksum(header, code) {
  const declared = tarOctal(header, 148, 8, code, "tar checksum");
  const checksumBody = Buffer.from(header);
  checksumBody.fill(0x20, 148, 156);
  let actual = 0;
  for (const byte of checksumBody) actual += byte;
  if (actual !== declared) fail(code, "tar header checksum is invalid");
}

function canonicalTarPath(raw, directory, code) {
  if (
    typeof raw !== "string" ||
    raw.length === 0 ||
    raw.includes("\0") ||
    raw.includes("\\") ||
    raw.startsWith("/") ||
    /^[A-Za-z]:/u.test(raw)
  ) {
    fail(code, "tar path is absolute or contains an alias");
  }
  const value = directory && raw.endsWith("/") ? raw.slice(0, -1) : raw;
  if (
    value.length === 0 ||
    (!directory && raw.endsWith("/")) ||
    value.normalize("NFC") !== value ||
    path.posix.normalize(value) !== value ||
    value.split("/").some((part) => part === "" || part === "." || part === "..") ||
    Buffer.byteLength(value, "utf8") > BUILDER_IMAGE_ARCHIVE_LIMITS.pathBytes
  ) {
    fail(code, "tar path is not canonical NFC relative form");
  }
  return value;
}

function tarPath(header, directory, code) {
  const name = tarString(header, 0, 100, code, "tar name");
  const prefix = tarString(header, 345, 155, code, "tar prefix");
  if (prefix !== "") fail(code, "Docker 29 outer tar paths may not use the ustar prefix field");
  return canonicalTarPath(name, directory, code);
}

function caseFold(value) {
  return value.normalize("NFC").toLocaleLowerCase("en-US");
}

function parseOuterTar(reader) {
  const code = "AEN_D1A_BUILDER_ARCHIVE_INVALID";
  if (
    !Number.isSafeInteger(reader.size) ||
    reader.size < TAR_END_BYTES ||
    reader.size > BUILDER_IMAGE_ARCHIVE_LIMITS.archiveBytes ||
    reader.size % TAR_BLOCK_BYTES !== 0
  ) {
    fail(code, "Docker archive must be one bounded block-aligned tar stream");
  }
  const entries = [];
  const exactNames = new Set();
  const foldedNames = new Set();
  let offset = 0;
  let terminated = false;
  while (offset < reader.size) {
    const header = reader.read(offset, TAR_BLOCK_BYTES);
    if (isZeroBlock(header)) {
      if (offset + TAR_END_BYTES > reader.size) fail(code, "tar has only one end block");
      const second = reader.read(offset + TAR_BLOCK_BYTES, TAR_BLOCK_BYTES);
      if (!isZeroBlock(second)) fail(code, "tar contains a single zero block before payload data");
      for (
        let trailing = offset + TAR_END_BYTES;
        trailing < reader.size;
        trailing += TAR_BLOCK_BYTES
      ) {
        if (!isZeroBlock(reader.read(trailing, TAR_BLOCK_BYTES))) {
          fail(code, "tar contains hidden data after its end marker");
        }
      }
      terminated = true;
      break;
    }
    if (entries.length >= BUILDER_IMAGE_ARCHIVE_LIMITS.entries) {
      fail(code, "Docker archive exceeds the entry limit");
    }
    tarChecksum(header, code);
    if (
      !header.subarray(257, 263).equals(Buffer.from("ustar\0", "ascii")) ||
      !header.subarray(263, 265).equals(Buffer.from("00", "ascii"))
    ) {
      fail(code, "outer archive must use unambiguous POSIX ustar headers");
    }
    const typeFlag = header[156];
    const regular = REGULAR_TYPE_FLAGS.has(typeFlag);
    const directory = typeFlag === DIRECTORY_TYPE_FLAG;
    if (!regular && !directory) {
      fail(code, "outer archive may not contain links, special files, PAX, or GNU extensions");
    }
    if (tarString(header, 157, 100, code, "tar link name") !== "") {
      fail(code, "outer archive entries may not carry link targets");
    }
    const entryPath = tarPath(header, directory, code);
    const mode = tarOctal(header, 100, 8, code, "tar mode");
    const uid = tarOctal(header, 108, 8, code, "tar uid");
    const gid = tarOctal(header, 116, 8, code, "tar gid");
    const size = tarOctal(header, 124, 12, code, "tar size");
    const mtime = tarOctal(header, 136, 12, code, "tar mtime");
    const deviceMajor = tarOctal(header, 329, 8, code, "tar device major", true);
    const deviceMinor = tarOctal(header, 337, 8, code, "tar device minor", true);
    if (
      mode !==
        (directory ? 0o755 : ["index.json", "manifest.json"].includes(entryPath) ? 0o644 : 0o444) ||
      uid !== 0 ||
      gid !== 0 ||
      mtime !== 0 ||
      deviceMajor !== 0 ||
      deviceMinor !== 0 ||
      tarString(header, 265, 32, code, "tar user name") !== "" ||
      tarString(header, 297, 32, code, "tar group name") !== "" ||
      header.subarray(500).some((byte) => byte !== 0)
    ) {
      fail(code, "outer archive header metadata differs from canonical Docker 29 output");
    }
    if (directory && size !== 0) fail(code, "outer archive directories must be empty entries");
    const folded = caseFold(entryPath);
    if (exactNames.has(entryPath) || foldedNames.has(folded)) {
      fail(code, "outer archive contains duplicate or case-fold-equivalent paths");
    }
    exactNames.add(entryPath);
    foldedNames.add(folded);
    const dataOffset = offset + TAR_BLOCK_BYTES;
    if (dataOffset + size > reader.size) fail(code, "outer archive entry body is truncated");
    entries.push({
      path: entryPath,
      type: regular ? "file" : "directory",
      size,
      dataOffset,
      sha256: regular ? hashReaderRange(reader, dataOffset, size) : null,
    });
    const padded = Math.ceil(size / TAR_BLOCK_BYTES) * TAR_BLOCK_BYTES;
    if (padded > size && reader.read(dataOffset + size, padded - size).some((byte) => byte !== 0)) {
      fail(code, "outer archive entry padding must be all zero bytes");
    }
    offset = dataOffset + padded;
  }
  if (!terminated) fail(code, "outer archive has no two-block end marker");
  return {
    bytes: reader.size,
    sha256: hashReaderRange(reader, 0, reader.size),
    entries,
  };
}

function readEntryBody(reader, entry, maximumBytes, label) {
  if (!entry || entry.type !== "file" || entry.size <= 0 || entry.size > maximumBytes) {
    fail("AEN_D1A_BUILDER_ARCHIVE_TOPOLOGY_INVALID", `${label} is missing or exceeds its limit`);
  }
  return reader.read(entry.dataOffset, entry.size);
}

function blobPath(digest) {
  return `blobs/sha256/${digest.slice("sha256:".length)}`;
}

function parseDockerManifest(body, registry) {
  const code = "AEN_D1A_BUILDER_ARCHIVE_TOPOLOGY_INVALID";
  const value = parseStrictJson(
    body,
    BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes,
    code,
    "Docker archive manifest.json",
  );
  if (!Array.isArray(value) || value.length !== 1) {
    fail(code, "Docker archive manifest must identify exactly one image");
  }
  const image = value[0];
  exactKeys(image, ["Config", "RepoTags", "Layers"], code, "Docker archive image entry");
  if (
    typeof image.Config !== "string" ||
    !Array.isArray(image.Layers) ||
    image.Layers.length !== registry.layers.length ||
    !(image.RepoTags === null || (Array.isArray(image.RepoTags) && image.RepoTags.length === 0))
  ) {
    fail(code, "Docker archive image entry is not the exact untagged single-image topology");
  }
  const configPath = canonicalTarPath(image.Config, false, code);
  if (configPath !== blobPath(registry.config.digest)) {
    fail(code, "Docker manifest config does not match the pinned registry descriptor");
  }
  const layerPaths = image.Layers.map((entry) => canonicalTarPath(entry, false, code));
  if (new Set(layerPaths).size !== layerPaths.length) {
    fail(code, "Docker archive manifest repeats a layer path");
  }
  for (const [index, layerPath] of layerPaths.entries()) {
    if (layerPath !== blobPath(registry.layers[index].digest)) {
      fail(code, `Docker manifest layer ${index} does not match the registry descriptor order`);
    }
  }
  if (layerPaths.includes(configPath) || configPath === "manifest.json") {
    fail(code, "Docker archive manifest aliases config, layers, or manifest.json");
  }
  return { configPath, layerPaths };
}

function readBlobBody(reader, entriesByPath, value, maximumBytes, label) {
  const code = "AEN_D1A_BUILDER_ARCHIVE_TOPOLOGY_INVALID";
  const entry = entriesByPath.get(blobPath(value.digest));
  if (
    !entry ||
    entry.type !== "file" ||
    entry.size !== value.size ||
    entry.sha256 !== value.digest.slice(7)
  ) {
    fail(code, `${label} does not match its content-addressed descriptor`);
  }
  return readEntryBody(reader, entry, maximumBytes, label);
}

function exactAnnotations(value, expected, code, label) {
  const normalized = stringAnnotations(value, code, label);
  if (canonicalJson(normalized) !== canonicalJson(expected)) {
    fail(code, `${label} does not match the exact Docker-save graph contract`);
  }
  return normalized;
}

function parseOciIndex(body, registry) {
  const code = "AEN_D1A_BUILDER_OCI_INDEX_INVALID";
  const value = parseStrictJson(
    body,
    BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes,
    code,
    "Docker-save OCI index",
  );
  exactKeys(value, ["schemaVersion", "mediaType", "manifests"], code, "OCI index");
  if (
    value.schemaVersion !== 2 ||
    value.mediaType !== "application/vnd.oci.image.index.v1+json" ||
    !Array.isArray(value.manifests) ||
    value.manifests.length !== 2
  ) {
    fail(code, "OCI index must contain exactly the pinned image and one auxiliary attestation");
  }
  const image = descriptor(
    value.manifests[0],
    "application/vnd.oci.image.manifest.v1+json",
    code,
    "OCI pinned image descriptor",
    "REQUIRED",
  );
  if (image.digest !== `sha256:${registry.sha256}` || image.size !== registry.bytes) {
    fail(code, "OCI index image descriptor does not identify the raw pinned manifest bytes");
  }
  exactAnnotations(
    image.annotations,
    { "containerd.io/distribution.source.docker.io": "library/golang" },
    code,
    "OCI pinned image annotations",
  );
  const attestation = descriptor(
    value.manifests[1],
    "application/vnd.oci.image.manifest.v1+json",
    code,
    "OCI attestation descriptor",
    "REQUIRED",
  );
  exactAnnotations(
    attestation.annotations,
    { "io.containerd.manifest.subject": `sha256:${registry.sha256}` },
    code,
    "OCI attestation annotations",
  );
  if (attestation.digest === image.digest) {
    fail(code, "OCI attestation manifest must be distinct from the image manifest");
  }
  return { image, attestation };
}

function parseAttestationManifest(body) {
  const code = "AEN_D1A_BUILDER_ATTESTATION_INVALID";
  const value = parseStrictJson(
    body,
    BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes,
    code,
    "Docker-save attestation manifest",
  );
  exactKeys(
    value,
    ["schemaVersion", "mediaType", "config", "layers"],
    code,
    "attestation manifest",
  );
  if (
    value.schemaVersion !== 2 ||
    value.mediaType !== "application/vnd.oci.image.manifest.v1+json" ||
    !Array.isArray(value.layers) ||
    value.layers.length !== 2
  ) {
    fail(code, "attestation manifest must contain exactly SPDX and SLSA in-toto layers");
  }
  const config = descriptor(
    value.config,
    "application/vnd.oci.image.config.v1+json",
    code,
    "attestation config descriptor",
  );
  const predicates = ["https://spdx.dev/Document", "https://slsa.dev/provenance/v0.2"];
  const layers = value.layers.map((entry, index) => {
    const normalized = descriptor(
      entry,
      "application/vnd.in-toto+json",
      code,
      `attestation layer descriptor ${index}`,
      "REQUIRED",
    );
    exactAnnotations(
      normalized.annotations,
      { "in-toto.io/predicate-type": predicates[index] },
      code,
      `attestation layer ${index} annotations`,
    );
    return normalized;
  });
  return { config, layers };
}

function parseAttestationConfig(body, attestation) {
  const code = "AEN_D1A_BUILDER_ATTESTATION_INVALID";
  const value = parseStrictJson(
    body,
    BUILDER_IMAGE_ARCHIVE_LIMITS.configBytes,
    code,
    "Docker-save attestation config",
  );
  exactKeys(value, ["architecture", "os", "config", "rootfs"], code, "attestation config");
  if (
    value.architecture !== "unknown" ||
    value.os !== "unknown" ||
    !value.config ||
    typeof value.config !== "object" ||
    Array.isArray(value.config) ||
    Object.keys(value.config).length !== 0 ||
    !value.rootfs ||
    typeof value.rootfs !== "object" ||
    Array.isArray(value.rootfs) ||
    Object.keys(value.rootfs).sort().join(",") !== "diff_ids,type" ||
    value.rootfs.type !== "layers" ||
    !Array.isArray(value.rootfs.diff_ids) ||
    value.rootfs.diff_ids.length !== attestation.layers.length
  ) {
    fail(code, "attestation config is not the exact non-runtime unknown-platform envelope");
  }
  for (const [index, diffId] of value.rootfs.diff_ids.entries()) {
    if (diffId !== attestation.layers[index].digest) {
      fail(code, "attestation config diff IDs do not match ordered in-toto layers");
    }
  }
  return {
    bytes: body.byteLength,
    sha256: sha256(body),
    architecture: value.architecture,
    os: value.os,
    diffIds: [...value.rootfs.diff_ids],
  };
}

function validateOciTopology({ reader, archiveEntries, rawManifestBody, registry }) {
  const code = "AEN_D1A_BUILDER_ARCHIVE_TOPOLOGY_INVALID";
  const entriesByPath = new Map(archiveEntries.map((entry) => [entry.path, entry]));
  const directoryPaths = archiveEntries
    .filter((entry) => entry.type === "directory")
    .map((entry) => entry.path);
  if (canonicalJson(directoryPaths) !== canonicalJson(["blobs", "blobs/sha256"])) {
    fail(code, "Docker 29 archive directories must be exactly blobs and blobs/sha256");
  }
  for (const entry of archiveEntries) {
    if (
      entry.type === "file" &&
      !["index.json", "manifest.json", "oci-layout"].includes(entry.path) &&
      !/^blobs\/sha256\/[a-f0-9]{64}$/u.test(entry.path)
    ) {
      fail(code, `Docker 29 archive contains unsupported payload ${entry.path}`);
    }
    if (
      entry.type === "file" &&
      entry.path.startsWith("blobs/sha256/") &&
      entry.sha256 !== path.posix.basename(entry.path)
    ) {
      fail(code, `Docker 29 archive blob ${entry.path} does not hash to its path identity`);
    }
  }
  const layoutBody = readEntryBody(
    reader,
    entriesByPath.get("oci-layout"),
    BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes,
    "oci-layout",
  );
  const layout = parseStrictJson(
    layoutBody,
    BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes,
    code,
    "oci-layout",
  );
  exactKeys(layout, ["imageLayoutVersion"], code, "oci-layout");
  if (layout.imageLayoutVersion !== "1.0.0") {
    fail(code, "Docker-save OCI layout version must be exactly 1.0.0");
  }
  const indexBody = readEntryBody(
    reader,
    entriesByPath.get("index.json"),
    BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes,
    "index.json",
  );
  const index = parseOciIndex(indexBody, registry);
  const imageManifestBody = readBlobBody(
    reader,
    entriesByPath,
    index.image,
    BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes,
    "pinned image manifest blob",
  );
  if (!imageManifestBody.equals(rawManifestBody)) {
    fail(
      code,
      "archived pinned manifest blob differs byte-for-byte from the raw registry manifest",
    );
  }
  const attestationManifestBody = readBlobBody(
    reader,
    entriesByPath,
    index.attestation,
    BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes,
    "attestation manifest blob",
  );
  const attestation = parseAttestationManifest(attestationManifestBody);
  const attestationConfigBody = readBlobBody(
    reader,
    entriesByPath,
    attestation.config,
    BUILDER_IMAGE_ARCHIVE_LIMITS.configBytes,
    "attestation config blob",
  );
  const attestationConfig = parseAttestationConfig(attestationConfigBody, attestation);
  for (const [indexValue, layer] of attestation.layers.entries()) {
    const body = readBlobBody(
      reader,
      entriesByPath,
      layer,
      BUILDER_IMAGE_ARCHIVE_LIMITS.layerUncompressedBytes,
      `attestation layer ${indexValue}`,
    );
    if (sha256(body) !== attestationConfig.diffIds[indexValue].slice(7)) {
      fail(code, `attestation layer ${indexValue} differs from its uncompressed diff ID`);
    }
  }
  const reachable = new Set([
    index.image.digest,
    registry.config.digest,
    ...registry.layers.map((entry) => entry.digest),
    index.attestation.digest,
    attestation.config.digest,
    ...attestation.layers.map((entry) => entry.digest),
  ]);
  if (reachable.size !== 11) {
    fail(code, "Docker-save graph roles must resolve to eleven distinct blobs");
  }
  const actualBlobs = archiveEntries
    .filter((entry) => entry.type === "file" && entry.path.startsWith("blobs/sha256/"))
    .map((entry) => `sha256:${path.posix.basename(entry.path)}`);
  if (
    actualBlobs.length !== reachable.size ||
    actualBlobs.some((digest) => !reachable.has(digest))
  ) {
    fail(code, "Docker-save archive contains a missing or unreferenced graph blob");
  }
  return {
    entriesByPath,
    index: {
      bytes: indexBody.byteLength,
      sha256: sha256(indexBody),
      image: index.image,
      attestation: index.attestation,
    },
    layout: {
      bytes: layoutBody.byteLength,
      sha256: sha256(layoutBody),
      imageLayoutVersion: "1.0.0",
    },
    attestation: {
      manifest: {
        bytes: attestationManifestBody.byteLength,
        sha256: sha256(attestationManifestBody),
      },
      config: attestationConfig,
      layers: attestation.layers.map((entry) => ({
        mediaType: entry.mediaType,
        bytes: entry.size,
        sha256: entry.digest.slice(7),
        predicateType: entry.annotations["in-toto.io/predicate-type"],
      })),
      activationAuthority: "NONE_AUXILIARY_ATTESTATION",
    },
  };
}

function parseImageConfig(body, registry) {
  const code = "AEN_D1A_BUILDER_IMAGE_CONFIG_INVALID";
  if (
    body.byteLength !== registry.config.size ||
    sha256(body) !== registry.config.digest.slice(7)
  ) {
    fail(code, "archived image config bytes do not match the registry descriptor");
  }
  const value = parseStrictJson(
    body,
    BUILDER_IMAGE_ARCHIVE_LIMITS.configBytes,
    code,
    "builder image config",
  );
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(code, "builder image config must be an object");
  }
  if (
    value.os !== PINNED_BUILDER_IMAGE.os ||
    value.architecture !== PINNED_BUILDER_IMAGE.architecture ||
    (value.variant !== undefined && value.variant !== PINNED_BUILDER_IMAGE.variant)
  ) {
    fail(code, "builder image config is not linux/arm64/v8 compatible");
  }
  if (
    !value.config ||
    typeof value.config !== "object" ||
    Array.isArray(value.config) ||
    !Array.isArray(value.config.Env)
  ) {
    fail(code, "builder image config must carry an environment array");
  }
  const environment = new Map();
  for (const entry of value.config.Env) {
    if (typeof entry !== "string" || !entry.includes("=")) {
      fail(code, "builder image environment entries must be KEY=VALUE strings");
    }
    const separator = entry.indexOf("=");
    const key = entry.slice(0, separator);
    if (key === "" || environment.has(key)) {
      fail(code, "builder image environment contains an empty or duplicate key");
    }
    environment.set(key, entry.slice(separator + 1));
  }
  if (environment.get("GOLANG_VERSION") !== PINNED_BUILDER_IMAGE.goVersion) {
    fail(code, "builder image GOLANG_VERSION is not exactly pinned");
  }
  if (
    !value.rootfs ||
    typeof value.rootfs !== "object" ||
    Array.isArray(value.rootfs) ||
    Object.keys(value.rootfs).sort().join(",") !== "diff_ids,type" ||
    value.rootfs.type !== "layers" ||
    !Array.isArray(value.rootfs.diff_ids) ||
    value.rootfs.diff_ids.length !== registry.layers.length
  ) {
    fail(code, "builder image rootfs is not an exact ordered layer set");
  }
  const diffIds = value.rootfs.diff_ids.map((entry) => {
    if (typeof entry !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(entry)) {
      fail(code, "builder image rootfs contains a non-SHA-256 diff ID");
    }
    return entry;
  });
  return {
    bytes: body.byteLength,
    sha256: sha256(body),
    os: value.os,
    architecture: value.architecture,
    variant: PINNED_BUILDER_IMAGE.variant,
    goVersion: environment.get("GOLANG_VERSION"),
    diffIds,
  };
}

function uncompressedLayerIdentity(reader, entry, distribution, expectedDiffId, index) {
  const code = "AEN_D1A_BUILDER_LAYER_INVALID";
  if (
    !entry ||
    entry.type !== "file" ||
    entry.size !== distribution.size ||
    entry.sha256 !== distribution.digest.slice("sha256:".length)
  ) {
    fail(code, `compressed layer ${index} does not match its registry descriptor`);
  }
  const compressed = reader.read(entry.dataOffset, entry.size);
  if (
    compressed.byteLength < 18 ||
    compressed[0] !== 0x1f ||
    compressed[1] !== 0x8b ||
    compressed[2] !== 8
  ) {
    fail(code, `layer ${index} is not an exact gzip-compressed Docker 29 blob`);
  }
  if ((compressed[3] & 0xe0) !== 0) {
    fail(code, `layer ${index} sets reserved gzip flags`);
  }
  let uncompressed;
  try {
    uncompressed = gunzipSync(compressed, {
      maxOutputLength: BUILDER_IMAGE_ARCHIVE_LIMITS.layerUncompressedBytes,
    });
  } catch (error) {
    fail(
      code,
      `layer ${index} could not be boundedly decompressed (${error.code ?? "invalid gzip"})`,
    );
  }
  const digest = sha256(uncompressed);
  if (digest !== expectedDiffId.slice("sha256:".length)) {
    fail(code, `ordered uncompressed layer ${index} does not match config rootfs.diff_ids`);
  }
  return {
    index,
    compressedBytes: compressed.byteLength,
    compressedSha256: entry.sha256,
    uncompressedBytes: uncompressed.byteLength,
    uncompressedSha256: digest,
    diffId: expectedDiffId,
    distribution,
  };
}

function verifyWithReader({ reader, rawManifestBody, builderImageSubject, expectedDigest }) {
  assertSha256(expectedDigest, "AEN_D1A_BUILDER_SUBJECT_INVALID", "expected manifest digest");
  const normalizedSubject = normalizeBuilderImageSubject(builderImageSubject, expectedDigest);
  const registry = parseRegistryManifest(rawManifestBody, expectedDigest);
  const archive = parseOuterTar(reader);
  const manifestEntry = archive.entries.find((entry) => entry.path === "manifest.json");
  const dockerManifestBody = readEntryBody(
    reader,
    manifestEntry,
    BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes,
    "manifest.json",
  );
  const topology = parseDockerManifest(dockerManifestBody, registry);
  const oci = validateOciTopology({
    reader,
    archiveEntries: archive.entries,
    rawManifestBody,
    registry,
  });
  const configEntry = oci.entriesByPath.get(topology.configPath);
  const configBody = readEntryBody(
    reader,
    configEntry,
    BUILDER_IMAGE_ARCHIVE_LIMITS.configBytes,
    "image config",
  );
  const config = parseImageConfig(configBody, registry);
  const layers = topology.layerPaths.map((layerPath, index) => {
    const entry = oci.entriesByPath.get(layerPath);
    return uncompressedLayerIdentity(
      reader,
      entry,
      registry.layers[index],
      config.diffIds[index],
      index,
    );
  });
  const totalUncompressedBytes = layers.reduce(
    (total, entry) => total + entry.uncompressedBytes,
    0,
  );
  if (totalUncompressedBytes > BUILDER_IMAGE_ARCHIVE_LIMITS.layersTotalUncompressedBytes) {
    fail("AEN_D1A_BUILDER_LAYER_INVALID", "uncompressed layers exceed the aggregate byte limit");
  }
  const provenanceSubjectSha256 = canonicalBuilderImageSubjectSha256(normalizedSubject);
  const binding = {
    repository: normalizedSubject.repository,
    digestAlgorithm: normalizedSubject.digestAlgorithm,
    digest: normalizedSubject.digest,
    platform: normalizedSubject.platform,
    provenanceSubjectSha256,
    registryManifest: registry,
    dockerArchive: { bytes: archive.bytes, sha256: archive.sha256 },
    archiveTopology: {
      format: "DOCKER_SAVE_EXACT_REFERENCED_FILES_V1",
      regularFileCount: archive.entries.filter((entry) => entry.type === "file").length,
      directoryCount: archive.entries.filter((entry) => entry.type === "directory").length,
      manifestJson: { bytes: dockerManifestBody.byteLength, sha256: sha256(dockerManifestBody) },
      ociIndex: oci.index,
      ociLayout: oci.layout,
    },
    config,
    layers,
    auxiliaryAttestation: oci.attestation,
  };
  return deepFreeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-archive.v1",
    status: "BUILDER_IMAGE_ARCHIVE_VERIFIED_AUDIT_PENDING",
    builderImageSubject: normalizedSubject,
    builderImageSubjectSha256: provenanceSubjectSha256,
    imageBinding: binding,
    imageBindingSha256: sha256(Buffer.from(canonicalJson(binding), "utf8")),
    filesystemPathAuthority: "NONE_PATH_NEUTRAL",
    networkAuthority: "NONE",
    activationAuthority: "NONE",
  });
}

export function verifyBuilderImageArchiveBuffersForTestOnly({
  archiveBody,
  rawManifestBody,
  builderImageSubject,
  expectedManifestSha256,
}) {
  if (!Buffer.isBuffer(rawManifestBody)) {
    fail("AEN_D1A_BUILDER_REGISTRY_MANIFEST_INVALID", "raw registry manifest must be a Buffer");
  }
  return verifyWithReader({
    reader: readerFromBuffer(archiveBody),
    rawManifestBody,
    builderImageSubject,
    expectedDigest: expectedManifestSha256,
  });
}

function currentUid() {
  if (typeof process.getuid !== "function") {
    fail("AEN_D1A_BUILDER_CAPTURE_OWNER_INVALID", "builder image capture requires POSIX ownership");
  }
  return BigInt(process.getuid());
}

function modeOf(stat) {
  return Number(stat.mode & 0o777n);
}

function sameStat(left, right) {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.mode === right.mode &&
    left.uid === right.uid &&
    left.gid === right.gid &&
    left.nlink === right.nlink &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

function assertCanonicalAbsolute(value, label) {
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    !path.isAbsolute(value) ||
    path.resolve(value) !== value
  ) {
    fail("AEN_D1A_BUILDER_CAPTURE_PATH_INVALID", `${label} must be a canonical absolute path`);
  }
}

function isSynchronizedPath(value) {
  return ["/Library/Mobile Documents/", "/Dropbox/", "/Google Drive/", "/OneDrive/"].some(
    (marker) => value.includes(marker),
  );
}

function assertPrivateParent(filePath) {
  const parent = path.dirname(filePath);
  let stat;
  try {
    stat = lstatSync(parent, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_BUILDER_CAPTURE_OWNER_INVALID",
      `capture parent is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  const realParent = realpathSync(parent);
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== currentUid() ||
    (modeOf(stat) & PRIVATE_FILE_MODE_MASK) !== 0 ||
    realParent !== parent ||
    isSynchronizedPath(realParent)
  ) {
    fail(
      "AEN_D1A_BUILDER_CAPTURE_OWNER_INVALID",
      "capture parent must be an owner-owned non-symlink private directory",
    );
  }
  return stat;
}

function openPrivateStableFile(filePath, maximumBytes, label) {
  assertCanonicalAbsolute(filePath, label);
  const parentOpened = assertPrivateParent(filePath);
  let before;
  try {
    before = lstatSync(filePath, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_BUILDER_CAPTURE_INVALID",
      `${label} is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.uid !== currentUid() ||
    before.nlink !== 1n ||
    (modeOf(before) & PRIVATE_FILE_MODE_MASK) !== 0 ||
    (modeOf(before) & OWNER_READ_BIT) === 0 ||
    before.size <= 0n ||
    before.size > BigInt(maximumBytes) ||
    before.size > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    fail(
      "AEN_D1A_BUILDER_CAPTURE_INVALID",
      `${label} must be one owner-private bounded regular file`,
    );
  }
  let descriptor;
  try {
    descriptor = openSync(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(descriptor, { bigint: true });
    if (!sameStat(before, opened)) {
      fail("AEN_D1A_BUILDER_CAPTURE_DRIFT", `${label} changed before open`);
    }
    return {
      descriptor,
      path: filePath,
      parentPath: path.dirname(filePath),
      parentOpened,
      opened,
      size: Number(opened.size),
      label,
    };
  } catch (error) {
    if (descriptor !== undefined) closeSync(descriptor);
    throw error;
  }
}

function assertCaptureStable(capture) {
  const openedNow = fstatSync(capture.descriptor, { bigint: true });
  let pathNow;
  try {
    pathNow = lstatSync(capture.path, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_BUILDER_CAPTURE_DRIFT",
      `${capture.label} pathname disappeared (${error.code ?? "unknown error"})`,
    );
  }
  if (!sameStat(capture.opened, openedNow) || !sameStat(capture.opened, pathNow)) {
    fail(
      "AEN_D1A_BUILDER_CAPTURE_DRIFT",
      `${capture.label} descriptor or pathname identity changed during capture`,
    );
  }
  const parentNow = assertPrivateParent(capture.path);
  if (!sameStat(capture.parentOpened, parentNow)) {
    fail(
      "AEN_D1A_BUILDER_CAPTURE_DRIFT",
      `${capture.label} parent identity changed during capture`,
    );
  }
}

function captureInternal({
  archivePath,
  rawManifestPath,
  builderImageSubject,
  expectedManifestSha256,
  beforeFinalStat,
}) {
  if (archivePath === rawManifestPath) {
    fail("AEN_D1A_BUILDER_CAPTURE_PATH_INVALID", "archive and registry manifest paths must differ");
  }
  const archive = openPrivateStableFile(
    archivePath,
    BUILDER_IMAGE_ARCHIVE_LIMITS.archiveBytes,
    "Docker archive",
  );
  let rawManifest;
  try {
    rawManifest = openPrivateStableFile(
      rawManifestPath,
      BUILDER_IMAGE_ARCHIVE_LIMITS.manifestBytes,
      "raw registry manifest",
    );
    if (
      archive.opened.dev === rawManifest.opened.dev &&
      archive.opened.ino === rawManifest.opened.ino
    ) {
      fail("AEN_D1A_BUILDER_CAPTURE_PATH_INVALID", "capture inputs may not alias one inode");
    }
    const rawManifestBody = readerFromDescriptor(rawManifest.descriptor, rawManifest.size).read(
      0,
      rawManifest.size,
    );
    const result = verifyWithReader({
      reader: readerFromDescriptor(archive.descriptor, archive.size),
      rawManifestBody,
      builderImageSubject,
      expectedDigest: expectedManifestSha256,
    });
    if (beforeFinalStat !== undefined) beforeFinalStat();
    assertCaptureStable(archive);
    assertCaptureStable(rawManifest);
    return result;
  } finally {
    closeSync(archive.descriptor);
    if (rawManifest !== undefined) closeSync(rawManifest.descriptor);
  }
}

export function captureBuilderImageArchive({ archivePath, rawManifestPath, builderImageSubject }) {
  return captureInternal({
    archivePath,
    rawManifestPath,
    builderImageSubject,
    expectedManifestSha256: PINNED_BUILDER_IMAGE.digest,
  });
}

export function captureBuilderImageArchiveForTestOnly({
  archivePath,
  rawManifestPath,
  builderImageSubject,
  expectedManifestSha256,
  beforeFinalStat,
}) {
  if (beforeFinalStat !== undefined && typeof beforeFinalStat !== "function") {
    fail("AEN_D1A_BUILDER_CAPTURE_INVALID", "test-only race hook must be a function");
  }
  return captureInternal({
    archivePath,
    rawManifestPath,
    builderImageSubject,
    expectedManifestSha256,
    beforeFinalStat,
  });
}
