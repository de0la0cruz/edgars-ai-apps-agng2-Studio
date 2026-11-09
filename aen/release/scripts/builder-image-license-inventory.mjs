import { Buffer } from "node:buffer";
import { TextDecoder } from "node:util";
import { gunzipSync } from "node:zlib";

import { BUILDER_IMAGE_ARCHIVE_LIMITS, PINNED_BUILDER_IMAGE } from "./builder-image-archive.mjs";
import { fail, sha256 } from "./lib.mjs";

const ERROR = "AEN_D1A_BUILDER_LICENSE_INVENTORY_INVALID";
const TAR_BLOCK_BYTES = 512;
const TAR_END_BYTES = TAR_BLOCK_BYTES * 2;
const GO_ROOT = "usr/local/go";
const GO_ANCESTORS = Object.freeze(["usr", "usr/local", GO_ROOT]);
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
const REGULAR_TYPE_FLAGS = new Set([0x00, 0x30]);
const DIRECTORY_TYPE_FLAG = 0x35;
const LINK_TYPE_FLAGS = new Set([0x31, 0x32]);
const SPECIAL_TYPE_FLAGS = new Set([0x33, 0x34, 0x36, 0x37]);
const EXTENSION_TYPE_FLAGS = new Set([0x4b, 0x4c, 0x67, 0x78]);
const LICENSE_FAMILY =
  /^(?:LICENSE|LICENCE|COPYING|NOTICE|PATENTS)(?:[._-][A-Z0-9][A-Z0-9._-]*)?$/iu;

export const GO_DISTRIBUTION_LICENSE_INVENTORY_LIMITS = Object.freeze({
  entriesPerLayer: 100_000,
  licenseInputBytes: 2 * 1024 * 1024,
  licenseInputs: 256,
  licenseInputsTotalBytes: 16 * 1024 * 1024,
  pathBytes: 1024,
});

function rootInput(relativePath, bytes, digest) {
  return Object.freeze({
    relativePath,
    bytes,
    sha256: digest,
    classification: "GO_DISTRIBUTION_ROOT_LICENSE_INPUT",
  });
}

function vendoredInput(relativePath, bytes, digest) {
  return Object.freeze({
    relativePath,
    bytes,
    sha256: digest,
    classification: "GO_DISTRIBUTION_VENDORED_THIRD_PARTY_LICENSE_INPUT",
  });
}

function embeddedInput(relativePath, bytes, digest) {
  return Object.freeze({
    relativePath,
    bytes,
    sha256: digest,
    classification: "GO_DISTRIBUTION_EMBEDDED_THIRD_PARTY_LICENSE_INPUT",
  });
}

export const PINNED_GO_DISTRIBUTION_LICENSE_INPUTS = Object.freeze([
  rootInput("LICENSE", 1453, "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad"),
  rootInput("PATENTS", 1303, "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc"),
  vendoredInput(
    "src/cmd/compile/internal/ssa/_gen/vendor/golang.org/x/tools/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/cmd/compile/internal/ssa/_gen/vendor/golang.org/x/tools/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/cmd/vendor/github.com/google/pprof/LICENSE",
    11358,
    "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
  ),
  vendoredInput(
    "src/cmd/vendor/github.com/google/pprof/third_party/svgpan/LICENSE",
    1754,
    "154c946c17de61ca71d28e13673d76a5798e6e25995a7397fbae157afc8f62b4",
  ),
  vendoredInput(
    "src/cmd/vendor/github.com/ianlancetaylor/demangle/LICENSE",
    1479,
    "b73277f7730993ef8e7f80aed83e5309762fed4d77eced982abb2c00657c074d",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/arch/LICENSE",
    1453,
    "8cda009bd927676a95ee7ce2dae921442ac4d9584d041b56ecfcba6839032f0b",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/arch/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/build/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/build/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/mod/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/mod/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/sync/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/sync/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/sys/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/sys/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/telemetry/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/telemetry/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/term/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/term/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/text/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/text/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/tools/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/cmd/vendor/golang.org/x/tools/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/cmd/vendor/rsc.io/markdown/LICENSE",
    1479,
    "2d36597f7117c38b006835ae7f537487207d8ec407aa9d9980794b2030cbc067",
  ),
  embeddedInput(
    "src/crypto/internal/boring/LICENSE",
    9714,
    "56210f826b8f0fbac3160dfe55c97f4019eb6cdda3963b5a0eab8a8bdb62360e",
  ),
  vendoredInput(
    "src/vendor/golang.org/x/crypto/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/vendor/golang.org/x/crypto/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/vendor/golang.org/x/net/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/vendor/golang.org/x/net/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/vendor/golang.org/x/sys/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/vendor/golang.org/x/sys/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
  vendoredInput(
    "src/vendor/golang.org/x/text/LICENSE",
    1453,
    "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
  ),
  vendoredInput(
    "src/vendor/golang.org/x/text/PATENTS",
    1303,
    "96f408bfae65bf137fc2525d3ecb030271c50c1e90799f87abf8846d8dd505cc",
  ),
]);

export const PINNED_GO_DISTRIBUTION_LICENSE_INPUT_SET_SHA256 = sha256(
  Buffer.from(canonicalJson(PINNED_GO_DISTRIBUTION_LICENSE_INPUTS), "utf8"),
);

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    .join(",")}}`;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function decodeUtf8(body, label) {
  try {
    return UTF8_DECODER.decode(body);
  } catch {
    fail(ERROR, `${label} must be valid UTF-8`);
  }
}

function tarString(header, offset, bytes, label) {
  const field = header.subarray(offset, offset + bytes);
  const nul = field.indexOf(0);
  const body = nul < 0 ? field : field.subarray(0, nul);
  if (nul >= 0 && field.subarray(nul).some((byte) => byte !== 0)) {
    fail(ERROR, `${label} has nonzero bytes after its terminator`);
  }
  return decodeUtf8(body, label);
}

function tarOctal(header, offset, bytes, label, allowEmpty = false) {
  const field = header.subarray(offset, offset + bytes);
  if ((field[0] & 0x80) !== 0) fail(ERROR, `${label} uses unsupported base-256 encoding`);
  const text = field.toString("ascii");
  if (
    [...text].some((character) => {
      const value = character.charCodeAt(0);
      return value !== 0 && value !== 0x20 && (value < 0x30 || value > 0x37);
    })
  ) {
    fail(ERROR, `${label} is not an octal field`);
  }
  const trimmed = text.replace(/^ +/u, "").replace(/[\0 ]+$/u, "");
  if (trimmed === "") {
    if (allowEmpty) return 0;
    fail(ERROR, `${label} is empty`);
  }
  if (!/^[0-7]+$/u.test(trimmed)) fail(ERROR, `${label} is not canonical octal`);
  const value = Number.parseInt(trimmed, 8);
  if (!Number.isSafeInteger(value)) fail(ERROR, `${label} exceeds the safe integer range`);
  return value;
}

function verifyTarChecksum(header) {
  const declared = tarOctal(header, 148, 8, "tar checksum");
  const body = Buffer.from(header);
  body.fill(0x20, 148, 156);
  let actual = 0;
  for (const byte of body) actual += byte;
  if (actual !== declared) fail(ERROR, "tar header checksum is invalid");
}

function canonicalPathValue(combined, directory) {
  const value = directory && combined.endsWith("/") ? combined.slice(0, -1) : combined;
  if (
    value === "" ||
    (!directory && combined.endsWith("/")) ||
    value.includes("\0") ||
    value.includes("\\") ||
    value.startsWith("/") ||
    /^[A-Za-z]:/u.test(value) ||
    value.normalize("NFC") !== value ||
    value.split("/").some((part) => part === "" || part === "." || part === "..") ||
    Buffer.byteLength(value, "utf8") > GO_DISTRIBUTION_LICENSE_INVENTORY_LIMITS.pathBytes
  ) {
    fail(ERROR, "tar path is not canonical NFC relative form");
  }
  return value;
}

function canonicalTarPath(header, directory) {
  const name = tarString(header, 0, 100, "tar name");
  const prefix = tarString(header, 345, 155, "tar prefix");
  if (prefix.endsWith("/") || name === "") fail(ERROR, "tar path fields are ambiguous");
  return canonicalPathValue(prefix === "" ? name : `${prefix}/${name}`, directory);
}

function parsePaxRecords(body, layerIndex) {
  if (!Buffer.isBuffer(body) || body.byteLength === 0 || body.byteLength > 16 * 1024) {
    fail(ERROR, `layer ${layerIndex} PAX record body is not bounded`);
  }
  const records = new Map();
  let offset = 0;
  while (offset < body.byteLength) {
    const space = body.indexOf(0x20, offset);
    if (space < 0 || space - offset > 8) fail(ERROR, `layer ${layerIndex} PAX length is invalid`);
    const lengthText = body.subarray(offset, space).toString("ascii");
    if (!/^[1-9][0-9]*$/u.test(lengthText)) {
      fail(ERROR, `layer ${layerIndex} PAX length is not canonical decimal`);
    }
    const length = Number.parseInt(lengthText, 10);
    const end = offset + length;
    if (!Number.isSafeInteger(length) || end > body.byteLength || body[end - 1] !== 0x0a) {
      fail(ERROR, `layer ${layerIndex} PAX record length is inconsistent`);
    }
    const record = body.subarray(space + 1, end - 1);
    const separator = record.indexOf(0x3d);
    if (separator <= 0) fail(ERROR, `layer ${layerIndex} PAX record has no key/value boundary`);
    const key = decodeUtf8(record.subarray(0, separator), "PAX key");
    const value = decodeUtf8(record.subarray(separator + 1), `PAX ${key} value`);
    if (!/^(?:path|linkpath)$/u.test(key) || records.has(key) || value === "") {
      fail(ERROR, `layer ${layerIndex} PAX record is unsupported or repeated`);
    }
    records.set(key, value);
    offset = end;
  }
  return records;
}

function isZeroBlock(block) {
  return block.every((byte) => byte === 0);
}

function isRelevantPath(value) {
  return GO_ANCESTORS.includes(value) || value.startsWith(`${GO_ROOT}/`);
}

function caseFold(value) {
  return value.normalize("NFC").toLocaleLowerCase("en-US");
}

function isCaseFoldRelevantPath(value) {
  const folded = caseFold(value);
  return (
    GO_ANCESTORS.some((entry) => folded === caseFold(entry)) ||
    folded.startsWith(`${caseFold(GO_ROOT)}/`)
  );
}

function entryType(typeFlag) {
  if (REGULAR_TYPE_FLAGS.has(typeFlag)) return "file";
  if (typeFlag === DIRECTORY_TYPE_FLAG) return "directory";
  if (LINK_TYPE_FLAGS.has(typeFlag)) return "link";
  if (SPECIAL_TYPE_FLAGS.has(typeFlag)) return "special";
  fail(ERROR, `unsupported tar entry type 0x${typeFlag.toString(16).padStart(2, "0")}`);
}

function parseLayerTar(body, layerIndex) {
  if (
    !Buffer.isBuffer(body) ||
    body.byteLength < TAR_END_BYTES ||
    body.byteLength > BUILDER_IMAGE_ARCHIVE_LIMITS.layerUncompressedBytes ||
    body.byteLength % TAR_BLOCK_BYTES !== 0
  ) {
    fail(ERROR, `layer ${layerIndex} is not one bounded block-aligned tar stream`);
  }
  const entries = [];
  const exactRelevantPaths = new Set();
  const foldedRelevantPaths = new Set();
  let offset = 0;
  let terminated = false;
  let pendingPax;
  while (offset < body.byteLength) {
    const header = body.subarray(offset, offset + TAR_BLOCK_BYTES);
    if (isZeroBlock(header)) {
      if (
        offset + TAR_END_BYTES > body.byteLength ||
        !isZeroBlock(body.subarray(offset + TAR_BLOCK_BYTES, offset + TAR_END_BYTES))
      ) {
        fail(ERROR, `layer ${layerIndex} has only one tar end block`);
      }
      if (body.subarray(offset + TAR_END_BYTES).some((byte) => byte !== 0)) {
        fail(ERROR, `layer ${layerIndex} has hidden data after its tar end marker`);
      }
      if (pendingPax !== undefined) {
        fail(ERROR, `layer ${layerIndex} ends with an unconsumed PAX header`);
      }
      terminated = true;
      break;
    }
    if (entries.length >= GO_DISTRIBUTION_LICENSE_INVENTORY_LIMITS.entriesPerLayer) {
      fail(ERROR, `layer ${layerIndex} exceeds the entry limit`);
    }
    verifyTarChecksum(header);
    if (
      !header.subarray(257, 263).equals(Buffer.from("ustar\0", "ascii")) ||
      !header.subarray(263, 265).equals(Buffer.from("00", "ascii"))
    ) {
      fail(ERROR, `layer ${layerIndex} must use unambiguous POSIX ustar headers`);
    }
    const typeFlag = header[156];
    if ([0x4b, 0x4c, 0x67].includes(typeFlag)) {
      fail(ERROR, `layer ${layerIndex} contains a global PAX or GNU alias`);
    }
    const extension = typeFlag === 0x78;
    if (EXTENSION_TYPE_FLAGS.has(typeFlag) && !extension) {
      fail(ERROR, `layer ${layerIndex} contains an unsupported archive extension`);
    }
    const type = extension ? "pax" : entryType(typeFlag);
    const headerPath = canonicalTarPath(header, type === "directory");
    const size = tarOctal(header, 124, 12, "tar size");
    const dataOffset = offset + TAR_BLOCK_BYTES;
    if (dataOffset + size > body.byteLength) {
      fail(ERROR, `layer ${layerIndex} entry ${headerPath} is truncated`);
    }
    const padded = Math.ceil(size / TAR_BLOCK_BYTES) * TAR_BLOCK_BYTES;
    if (
      padded > size &&
      body.subarray(dataOffset + size, dataOffset + padded).some((byte) => byte !== 0)
    ) {
      fail(ERROR, `layer ${layerIndex} entry ${headerPath} has nonzero padding`);
    }
    if (extension) {
      if (pendingPax !== undefined) {
        fail(ERROR, `layer ${layerIndex} chains PAX headers ambiguously`);
      }
      pendingPax = parsePaxRecords(body.subarray(dataOffset, dataOffset + size), layerIndex);
      offset = dataOffset + padded;
      continue;
    }
    if (type !== "file" && size !== 0) {
      fail(ERROR, `layer ${layerIndex} non-file ${headerPath} carries a body`);
    }
    const pax = pendingPax;
    pendingPax = undefined;
    const entryPath =
      pax?.has("path") === true
        ? canonicalPathValue(pax.get("path"), type === "directory")
        : headerPath;
    const basename = entryPath.slice(entryPath.lastIndexOf("/") + 1);
    const whiteout = basename.startsWith(".wh.");
    const whiteoutSeparator = entryPath.lastIndexOf("/");
    const whiteoutParent = whiteoutSeparator < 0 ? "" : entryPath.slice(0, whiteoutSeparator);
    const whiteoutLeaf = basename.slice(".wh.".length);
    const whiteoutTarget =
      whiteout && basename !== ".wh..wh..opq"
        ? whiteoutParent === ""
          ? whiteoutLeaf
          : `${whiteoutParent}/${whiteoutLeaf}`
        : undefined;
    const relevant =
      isRelevantPath(entryPath) ||
      (whiteout &&
        (basename === ".wh..wh..opq"
          ? isRelevantPath(whiteoutParent)
          : isRelevantPath(whiteoutTarget)));
    if (!relevant && isCaseFoldRelevantPath(entryPath)) {
      fail(ERROR, `layer ${layerIndex} case-fold aliases the Go distribution with ${entryPath}`);
    }
    if (pax?.has("linkpath") === true && type !== "link") {
      fail(ERROR, `layer ${layerIndex} applies linkpath metadata to a non-link entry`);
    }
    if (relevant) {
      const folded = caseFold(entryPath);
      if (exactRelevantPaths.has(entryPath) || foldedRelevantPaths.has(folded)) {
        fail(ERROR, `layer ${layerIndex} repeats or case-fold aliases ${entryPath}`);
      }
      exactRelevantPaths.add(entryPath);
      foldedRelevantPaths.add(folded);
      if (type === "link" || type === "special") {
        fail(ERROR, `layer ${layerIndex} aliases the Go distribution with ${entryPath}`);
      }
    }
    if (basename.toLocaleLowerCase("en-US").startsWith(".wh.") && !whiteout) {
      fail(ERROR, `layer ${layerIndex} contains a case-fold whiteout alias`);
    }
    if (whiteout && (type !== "file" || size !== 0)) {
      fail(ERROR, `layer ${layerIndex} whiteout ${entryPath} is not an empty regular marker`);
    }
    if (pax !== undefined && isLicenseFamilyPath(entryPath)) {
      fail(ERROR, `layer ${layerIndex} license-family input ${entryPath} uses a PAX alias`);
    }
    entries.push({
      path: entryPath,
      type,
      size,
      dataOffset,
      whiteout,
      opaque: basename === ".wh..wh..opq",
    });
    offset = dataOffset + padded;
  }
  if (!terminated) fail(ERROR, `layer ${layerIndex} has no two-block tar end marker`);
  return entries;
}

function parentPaths(value) {
  const parts = value.split("/");
  const parents = [];
  for (let index = 1; index < parts.length; index += 1) {
    parents.push(parts.slice(0, index).join("/"));
  }
  return parents;
}

function classify(relativePath) {
  if (!relativePath.includes("/")) return "GO_DISTRIBUTION_ROOT_LICENSE_INPUT";
  if (relativePath.split("/").includes("vendor")) {
    return "GO_DISTRIBUTION_VENDORED_THIRD_PARTY_LICENSE_INPUT";
  }
  return "GO_DISTRIBUTION_EMBEDDED_THIRD_PARTY_LICENSE_INPUT";
}

function isLicenseFamilyPath(value) {
  if (!value.startsWith(`${GO_ROOT}/`)) return false;
  const basename = value.slice(value.lastIndexOf("/") + 1);
  return LICENSE_FAMILY.test(basename);
}

function removePath(finalFilesystem, target, layerIndex, opaque = false) {
  for (const [entryPath, entry] of finalFilesystem) {
    const selected = opaque
      ? entryPath.startsWith(`${target}/`)
      : entryPath === target || entryPath.startsWith(`${target}/`);
    if (selected && entry.layerIndex < layerIndex) finalFilesystem.delete(entryPath);
  }
}

function applyLayers(layerBodies) {
  if (
    !Array.isArray(layerBodies) ||
    layerBodies.length === 0 ||
    layerBodies.length > BUILDER_IMAGE_ARCHIVE_LIMITS.layers
  ) {
    fail(ERROR, "ordered layer bodies must be a nonempty bounded array");
  }
  const finalFilesystem = new Map();
  const globalRelevantCasefold = new Map();
  let totalUncompressedBytes = 0;
  for (const [layerIndex, body] of layerBodies.entries()) {
    totalUncompressedBytes += body.byteLength;
    if (totalUncompressedBytes > BUILDER_IMAGE_ARCHIVE_LIMITS.layersTotalUncompressedBytes) {
      fail(ERROR, "ordered layer bodies exceed the aggregate byte limit");
    }
    const entries = parseLayerTar(body, layerIndex);
    const normalRelevantPaths = new Set(
      entries
        .filter((entry) => !entry.whiteout && isRelevantPath(entry.path))
        .map((entry) => entry.path),
    );
    for (const entry of entries.filter((value) => value.whiteout)) {
      const parent = entry.path.slice(0, entry.path.lastIndexOf("/"));
      const basename = entry.path.slice(entry.path.lastIndexOf("/") + 1);
      if (entry.opaque) {
        if (isRelevantPath(parent)) removePath(finalFilesystem, parent, layerIndex, true);
        continue;
      }
      const leaf = basename.slice(".wh.".length);
      if (leaf === "" || leaf.includes("/")) {
        fail(ERROR, `layer ${layerIndex} contains an invalid whiteout marker`);
      }
      const target = parent === "" ? leaf : `${parent}/${leaf}`;
      if (!isRelevantPath(target) && isCaseFoldRelevantPath(target)) {
        fail(ERROR, `layer ${layerIndex} whiteout case-fold aliases ${target}`);
      }
      if (
        isRelevantPath(target) &&
        [...normalRelevantPaths].some(
          (normalPath) => normalPath === target || normalPath.startsWith(`${target}/`),
        )
      ) {
        fail(ERROR, `layer ${layerIndex} both whiteouts and recreates ${target}`);
      }
      if (isRelevantPath(target)) {
        const folded = caseFold(target);
        const priorSpelling = globalRelevantCasefold.get(folded);
        if (priorSpelling !== undefined && priorSpelling !== target) {
          fail(ERROR, `ordered layers case-fold alias ${priorSpelling} and whiteout ${target}`);
        }
        globalRelevantCasefold.set(folded, target);
        removePath(finalFilesystem, target, layerIndex, false);
      }
    }
    for (const entry of entries.filter((value) => !value.whiteout && isRelevantPath(value.path))) {
      const folded = caseFold(entry.path);
      const priorSpelling = globalRelevantCasefold.get(folded);
      if (priorSpelling !== undefined && priorSpelling !== entry.path) {
        fail(ERROR, `ordered layers case-fold alias ${priorSpelling} and ${entry.path}`);
      }
      globalRelevantCasefold.set(folded, entry.path);
      for (const parent of parentPaths(entry.path)) {
        const existingParent = finalFilesystem.get(parent);
        if (existingParent !== undefined && existingParent.type !== "directory") {
          fail(ERROR, `ordered layers place ${entry.path} beneath non-directory ${parent}`);
        }
      }
      if (GO_ANCESTORS.includes(entry.path) && entry.type !== "directory") {
        fail(ERROR, `ordered layers make Go distribution ancestor ${entry.path} non-directory`);
      }
      const prior = finalFilesystem.get(entry.path);
      if (prior !== undefined && prior.type !== entry.type) {
        fail(ERROR, `ordered layers replace ${entry.path} with a different entry type`);
      }
      if (isLicenseFamilyPath(entry.path)) {
        if (entry.type !== "file") {
          fail(ERROR, `license-family input ${entry.path} is not a regular file`);
        }
        if (
          entry.size <= 0 ||
          entry.size > GO_DISTRIBUTION_LICENSE_INVENTORY_LIMITS.licenseInputBytes
        ) {
          fail(ERROR, `license-family input ${entry.path} exceeds its byte bound`);
        }
      }
      finalFilesystem.set(entry.path, {
        type: entry.type,
        bytes: entry.size,
        bodyOffset: entry.dataOffset,
        layerBody: body,
        layerIndex,
      });
    }
  }
  const root = finalFilesystem.get(GO_ROOT);
  if (root?.type !== "directory") fail(ERROR, "final image has no regular Go distribution root");
  const inputs = [];
  let totalBytes = 0;
  for (const [entryPath, entry] of finalFilesystem) {
    if (!isLicenseFamilyPath(entryPath)) continue;
    if (inputs.length >= GO_DISTRIBUTION_LICENSE_INVENTORY_LIMITS.licenseInputs) {
      fail(ERROR, "final image exceeds the license-input count bound");
    }
    totalBytes += entry.bytes;
    if (totalBytes > GO_DISTRIBUTION_LICENSE_INVENTORY_LIMITS.licenseInputsTotalBytes) {
      fail(ERROR, "final image exceeds the aggregate license-input byte bound");
    }
    const relativePath = entryPath.slice(`${GO_ROOT}/`.length);
    const body = entry.layerBody.subarray(entry.bodyOffset, entry.bodyOffset + entry.bytes);
    inputs.push({
      relativePath,
      bytes: entry.bytes,
      sha256: sha256(body),
      classification: classify(relativePath),
    });
  }
  inputs.sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
  return { inputs, totalBytes };
}

function parseOuterArchiveFiles(archiveBody) {
  if (!Buffer.isBuffer(archiveBody) || archiveBody.byteLength % TAR_BLOCK_BYTES !== 0) {
    fail(ERROR, "verified Docker archive bytes are unavailable");
  }
  const files = new Map();
  let offset = 0;
  let terminated = false;
  while (offset < archiveBody.byteLength) {
    const header = archiveBody.subarray(offset, offset + TAR_BLOCK_BYTES);
    if (isZeroBlock(header)) {
      if (
        offset + TAR_END_BYTES > archiveBody.byteLength ||
        !isZeroBlock(archiveBody.subarray(offset + TAR_BLOCK_BYTES, offset + TAR_END_BYTES))
      ) {
        fail(ERROR, "verified Docker archive has an incomplete end marker");
      }
      terminated = true;
      break;
    }
    verifyTarChecksum(header);
    const typeFlag = header[156];
    const type = REGULAR_TYPE_FLAGS.has(typeFlag)
      ? "file"
      : typeFlag === DIRECTORY_TYPE_FLAG
        ? "directory"
        : fail(ERROR, "verified Docker archive unexpectedly contains an unsupported entry");
    const entryPath = canonicalTarPath(header, type === "directory");
    const size = tarOctal(header, 124, 12, "outer tar size");
    const dataOffset = offset + TAR_BLOCK_BYTES;
    const padded = Math.ceil(size / TAR_BLOCK_BYTES) * TAR_BLOCK_BYTES;
    if (dataOffset + padded > archiveBody.byteLength || files.has(entryPath)) {
      fail(ERROR, "verified Docker archive topology drifted during license enumeration");
    }
    if (type === "file") files.set(entryPath, archiveBody.subarray(dataOffset, dataOffset + size));
    offset = dataOffset + padded;
  }
  if (!terminated) fail(ERROR, "verified Docker archive has no end marker");
  return files;
}

function exactJson(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(ERROR, `${label} must be an object`);
  }
  return value;
}

function validateArchiveReceipt(archiveBody, archiveReceipt, files) {
  exactJson(archiveReceipt, "builder-image archive receipt");
  const subject = exactJson(archiveReceipt.builderImageSubject, "builder-image subject");
  const binding = exactJson(archiveReceipt.imageBinding, "builder-image binding");
  const archive = exactJson(binding.dockerArchive, "builder-image archive identity");
  const registry = exactJson(binding.registryManifest, "builder-image registry manifest");
  const config = exactJson(binding.config, "builder-image config");
  if (
    archiveReceipt.schemaVersion !== 1 ||
    archiveReceipt.kind !== "agng.aen.d1a.builder-image-archive.v1" ||
    archiveReceipt.status !== "BUILDER_IMAGE_ARCHIVE_VERIFIED_AUDIT_PENDING" ||
    archiveReceipt.filesystemPathAuthority !== "NONE_PATH_NEUTRAL" ||
    archiveReceipt.networkAuthority !== "NONE" ||
    archiveReceipt.activationAuthority !== "NONE" ||
    subject.repository !== PINNED_BUILDER_IMAGE.repository ||
    subject.digestAlgorithm !== PINNED_BUILDER_IMAGE.digestAlgorithm ||
    subject.digest !== PINNED_BUILDER_IMAGE.digest ||
    subject.reference !== PINNED_BUILDER_IMAGE.reference ||
    subject.platform !== PINNED_BUILDER_IMAGE.platform ||
    subject.activationAuthority !== "NONE" ||
    binding.repository !== PINNED_BUILDER_IMAGE.repository ||
    binding.digestAlgorithm !== PINNED_BUILDER_IMAGE.digestAlgorithm ||
    binding.digest !== PINNED_BUILDER_IMAGE.digest ||
    binding.platform !== PINNED_BUILDER_IMAGE.platform ||
    archiveReceipt.builderImageSubjectSha256 !==
      sha256(Buffer.from(canonicalJson(subject), "utf8")) ||
    archiveReceipt.imageBindingSha256 !== sha256(Buffer.from(canonicalJson(binding), "utf8")) ||
    binding.provenanceSubjectSha256 !== archiveReceipt.builderImageSubjectSha256 ||
    archive.bytes !== archiveBody.byteLength ||
    archive.sha256 !== sha256(archiveBody) ||
    registry.sha256 !== PINNED_BUILDER_IMAGE.digest ||
    config.os !== PINNED_BUILDER_IMAGE.os ||
    config.architecture !== PINNED_BUILDER_IMAGE.architecture ||
    config.variant !== PINNED_BUILDER_IMAGE.variant ||
    config.goVersion !== PINNED_BUILDER_IMAGE.goVersion ||
    !Array.isArray(config.diffIds) ||
    !Array.isArray(binding.layers) ||
    config.diffIds.length !== binding.layers.length ||
    binding.layers.length === 0 ||
    binding.layers.length > BUILDER_IMAGE_ARCHIVE_LIMITS.layers
  ) {
    fail(ERROR, "builder-image archive receipt is not the exact verified pinned-image binding");
  }
  const rawManifestBody = files.get(`blobs/sha256/${PINNED_BUILDER_IMAGE.digest}`);
  if (
    !rawManifestBody ||
    rawManifestBody.byteLength !== registry.bytes ||
    sha256(rawManifestBody) !== registry.sha256
  ) {
    fail(ERROR, "builder-image archive does not retain the exact pinned registry manifest");
  }
  let manifest;
  try {
    manifest = JSON.parse(rawManifestBody.toString("utf8"));
  } catch {
    fail(ERROR, "pinned registry manifest bytes are not JSON");
  }
  if (
    manifest?.config?.digest !== registry.config?.digest ||
    manifest?.config?.size !== registry.config?.size ||
    canonicalJson(manifest?.layers) !== canonicalJson(registry.layers)
  ) {
    fail(ERROR, "builder-image registry manifest differs from the verified receipt graph");
  }
  const configSha256 = registry.config.digest?.slice("sha256:".length);
  const configBody = files.get(`blobs/sha256/${configSha256}`);
  if (
    !/^[a-f0-9]{64}$/u.test(configSha256 ?? "") ||
    !configBody ||
    configBody.byteLength !== registry.config.size ||
    sha256(configBody) !== configSha256 ||
    configBody.byteLength !== config.bytes ||
    sha256(configBody) !== config.sha256
  ) {
    fail(ERROR, "builder-image config differs from the verified receipt graph");
  }
  let configValue;
  try {
    configValue = JSON.parse(configBody.toString("utf8"));
  } catch {
    fail(ERROR, "pinned builder-image config bytes are not JSON");
  }
  const environment = new Map();
  for (const entry of Array.isArray(configValue?.config?.Env) ? configValue.config.Env : []) {
    const separator = typeof entry === "string" ? entry.indexOf("=") : -1;
    if (separator <= 0 || environment.has(entry.slice(0, separator))) {
      fail(ERROR, "builder-image config environment is malformed or repeated");
    }
    environment.set(entry.slice(0, separator), entry.slice(separator + 1));
  }
  if (
    configValue?.os !== PINNED_BUILDER_IMAGE.os ||
    configValue?.architecture !== PINNED_BUILDER_IMAGE.architecture ||
    (configValue?.variant !== undefined && configValue.variant !== PINNED_BUILDER_IMAGE.variant) ||
    environment.get("GOLANG_VERSION") !== PINNED_BUILDER_IMAGE.goVersion ||
    configValue?.rootfs?.type !== "layers" ||
    canonicalJson(configValue?.rootfs?.diff_ids) !== canonicalJson(config.diffIds)
  ) {
    fail(
      ERROR,
      "builder-image config does not independently bind the pinned rootfs and Go version",
    );
  }
  return binding;
}

function extractLayerBodies(files, archiveReceipt) {
  return archiveReceipt.imageBinding.layers.map((layer, index) => {
    const body = files.get(`blobs/sha256/${layer.compressedSha256}`);
    if (
      !body ||
      body.byteLength !== layer.compressedBytes ||
      sha256(body) !== layer.compressedSha256
    ) {
      fail(ERROR, `verified Docker archive layer ${index} drifted before license enumeration`);
    }
    let uncompressed;
    try {
      uncompressed = gunzipSync(body, {
        maxOutputLength: BUILDER_IMAGE_ARCHIVE_LIMITS.layerUncompressedBytes,
      });
    } catch (error) {
      fail(
        ERROR,
        `verified Docker archive layer ${index} cannot be decompressed (${error.code ?? "invalid gzip"})`,
      );
    }
    if (
      uncompressed.byteLength !== layer.uncompressedBytes ||
      sha256(uncompressed) !== layer.uncompressedSha256 ||
      `sha256:${sha256(uncompressed)}` !== layer.diffId
    ) {
      fail(ERROR, `verified Docker archive layer ${index} differs from its rootfs identity`);
    }
    return uncompressed;
  });
}

function assertExpectedInventory(actual, expected) {
  if (!Array.isArray(expected) || expected.length === 0) {
    fail(ERROR, "expected license-input inventory must be nonempty");
  }
  if (canonicalJson(actual) !== canonicalJson(expected)) {
    fail(ERROR, "final image license-input inventory differs from the exact pinned set");
  }
}

function receipt(archiveReceipt, inputs, totalBytes) {
  const rootLicense = inputs.find((entry) => entry.relativePath === "LICENSE");
  if (rootLicense === undefined) fail(ERROR, "final image has no exact root LICENSE input");
  const rootCompanionInputs = inputs.filter(
    (entry) =>
      entry.classification === "GO_DISTRIBUTION_ROOT_LICENSE_INPUT" &&
      entry.relativePath !== "LICENSE",
  );
  const thirdPartyLicenseInputs = inputs.filter(
    (entry) => entry.classification !== "GO_DISTRIBUTION_ROOT_LICENSE_INPUT",
  );
  const rootfsDiffIds = archiveReceipt.imageBinding.layers.map((entry) => entry.diffId);
  const rootfs = {
    layerCount: rootfsDiffIds.length,
    diffIds: rootfsDiffIds,
    diffIdsSha256: sha256(Buffer.from(canonicalJson(rootfsDiffIds), "utf8")),
    totalUncompressedBytes: archiveReceipt.imageBinding.layers.reduce(
      (total, entry) => total + entry.uncompressedBytes,
      0,
    ),
  };
  return deepFreeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-go-license-input-inventory.v1",
    status: "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND",
    evidencePurpose: "ENGINEERING_LICENSE_INPUT_INVENTORY_ONLY",
    builderImage: {
      reference: PINNED_BUILDER_IMAGE.reference,
      platform: PINNED_BUILDER_IMAGE.platform,
      digest: PINNED_BUILDER_IMAGE.digest,
      builderImageSubjectSha256: archiveReceipt.builderImageSubjectSha256,
      imageBindingSha256: archiveReceipt.imageBindingSha256,
      archive: archiveReceipt.imageBinding.dockerArchive,
      registryManifest: {
        bytes: archiveReceipt.imageBinding.registryManifest.bytes,
        sha256: archiveReceipt.imageBinding.registryManifest.sha256,
      },
      config: {
        bytes: archiveReceipt.imageBinding.config.bytes,
        sha256: archiveReceipt.imageBinding.config.sha256,
      },
      rootfs,
    },
    goVersion: archiveReceipt.imageBinding.config.goVersion,
    scope: {
      imageRoot: "/usr/local/go",
      filenameFamily:
        "CASE_INSENSITIVE_LICENSE_LICENCE_COPYING_NOTICE_PATENTS_WITH_OPTIONAL_DOT_DASH_UNDERSCORE_SUFFIX",
      filesystemModel: "ORDERED_OCI_LAYER_FINAL_FILESYSTEM_WITH_REGULAR_WHITEOUTS_V1",
      completeness: "EXACT_FINAL_IMAGE_FILESYSTEM_SCOPE_COMPLETE",
      licenseInputPathEncoding: "DIRECT_USTAR_ONLY_NO_PAX_OR_GNU_ALIAS",
    },
    engineeringClassification: {
      commandObservationEligibility: "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND",
      distributionLicenseInputsCompleteForExactFinalImageFilesystem: true,
      thirdPartyLicenseInputsCompleteForExactFinalImageFilesystem: true,
      singleSpdxExpressionAssigned: false,
    },
    rootLicense,
    rootCompanionInputs,
    thirdPartyLicenseInputs,
    licenseInputs: inputs,
    licenseInputCount: inputs.length,
    licenseInputBytes: totalBytes,
    licenseInputSetSha256: sha256(Buffer.from(canonicalJson(inputs), "utf8")),
    bodiesPublished: false,
    legalAdvice: false,
    legalConclusion: false,
    distributionAuthorized: false,
    artifactSpdxConjunctionClaim: false,
    activationAuthority: "NONE",
  });
}

export function capturePinnedGoDistributionLicenseInventory({ archiveBody, archiveReceipt }) {
  const files = parseOuterArchiveFiles(archiveBody);
  validateArchiveReceipt(archiveBody, archiveReceipt, files);
  const { inputs, totalBytes } = applyLayers(extractLayerBodies(files, archiveReceipt));
  assertExpectedInventory(inputs, PINNED_GO_DISTRIBUTION_LICENSE_INPUTS);
  return receipt(archiveReceipt, inputs, totalBytes);
}

export function inspectGoDistributionLicenseLayersForTestOnly({ layerBodies, expectedInputs }) {
  const result = applyLayers(layerBodies);
  if (expectedInputs !== undefined) assertExpectedInventory(result.inputs, expectedInputs);
  return deepFreeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-go-license-input-layer-inspection.test-only.v1",
    status: "TEST_ONLY_LICENSE_INPUT_SET_INSPECTED",
    inputs: result.inputs,
    totalBytes: result.totalBytes,
    legalAdvice: false,
    legalConclusion: false,
    distributionAuthorized: false,
    artifactSpdxConjunctionClaim: false,
    activationAuthority: "NONE_TEST_ONLY",
  });
}
