import { lstat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { sha256 } from "./canonical.mjs";
import { parseStrictJson } from "./security.mjs";

export async function readStrictJsonFile(path, label, maximumBytes = 2_000_000) {
  const absolute = resolve(path);
  const stat = await lstat(absolute);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size < 1 || stat.size > maximumBytes) throw new Error(`${label} file invalid.`);
  return parseStrictJson(await readFile(absolute, "utf8"), label);
}

export async function digestFile(path, maximumBytes = 10_000_000) {
  const absolute = resolve(path);
  const stat = await lstat(absolute);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size < 1 || stat.size > maximumBytes) throw new Error("DIGEST_INPUT_FILE_INVALID");
  return sha256(await readFile(absolute));
}
