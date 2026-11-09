import type { JsonValue } from "@agng/cloud-contracts";

const FORBIDDEN_FIELD =
  /(?:^|_)(?:secret|password|credential|token|privatekey|private_key|rawprompt|raw_prompt|corpusbody|corpus_body|sourcebody|source_body|normalizeddata|normalized_data|s0|s1)(?:$|_)/iu;
const FORBIDDEN_VALUE_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/u,
  /(?:^|[^A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/u,
  /(?:^|[^A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{20,}/u,
  /(?:^|[^A-Za-z0-9])sl\.[A-Za-z0-9_-]{20,}/u,
  /\beyJ[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/u,
  /\b(?:postgres(?:ql)?|redis|mysql|mongodb):\/\//iu,
  /[a-z][a-z0-9+.-]*:\/\/[^\s/:]+:[^\s/@]+@/iu,
  /(?:^|[\s"'])(?:OPENAI_API_KEY|DROPBOX_APP_SECRET|DATABASE_URL|AUTH_SECRET|TOKEN_ENCRYPTION_KEY|NETLIFY_AUTH_TOKEN)\s*=/u,
  /(?:^|[\s"'])\/(?:Users|home)\//u,
  /(?:^|[\s"'])[A-Za-z]:\\Users\\/u,
  /(?:Mobile Documents|CloudDocs|CloudStorage|Dropbox \(|OneDrive -)/iu,
];

function walk(value: JsonValue, fieldPath: readonly string[]): void {
  if (typeof value === "string") {
    const field = fieldPath.at(-1) ?? "";
    if (
      FORBIDDEN_FIELD.test(field) ||
      FORBIDDEN_VALUE_PATTERNS.some((pattern) => pattern.test(value))
    ) {
      throw new Error("A continuity record contains a prohibited sensitive or path-bearing value");
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) walk(entry, fieldPath);
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [field, entry] of Object.entries(value)) {
      if (FORBIDDEN_FIELD.test(field)) {
        throw new Error("A continuity record contains a prohibited sensitive field class");
      }
      walk(entry, [...fieldPath, field]);
    }
  }
}

export function assertRecoveryRecordSafe(value: JsonValue): void {
  walk(value, []);
}
