import { z } from "zod";

import { MockAiAdapter, type MockAiAdapterOptions } from "./mock-adapter.js";
import { OpenAIAiAdapter } from "./openai-adapter.js";
import type { AiAdapter } from "./types.js";

const adapterConfigSchema = z.discriminatedUnion("mockExternalServices", [
  z.object({
    mockExternalServices: z.literal(true),
    model: z.string().min(1).default("mock-gpt-grounded-v1"),
  }),
  z.object({
    mockExternalServices: z.literal(false),
    apiKey: z.string().min(1),
    model: z.string().min(1),
    retryAttempts: z.number().int().min(1).max(10).optional(),
  }),
]);

export type AiAdapterConfig = z.input<typeof adapterConfigSchema>;

export function createAiAdapter(
  config: AiAdapterConfig,
  mockOptions: Omit<MockAiAdapterOptions, "model"> = {},
): AiAdapter {
  const parsed = adapterConfigSchema.parse(config);
  if (parsed.mockExternalServices) {
    return new MockAiAdapter({ ...mockOptions, model: parsed.model });
  }
  return new OpenAIAiAdapter({
    apiKey: parsed.apiKey,
    model: parsed.model,
    ...(parsed.retryAttempts === undefined ? {} : { retryAttempts: parsed.retryAttempts }),
  });
}
