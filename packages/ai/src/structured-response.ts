import OpenAI from "openai";
import { zodResponseFormat, zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";

export interface OpenAIStructuredResponseInput<Schema extends z.ZodType> {
  apiKey: string;
  model: string;
  instructions: string;
  input: string;
  schema: Schema;
  schemaName: string;
  maxOutputTokens: number;
  signal?: AbortSignal;
  idempotencyKey?: string;
}

export interface OpenAIStructuredResponseResult<Value> {
  value: Value;
  responseId: string;
  model: string;
}

export interface OpenAICompatibleChatStructuredResponseInput<Schema extends z.ZodType> {
  apiKey: string;
  baseURL: string;
  model: string;
  instructions: string;
  input: string;
  schema: Schema;
  schemaName: string;
  maxOutputTokens: number;
  signal?: AbortSignal;
  idempotencyKey?: string;
}

export async function createOpenAIStructuredResponse<Schema extends z.ZodType>(
  input: OpenAIStructuredResponseInput<Schema>,
): Promise<OpenAIStructuredResponseResult<z.output<Schema>>> {
  const apiKey = z.string().trim().min(1).parse(input.apiKey);
  const model = z.string().trim().min(1).parse(input.model);
  const schemaName = z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/u)
    .parse(input.schemaName);
  const maxOutputTokens = z.number().int().min(256).max(64_000).parse(input.maxOutputTokens);
  const client = new OpenAI({ apiKey, maxRetries: 2, timeout: 300_000 });
  const response = await client.responses.parse(
    {
      model,
      instructions: input.instructions,
      input: input.input,
      max_output_tokens: maxOutputTokens,
      store: false,
      text: { format: zodTextFormat(input.schema, schemaName) },
    },
    {
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    },
  );
  if (response.status !== "completed" || !response.output_parsed) {
    throw new Error("OpenAI did not return a complete structured response.");
  }
  return {
    value: input.schema.parse(response.output_parsed),
    responseId: response.id,
    model: response.model ?? model,
  };
}

export async function createOpenAICompatibleChatStructuredResponse<Schema extends z.ZodType>(
  input: OpenAICompatibleChatStructuredResponseInput<Schema>,
): Promise<OpenAIStructuredResponseResult<z.output<Schema>>> {
  const apiKey = z.string().trim().min(1).parse(input.apiKey);
  const baseURL = z.string().url().parse(input.baseURL);
  const model = z.string().trim().min(1).parse(input.model);
  const schemaName = z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/u)
    .parse(input.schemaName);
  const maxOutputTokens = z.number().int().min(256).max(64_000).parse(input.maxOutputTokens);
  const client = new OpenAI({ apiKey, baseURL, maxRetries: 2, timeout: 300_000 });
  const completion = await client.chat.completions.parse(
    {
      model,
      messages: [
        { role: "system", content: input.instructions },
        { role: "user", content: input.input },
      ],
      max_completion_tokens: maxOutputTokens,
      response_format: zodResponseFormat(input.schema, schemaName),
    },
    {
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    },
  );
  const message = completion.choices[0]?.message;
  if (!message?.parsed) {
    throw new Error("The OpenAI-compatible provider did not return a parsed structured response.");
  }
  return {
    value: input.schema.parse(message.parsed),
    responseId: completion.id,
    model: completion.model || model,
  };
}
