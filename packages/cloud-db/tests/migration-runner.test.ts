import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

describe("controlled cloud migration runner", () => {
  it("reads only the dedicated migration URL and disables prepared statements", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/migrate.ts"), "utf8");
    expect(source).toContain("process.env.CLOUD_DATABASE_URL_MIGRATIONS");
    expect(source).toContain("process.env.CLOUD_SUPABASE_PROJECT_URL");
    expect(source).not.toContain("process.env.DATABASE_URL");
    expect(source).not.toContain("process.env.CLOUD_DATABASE_URL_RUNTIME");
    expect(source).toContain("prepare: false");
    expect(source).toContain("ssl: { rejectUnauthorized: true }");
    expect(source).toContain("parseSupabaseProjectOrigin(supabaseProjectUrl)");
    expect(source).toContain("parseSupabaseAdminDatabaseUrl");
    expect(source).toContain("max: 1");
    expect(source).toContain("pg_advisory_xact_lock");
    expect(source).toContain("process.env.CLOUD_DEPLOYMENT_ENVIRONMENT");
    expect(source).toContain("materializeCloudSql(source, deploymentEnvironment)");
    expect(source).toContain("assertCloudSqlEnvironmentIsolation");
    expect(source).toContain("environmentNames.privateSchema}.schema_migrations");
    expect(source).not.toMatch(/console[.](?:log|error)/);
  });

  it("refuses unknown or checksum-divergent applied migrations", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/migrate.ts"), "utf8");
    expect(source).toContain("database contains unknown cloud migration version");
    expect(source).toContain("database checksum differs for cloud migration");
    expect(source).toContain("migration changed after manifest verification");
  });
});
