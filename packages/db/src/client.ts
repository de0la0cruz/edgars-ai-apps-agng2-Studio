import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema.js";

export type Database = PostgresJsDatabase<typeof schema>;
export type PostgresClient = ReturnType<typeof postgres>;

export interface DatabaseHandle {
  db: Database;
  client: PostgresClient;
  close: () => Promise<void>;
}

export interface DatabaseOptions {
  maxConnections?: number;
  idleTimeoutSeconds?: number;
  connectTimeoutSeconds?: number;
  applicationName?: string;
}

export function createDatabase(
  connectionString: string,
  options: DatabaseOptions = {},
): DatabaseHandle {
  assertPostgresConnectionString(connectionString);

  const client = postgres(connectionString, {
    max: options.maxConnections ?? 10,
    idle_timeout: options.idleTimeoutSeconds ?? 20,
    connect_timeout: options.connectTimeoutSeconds ?? 10,
    connection: { application_name: options.applicationName ?? "agng-corpus-architect" },
    prepare: false,
  });

  return {
    db: drizzle(client, { schema }),
    client,
    close: async () => {
      await client.end({ timeout: 5 });
    },
  };
}

export function databaseUrlFromEnvironment(environment: NodeJS.ProcessEnv = process.env): string {
  const value = environment.DATABASE_URL;
  if (!value) {
    throw new Error("DATABASE_URL is required for database commands.");
  }
  assertPostgresConnectionString(value);
  return value;
}

function assertPostgresConnectionString(value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL URL.");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must use the postgres or postgresql scheme.");
  }
}
