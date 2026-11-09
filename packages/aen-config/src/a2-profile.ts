import { constants } from "node:fs";
import { lstat, open, realpath, type FileHandle } from "node:fs/promises";
import path from "node:path";

import {
  AEN_BUILD_MARKER_KEY,
  AEN_DERIVED_OVERRIDE_KEYS,
  AEN_LEGACY_FALSE_ONLY_KEYS,
} from "./profile.js";
import {
  a2RuntimeProfileManifestSchema,
  a2WorkspaceLockManifestSchema,
  type A2RuntimeProfileManifest,
  type A2WorkspaceLockManifest,
} from "./a2-schemas.js";
import { collectAenCurrentReleaseLockEvidence } from "./manifests.js";

export const AEN_A2_PROFILE_PATH = "aen/a2/manifests/runtime-profile.v1.json" as const;
export const AEN_A2_WORKSPACE_LOCK_PATH = "aen/a2/manifests/workspace-lock.v1.json" as const;

export interface ResolvedAenA2DisabledProfile {
  readonly profile: "disabled";
  readonly executable: false;
  readonly capabilities: A2RuntimeProfileManifest["disabledCapabilities"];
}

function assertNoDuplicateJsonKeys(text: string): void {
  let cursor = 0;

  function skipWhitespace(): void {
    while (cursor < text.length && /[\u0009\u000a\u000d\u0020]/u.test(text[cursor] ?? "")) {
      cursor += 1;
    }
  }

  function parseString(): string {
    const start = cursor;
    if (text[cursor] !== '"') throw new Error("JSON object key must be a string");
    cursor += 1;
    while (cursor < text.length) {
      const character = text[cursor];
      if (character === '"') {
        cursor += 1;
        return JSON.parse(text.slice(start, cursor)) as string;
      }
      if (character === "\\") {
        cursor += 1;
        const escape = text[cursor];
        if (escape === "u") {
          const codePoint = text.slice(cursor + 1, cursor + 5);
          if (!/^[a-fA-F0-9]{4}$/u.test(codePoint)) throw new Error("invalid JSON unicode escape");
          cursor += 5;
          continue;
        }
        if (!escape || !/["\\/bfnrt]/u.test(escape)) throw new Error("invalid JSON escape");
        cursor += 1;
        continue;
      }
      if (!character || character.charCodeAt(0) < 0x20) {
        throw new Error("invalid JSON string character");
      }
      cursor += 1;
    }
    throw new Error("unterminated JSON string");
  }

  function parseArray(): void {
    cursor += 1;
    skipWhitespace();
    if (text[cursor] === "]") {
      cursor += 1;
      return;
    }
    for (;;) {
      parseValue();
      skipWhitespace();
      if (text[cursor] === "]") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") throw new Error("invalid JSON array separator");
      cursor += 1;
      skipWhitespace();
    }
  }

  function parseObject(): void {
    cursor += 1;
    skipWhitespace();
    if (text[cursor] === "}") {
      cursor += 1;
      return;
    }
    const keys = new Set<string>();
    for (;;) {
      const key = parseString();
      if (keys.has(key)) throw new Error("duplicate JSON object key");
      keys.add(key);
      skipWhitespace();
      if (text[cursor] !== ":") throw new Error("invalid JSON object separator");
      cursor += 1;
      skipWhitespace();
      parseValue();
      skipWhitespace();
      if (text[cursor] === "}") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") throw new Error("invalid JSON object separator");
      cursor += 1;
      skipWhitespace();
    }
  }

  function parseValue(): void {
    skipWhitespace();
    const character = text[cursor];
    if (character === "{") return parseObject();
    if (character === "[") return parseArray();
    if (character === '"') {
      parseString();
      return;
    }
    for (const literal of ["true", "false", "null"] as const) {
      if (text.startsWith(literal, cursor)) {
        cursor += literal.length;
        return;
      }
    }
    const number = text.slice(cursor).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u)?.[0];
    if (!number) throw new Error("invalid JSON value");
    cursor += number.length;
  }

  skipWhitespace();
  parseValue();
  skipWhitespace();
  if (cursor !== text.length) throw new Error("trailing JSON data");
}

function parseA2Json(bytes: Buffer): unknown {
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) throw new Error("manifest is not canonical UTF-8");
  assertNoDuplicateJsonKeys(text);
  return JSON.parse(text) as unknown;
}

async function readExactManifestBytes(handle: FileHandle, size: bigint): Promise<Buffer> {
  const bytes = Buffer.alloc(Number(size));
  let offset = 0;
  while (offset < bytes.length) {
    const length = Math.min(4096, bytes.length - offset);
    const result = await handle.read(bytes, offset, length, offset);
    if (result.bytesRead !== length) throw new Error("manifest changed while being read");
    offset += result.bytesRead;
    if (offset < bytes.length) await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return bytes;
}

function assertEnvironmentBoundary(environment: NodeJS.ProcessEnv): void {
  const architectureBuildMarker = environment[AEN_BUILD_MARKER_KEY];
  if (architectureBuildMarker !== undefined && architectureBuildMarker !== "true") {
    throw new Error(
      `AEN_BUILD_MARKER_INVALID: ${AEN_BUILD_MARKER_KEY} must be absent or literal true.`,
    );
  }
  for (const key of AEN_DERIVED_OVERRIDE_KEYS) {
    if (Object.hasOwn(environment, key)) {
      throw new Error(`AEN_DERIVED_OVERRIDE_FORBIDDEN: ${key} cannot override AGNG_AEN_PROFILE.`);
    }
  }
  for (const key of AEN_LEGACY_FALSE_ONLY_KEYS) {
    const value = environment[key];
    if (value !== undefined && value !== "false") {
      throw new Error(`AEN_FORBIDDEN_PUBLIC_FLAG: ${key} must be absent or literal false.`);
    }
  }
}

export function resolveAenRuntimeProfileV1(
  environment: NodeJS.ProcessEnv,
  manifest: A2RuntimeProfileManifest,
): ResolvedAenA2DisabledProfile {
  assertEnvironmentBoundary(environment);
  const requested = environment.AGNG_AEN_PROFILE ?? manifest.defaultProfile;
  if (!manifest.allowedProfiles.includes(requested as "disabled" | "local_devnet")) {
    throw new Error("AEN_PROFILE_UNKNOWN: AGNG_AEN_PROFILE is not an allowed exact value.");
  }
  if (requested === "local_devnet") {
    if (manifest.localDevnetActivation.state === "BLOCKED_A2_EVIDENCE") {
      throw new Error(
        "AEN_A2_PRELAUNCH_EVIDENCE_REQUIRED: the versioned A2 profile remains disabled until the exact transaction-disabled candidate has closed prelaunch attestation.",
      );
    }
    if (manifest.localDevnetActivation.state === "A2_PRELAUNCH_CANDIDATE") {
      throw new Error(
        "AEN_A2_POINT_OF_USE_VERIFIER_REQUIRED: a prelaunch candidate is nonauthorizing; only a future verifier consuming its exact already-attested bytes may consider a node start.",
      );
    }
    if (manifest.localDevnetActivation.state === "A2_PRELAUNCH_CANDIDATE_REJECTED") {
      throw new Error(
        "AEN_A2_CANDIDATE_REJECTED: rejected or aborted candidate metadata grants no node or runtime authority.",
      );
    }
    throw new Error(
      "AEN_A2_POINT_OF_USE_VERIFIER_REQUIRED: deployed-audit-pending metadata cannot initialize a route, signer, database, socket, or node.",
    );
  }
  return {
    profile: "disabled",
    executable: false,
    capabilities: manifest.disabledCapabilities,
  };
}

async function loadA2JsonManifest(
  repositoryRoot: string,
  relativePath: string,
  maximumBytes: bigint,
  errorCode: string,
): Promise<unknown> {
  const canonicalRoot = await realpath(repositoryRoot);
  const expectedPath = path.join(canonicalRoot, relativePath);
  let handle: FileHandle | undefined;
  try {
    const canonicalPathBefore = await realpath(expectedPath);
    if (canonicalPathBefore !== expectedPath) {
      throw new Error(`${errorCode}: manifest path traverses a symbolic link.`);
    }
    const beforePath = await lstat(expectedPath, { bigint: true });
    if (!beforePath.isFile() || beforePath.nlink !== 1n) {
      throw new Error(`${errorCode}: manifest pathname must identify one regular file.`);
    }
    handle = await open(expectedPath, constants.O_RDONLY | constants.O_NOFOLLOW);
    const before = await handle.stat({ bigint: true });
    if (
      !before.isFile() ||
      before.nlink !== 1n ||
      before.size < 1n ||
      before.size > maximumBytes ||
      beforePath.dev !== before.dev ||
      beforePath.ino !== before.ino ||
      beforePath.size !== before.size ||
      beforePath.mtimeNs !== before.mtimeNs ||
      beforePath.ctimeNs !== before.ctimeNs ||
      beforePath.mode !== before.mode ||
      beforePath.uid !== before.uid ||
      beforePath.nlink !== before.nlink
    ) {
      throw new Error(`${errorCode}: manifest must be one bounded regular file.`);
    }
    const bytes = await readExactManifestBytes(handle, before.size);
    const after = await handle.stat({ bigint: true });
    const afterPath = await lstat(expectedPath, { bigint: true });
    const canonicalPathAfter = await realpath(expectedPath);
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs ||
      before.mode !== after.mode ||
      before.uid !== after.uid ||
      before.nlink !== after.nlink ||
      !afterPath.isFile() ||
      afterPath.dev !== after.dev ||
      afterPath.ino !== after.ino ||
      afterPath.size !== after.size ||
      afterPath.mtimeNs !== after.mtimeNs ||
      afterPath.ctimeNs !== after.ctimeNs ||
      afterPath.mode !== after.mode ||
      afterPath.uid !== after.uid ||
      afterPath.nlink !== after.nlink ||
      canonicalPathAfter !== expectedPath ||
      BigInt(bytes.length) !== after.size
    ) {
      throw new Error(`${errorCode}: manifest changed while being read.`);
    }
    return parseA2Json(bytes);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(`${errorCode}:`)) {
      throw error;
    }
    throw new Error(`${errorCode}: manifest is missing or invalid.`, {
      cause: error,
    });
  } finally {
    await handle?.close();
  }
}

export async function loadA2RuntimeProfileManifest(
  repositoryRoot: string,
): Promise<A2RuntimeProfileManifest> {
  const input = await loadA2JsonManifest(
    repositoryRoot,
    AEN_A2_PROFILE_PATH,
    262_144n,
    "AEN_A2_PROFILE_READ_INVALID",
  );
  try {
    return a2RuntimeProfileManifestSchema.parse(input);
  } catch (error) {
    throw new Error("AEN_A2_PROFILE_READ_INVALID: strict schema rejected the manifest.", {
      cause: error,
    });
  }
}

export async function loadA2WorkspaceLockManifest(
  repositoryRoot: string,
): Promise<A2WorkspaceLockManifest> {
  const input = await loadA2JsonManifest(
    repositoryRoot,
    AEN_A2_WORKSPACE_LOCK_PATH,
    262_144n,
    "AEN_A2_WORKSPACE_LOCK_READ_INVALID",
  );
  try {
    return a2WorkspaceLockManifestSchema.parse(input);
  } catch (error) {
    throw new Error("AEN_A2_WORKSPACE_LOCK_READ_INVALID: strict schema rejected the manifest.", {
      cause: error,
    });
  }
}

export async function verifyA2WorkspaceLock(
  repositoryRoot: string,
  manifest: A2WorkspaceLockManifest,
): Promise<void> {
  const parsed = a2WorkspaceLockManifestSchema.parse(manifest);
  const observed = await collectAenCurrentReleaseLockEvidence(repositoryRoot);
  if (
    observed.relativePath !== parsed.currentA2.path ||
    observed.sha256 !== parsed.currentA2.sha256 ||
    observed.bytes !== parsed.currentA2.bytes
  ) {
    throw new Error(
      "AEN_A2_WORKSPACE_LOCK_MISMATCH: pnpm-lock.yaml does not match the exact A2 source-checkpoint input.",
    );
  }
}
