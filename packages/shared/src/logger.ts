import pino, { type Logger } from "pino";

const redactedPaths = [
  "req.headers.authorization",
  "req.headers.cookie",
  "headers.authorization",
  "authorization",
  "accessToken",
  "refreshToken",
  "token",
  "apiKey",
  "OPENAI_API_KEY",
  "DROPBOX_APP_SECRET",
  "TOKEN_ENCRYPTION_KEY",
  "sourceText",
  "documentBody",
] as const;

export function createLogger(level = process.env.LOG_LEVEL ?? "info"): Logger {
  return pino({
    level,
    redact: {
      paths: [...redactedPaths],
      censor: "[REDACTED]",
    },
    base: { service: "agng-corpus-architect" },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
