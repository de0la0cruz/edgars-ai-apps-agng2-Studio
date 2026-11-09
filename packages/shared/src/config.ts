import { z } from "zod";

const optionalUrl = z.preprocess((value) => (value === "" ? undefined : value), z.url().optional());
const optionalString = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().min(1).optional(),
);

export const serverEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_BASE_URL: z.url().default("http://localhost:3000"),
    AUTH_SECRET: optionalString,
    DATABASE_URL: optionalUrl,
    REDIS_URL: optionalUrl,
    TOKEN_ENCRYPTION_KEY: optionalString,
    OPENAI_API_KEY: optionalString,
    OPENAI_MODEL: z.string().min(1).default("gpt-5.6-terra"),
    DROPBOX_APP_KEY: optionalString,
    DROPBOX_APP_SECRET: optionalString,
    DROPBOX_REDIRECT_URI: optionalUrl,
    DROPBOX_ACCESS_TYPE: z.enum(["app_folder", "full_dropbox"]).default("app_folder"),
    NORMALIZED_STORAGE_DIR: optionalString,
    TRUST_PROXY_HEADERS: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    MOCK_EXTERNAL_SERVICES: z
      .enum(["true", "false"])
      .default("true")
      .transform((value) => value === "true"),
    LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
  })
  .superRefine((env, context) => {
    if (env.NODE_ENV === "production" && (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32)) {
      context.addIssue({
        code: "custom",
        path: ["AUTH_SECRET"],
        message: "Production AUTH_SECRET must contain at least 32 characters.",
      });
    }

    if (!env.MOCK_EXTERNAL_SERVICES) {
      const required = [
        "AUTH_SECRET",
        "DATABASE_URL",
        "REDIS_URL",
        "TOKEN_ENCRYPTION_KEY",
        "OPENAI_API_KEY",
        "DROPBOX_APP_KEY",
        "DROPBOX_APP_SECRET",
        "DROPBOX_REDIRECT_URI",
      ] as const;
      for (const key of required) {
        if (!env[key]) {
          context.addIssue({
            code: "custom",
            path: [key],
            message: `${key} is required when MOCK_EXTERNAL_SERVICES=false.`,
          });
        }
      }
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function parseServerEnv(input: NodeJS.ProcessEnv): ServerEnv {
  return serverEnvSchema.parse(input);
}

export const limitsSchema = z.object({
  maxDocumentBytes: z
    .number()
    .int()
    .positive()
    .default(50 * 1024 * 1024),
  maxExtractedCharacters: z.number().int().positive().default(5_000_000),
  maxChunksPerDocument: z.number().int().positive().default(2_000),
  maxQueryCharacters: z.number().int().positive().default(8_000),
  maxSelectedDocuments: z.number().int().positive().default(100),
  maxRetrievedPassages: z.number().int().positive().default(40),
  maxToolIterations: z.number().int().positive().default(6),
  maxSynthesisBytes: z.number().int().positive().default(2_000_000),
});

export type Limits = z.infer<typeof limitsSchema>;
export const DEFAULT_LIMITS: Limits = limitsSchema.parse({});
