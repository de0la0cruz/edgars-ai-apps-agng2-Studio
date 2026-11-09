export const AGNG_APPLICATION_BUILD_ID = "agng-phase7.2-corpus18-source-boundary-v1";
export const AUDITED_CORPUS_SOURCE_COUNT = 18;
export const CORPUS_WORKER_HEARTBEAT_KEY = "agng:runtime:corpus-worker:heartbeat:v1";
export const CORPUS_WORKER_HEARTBEAT_TTL_MS = 15_000;

export function corpusWorkerIdentity(input: {
  readingProtocolSha256: string;
  normalizedStoragePathSha256: string;
}): string {
  return [
    "agng-worker",
    AGNG_APPLICATION_BUILD_ID,
    input.readingProtocolSha256.slice(0, 16),
    input.normalizedStoragePathSha256.slice(0, 16),
  ].join(":");
}
