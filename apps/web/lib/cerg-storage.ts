import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";

export class CergError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CergError";
  }
}
export function fail(
  code: string,
  message = "Local Studio evidence requires reconciliation.",
  status = 503,
): never {
  throw new CergError(status, code, message);
}
export function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}
export function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
export function isExists(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}
export async function physical(filename: string): Promise<void> {
  if ((await realpath(filename)) !== filename) fail("UNSAFE_LOCAL_PATH");
}
export async function privateDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await physical(directory);
  const info = await lstat(directory);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    (info.mode & 0o077) !== 0 ||
    (process.getuid && info.uid !== process.getuid())
  )
    fail("PRIVATE_STATE_PERMISSIONS");
}
export async function readBounded(
  filename: string,
  cap: number,
  privateFile = false,
): Promise<Buffer> {
  await physical(filename);
  const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await file.stat();
    if (
      !before.isFile() ||
      before.size > cap ||
      (privateFile &&
        ((before.mode & 0o077) !== 0 || (process.getuid && before.uid !== process.getuid())))
    )
      fail("INVALID_LOCAL_FILE");
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) fail("LOCAL_FILE_TRUNCATED");
      offset += bytesRead;
    }
    const after = await file.stat();
    if (before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs)
      fail("LOCAL_FILE_CHANGED");
    return bytes;
  } finally {
    await file.close();
  }
}
export async function readJson(
  filename: string,
  cap = 1024 * 1024,
  privateFile = false,
): Promise<unknown> {
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        await readBounded(filename, cap, privateFile),
      ),
    ) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) fail("INVALID_LOCAL_JSON");
    throw error;
  }
}
export async function writeOnce(filename: string, value: unknown): Promise<void> {
  await physical(path.dirname(filename));
  const file = await open(filename, "wx", 0o600);
  try {
    await file.writeFile(`${JSON.stringify(value)}\n`);
    await file.sync();
  } finally {
    await file.close();
  }
}
export async function writeAtomic(filename: string, value: unknown): Promise<void> {
  const temporary = path.join(
    path.dirname(filename),
    `.${path.basename(filename)}.${randomUUID()}.tmp`,
  );
  await writeOnce(temporary, value);
  try {
    await rename(temporary, filename);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}
export interface ArtifactRef {
  path: string;
  sha256: string;
  bytes: number;
}
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("INVALID_LOCAL_EVIDENCE");
  return value as Record<string, unknown>;
}
export async function verifyRef(value: unknown, root: string, cap = 1024 * 1024): Promise<Buffer> {
  const item = object(value);
  if (
    typeof item.path !== "string" ||
    !item.path.startsWith(root + path.sep) ||
    path.resolve(item.path) !== item.path ||
    typeof item.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/u.test(item.sha256) ||
    !Number.isSafeInteger(item.bytes)
  )
    fail("INVALID_ARTIFACT_REFERENCE");
  const bytes = await readBounded(item.path, cap);
  if (sha256(bytes) !== item.sha256 || bytes.length !== item.bytes) fail("ARTIFACT_HASH_MISMATCH");
  return bytes;
}
export function sameJson(a: unknown, b: unknown): boolean {
  const stable = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(stable)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, child]) => [key, stable(child)]),
          )
        : value;
  return JSON.stringify(stable(a)) === JSON.stringify(stable(b));
}
