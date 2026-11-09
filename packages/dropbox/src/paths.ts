import { DropboxAdapterError } from "./errors";

const MAX_DROPBOX_PATH_LENGTH = 4_096;

export function normalizeDropboxPath(path: string): string {
  if (typeof path !== "string" || path.length === 0 || path.length > MAX_DROPBOX_PATH_LENGTH) {
    throw invalidPath();
  }
  if (!path.startsWith("/") || path.includes("\\") || /[\u0000\r\n]/u.test(path)) {
    throw invalidPath();
  }

  const normalized = path.normalize("NFC");
  if (normalized === "/") return normalized;
  if (normalized.endsWith("/") || normalized.includes("//")) throw invalidPath();

  const segments = normalized.slice(1).split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    throw invalidPath();
  }
  return normalized;
}

export function normalizeDropboxFileId(fileId: string): string {
  if (!/^id:[A-Za-z0-9_-]{1,508}$/u.test(fileId)) throw invalidPath();
  return fileId;
}

export function normalizeDropboxPathOrId(value: string): string {
  return value.startsWith("id:") ? normalizeDropboxFileId(value) : normalizeDropboxPath(value);
}

export function toSdkDropboxPath(path: string): string {
  const normalized = normalizeDropboxPath(path);
  return normalized === "/" ? "" : normalized;
}

export function isDropboxPathWithin(root: string, candidate: string): boolean {
  const normalizedRoot = caseFoldPath(normalizeDropboxPath(root));
  const normalizedCandidate = caseFoldPath(normalizeDropboxPath(candidate));
  return (
    normalizedCandidate === normalizedRoot ||
    normalizedRoot === "/" ||
    normalizedCandidate.startsWith(`${normalizedRoot}/`)
  );
}

export function assertOutputPathContained(outputRoot: string, targetPath: string): string {
  const normalizedRoot = normalizeDropboxPath(outputRoot);
  const normalizedTarget = normalizeDropboxPath(targetPath);
  if (
    caseFoldPath(normalizedTarget) === caseFoldPath(normalizedRoot) ||
    !isDropboxPathWithin(normalizedRoot, normalizedTarget)
  ) {
    throw new DropboxAdapterError("The artifact target is outside the configured output folder.", {
      code: "output_escape",
      operation: "validate_output_path",
      retryable: false,
    });
  }
  return normalizedTarget;
}

export function assertOutputRootSeparate(
  outputRoot: string,
  sourceRoots: readonly string[] | undefined,
): void {
  if (sourceRoots === undefined) return;
  const normalizedOutput = normalizeDropboxPath(outputRoot);
  for (const sourceRoot of sourceRoots) {
    const normalizedSource = normalizeDropboxPath(sourceRoot);
    if (
      isDropboxPathWithin(normalizedSource, normalizedOutput) ||
      isDropboxPathWithin(normalizedOutput, normalizedSource)
    ) {
      throw new DropboxAdapterError("The Dropbox output folder must not overlap a source folder.", {
        code: "output_escape",
        operation: "validate_output_root",
        retryable: false,
      });
    }
  }
}

export function joinDropboxPath(root: string, relativePath: string): string {
  const normalizedRoot = normalizeDropboxPath(root);
  if (
    relativePath.length === 0 ||
    relativePath.startsWith("/") ||
    relativePath.includes("\\") ||
    /[\u0000\r\n]/u.test(relativePath)
  ) {
    throw invalidPath();
  }
  const candidate = `${normalizedRoot === "/" ? "" : normalizedRoot}/${relativePath.normalize("NFC")}`;
  return assertOutputPathContained(normalizedRoot, candidate);
}

function caseFoldPath(path: string): string {
  return path.normalize("NFC").toLowerCase();
}

function invalidPath(): DropboxAdapterError {
  return new DropboxAdapterError("The Dropbox path is invalid.", {
    code: "invalid_path",
    operation: "normalize_path",
    retryable: false,
  });
}
