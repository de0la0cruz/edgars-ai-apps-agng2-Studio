import { describe, expect, it } from "vitest";

import {
  CloudDatabaseUrlContractError,
  parseSupabaseAdminDatabaseUrl,
  parseSupabaseProjectOrigin,
  parseSupabaseRuntimeDatabaseUrl,
} from "../src/connection-contract.js";
import {
  CloudRuntimeLoginKinds,
  cloudRuntimeLoginSpecs,
  type CloudRuntimeLoginKind,
} from "../src/provision-runtime-logins.js";

const projectRef = "abcdefghijklmnopqrst";
const otherProjectRef = "tsrqponmlkjihgfedcba";
const projectUrl = `https://${projectRef}.supabase.co`;
const poolerHost = "aws-0-us-east-1.pooler.supabase.com";

function runtimeUrl(
  kind: CloudRuntimeLoginKind,
  options: {
    readonly environment?: "preview" | "production";
    readonly project?: string;
    readonly sslQuery?: string;
  } = {},
): string {
  const environment = options.environment ?? "preview";
  const login = cloudRuntimeLoginSpecs(environment).find((spec) => spec.kind === kind)?.loginRole;
  if (login === undefined) throw new Error("test runtime login missing");
  return (
    `postgresql://${login}.${options.project ?? projectRef}:not-a-real-secret@${poolerHost}:6543` +
    `/postgres?${options.sslQuery ?? "sslmode=verify-full"}`
  );
}

describe("Supabase database connection contract", () => {
  it("extracts the canonical project identity without retaining the input URL", () => {
    expect(parseSupabaseProjectOrigin(projectUrl)).toEqual({ projectRef });
    for (const value of [
      `http://${projectRef}.supabase.co`,
      `https://${projectRef}.supabase.co/storage/v1`,
      `https://user:secret@${projectRef}.supabase.co`,
      "https://project.example.test",
    ]) {
      expect(() => parseSupabaseProjectOrigin(value)).toThrow("supabase_project_origin_invalid");
    }
  });

  it.each(CloudRuntimeLoginKinds)("accepts the exact preview %s login", (kind) => {
    expect(
      parseSupabaseRuntimeDatabaseUrl({
        url: runtimeUrl(kind),
        environment: "preview",
        kind,
        expectedProjectRef: projectRef,
      }),
    ).toEqual({
      projectRef,
      connectionMode: "shared-transaction",
      database: "postgres",
      kind,
      loginRole: cloudRuntimeLoginSpecs("preview").find((spec) => spec.kind === kind)?.loginRole,
    });
  });

  it("accepts only the canonical certificate- and hostname-verifying TLS parameter", () => {
    expect(() =>
      parseSupabaseRuntimeDatabaseUrl({
        url: runtimeUrl("portal"),
        environment: "preview",
        kind: "portal",
        expectedProjectRef: projectRef,
      }),
    ).not.toThrow();
  });

  it.each([
    ["", "postgres_url_does_not_require_unambiguous_tls"],
    ["ssl=true", "postgres_url_does_not_require_unambiguous_tls"],
    ["sslmode=require", "postgres_url_does_not_require_unambiguous_tls"],
    ["sslmode=verify-ca", "postgres_url_does_not_require_unambiguous_tls"],
    ["sslmode=disable", "postgres_url_does_not_require_unambiguous_tls"],
    ["sslmode=verify-full&ssl=false", "postgres_url_does_not_require_unambiguous_tls"],
    ["sslmode=verify-full&sslmode=disable", "postgres_url_does_not_require_unambiguous_tls"],
    ["sslmode=verify-full&SSL=true", "postgres_url_does_not_require_unambiguous_tls"],
    ["sslmode=verify-full&sslrootcert=a", "postgres_url_does_not_require_unambiguous_tls"],
    [
      "sslmode=verify-full&application_name=attacker-controlled",
      "postgres_url_does_not_require_unambiguous_tls",
    ],
    [
      "sslmode=verify-full&options=-c%20search_path%3Dpublic",
      "postgres_url_does_not_require_unambiguous_tls",
    ],
  ])("rejects ambiguous TLS query %s", (sslQuery, code) => {
    expect(() =>
      parseSupabaseRuntimeDatabaseUrl({
        url: runtimeUrl("portal", { sslQuery }),
        environment: "preview",
        kind: "portal",
      }),
    ).toThrow(code);
  });

  it.each([
    [runtimeUrl("portal").replace(":6543/", ":5432/"), "supabase_runtime_endpoint_invalid"],
    [
      runtimeUrl("portal").replace(poolerHost, `db.${projectRef}.supabase.co`),
      "supabase_runtime_endpoint_invalid",
    ],
    [runtimeUrl("portal").replace("/postgres?", "/other?"), "supabase_runtime_endpoint_invalid"],
    [runtimeUrl("bridge"), "supabase_runtime_login_mismatch"],
    [runtimeUrl("portal").replace(`.${projectRef}:`, ":"), "supabase_runtime_login_mismatch"],
  ])("rejects a non-runtime endpoint or login", (url, code) => {
    expect(() =>
      parseSupabaseRuntimeDatabaseUrl({ url, environment: "preview", kind: "portal" }),
    ).toThrow(code);
  });

  it("binds runtime and project-origin identities", () => {
    expect(() =>
      parseSupabaseRuntimeDatabaseUrl({
        url: runtimeUrl("portal", { project: otherProjectRef }),
        environment: "preview",
        kind: "portal",
        expectedProjectRef: projectRef,
      }),
    ).toThrow("supabase_project_mismatch");
  });

  it("accepts only bound direct or shared-session postgres administrator URLs", () => {
    expect(
      parseSupabaseAdminDatabaseUrl({
        url:
          `postgresql://postgres:not-a-real-secret@db.${projectRef}.supabase.co:5432/` +
          "postgres?sslmode=verify-full",
        expectedProjectRef: projectRef,
      }),
    ).toEqual({
      projectRef,
      connectionMode: "direct",
      database: "postgres",
      loginRole: "postgres",
    });
    expect(
      parseSupabaseAdminDatabaseUrl({
        url:
          `postgresql://postgres.${projectRef}:not-a-real-secret@${poolerHost}:5432/` +
          "postgres?sslmode=verify-full",
        expectedProjectRef: projectRef,
      }),
    ).toEqual({
      projectRef,
      connectionMode: "shared-session",
      database: "postgres",
      loginRole: "postgres",
    });
  });

  it.each([
    `postgresql://postgres.${projectRef}:secret@${poolerHost}:6543/postgres?sslmode=verify-full`,
    `postgresql://other:secret@db.${projectRef}.supabase.co:5432/postgres?sslmode=verify-full`,
    `postgresql://postgres:secret@db.${otherProjectRef}.supabase.co:5432/postgres?sslmode=verify-full`,
  ])("rejects unsafe or cross-project administrator URL shapes", (url) => {
    expect(() => parseSupabaseAdminDatabaseUrl({ url, expectedProjectRef: projectRef })).toThrow(
      CloudDatabaseUrlContractError,
    );
  });

  it("never places a rejected URL or credential in its error", () => {
    const secret = "unique-live-secret-value";
    let error: unknown;
    try {
      parseSupabaseRuntimeDatabaseUrl({
        url: `postgresql://wrong:${secret}@example.test:6543/postgres?sslmode=verify-full`,
        environment: "preview",
        kind: "portal",
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(CloudDatabaseUrlContractError);
    expect(String(error)).not.toContain(secret);
    expect(String(error)).not.toContain("postgresql://");
  });
});
