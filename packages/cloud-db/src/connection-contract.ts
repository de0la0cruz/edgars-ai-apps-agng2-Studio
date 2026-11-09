import type { CloudDeploymentEnvironment } from "./environment.js";
import { cloudRuntimeLoginSpecs, type CloudRuntimeLoginKind } from "./runtime-login-specs.js";

const projectReferencePattern = /^[a-z0-9]{20}$/;
const dnsLabelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export type CloudDatabaseUrlContractErrorCode =
  | "invalid_postgres_url"
  | "postgres_url_does_not_require_unambiguous_tls"
  | "supabase_admin_endpoint_invalid"
  | "supabase_admin_login_mismatch"
  | "supabase_project_mismatch"
  | "supabase_project_origin_invalid"
  | "supabase_runtime_endpoint_invalid"
  | "supabase_runtime_login_mismatch";

export class CloudDatabaseUrlContractError extends Error {
  constructor(readonly code: CloudDatabaseUrlContractErrorCode) {
    super(code);
    this.name = "CloudDatabaseUrlContractError";
  }
}

export interface SupabaseProjectIdentity {
  readonly projectRef: string;
}

export interface SupabaseRuntimeDatabaseIdentity extends SupabaseProjectIdentity {
  readonly connectionMode: "shared-transaction";
  readonly database: "postgres";
  readonly kind: CloudRuntimeLoginKind;
  readonly loginRole: string;
}

export interface SupabaseAdminDatabaseIdentity extends SupabaseProjectIdentity {
  readonly connectionMode: "direct" | "shared-session";
  readonly database: "postgres";
  readonly loginRole: "postgres";
}

function fail(code: CloudDatabaseUrlContractErrorCode): never {
  throw new CloudDatabaseUrlContractError(code);
}

function parseCredentialedPostgresUrl(value: string): {
  readonly parsed: URL;
  readonly username: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    fail("invalid_postgres_url");
  }
  if (
    (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") ||
    parsed.username === "" ||
    parsed.password === "" ||
    parsed.hostname === "" ||
    parsed.hash !== ""
  ) {
    fail("invalid_postgres_url");
  }

  let username: string;
  try {
    username = decodeURIComponent(parsed.username);
    decodeURIComponent(parsed.password);
  } catch {
    fail("invalid_postgres_url");
  }
  if (username === "" || /[\u0000\r\n]/u.test(username)) fail("invalid_postgres_url");

  // URL parameters become both client options and PostgreSQL startup parameters in postgres.js.
  // Keep the URL contract canonical: callers set every non-TLS option in code, and the sole
  // accepted URL parameter requires hostname and certificate-chain verification.
  if (parsed.search !== "?sslmode=verify-full") {
    fail("postgres_url_does_not_require_unambiguous_tls");
  }

  return { parsed, username };
}

function assertProjectRef(value: string): string {
  if (!projectReferencePattern.test(value)) fail("supabase_project_origin_invalid");
  return value;
}

function isSharedPoolerHostname(hostname: string): boolean {
  const suffix = ".pooler.supabase.com";
  if (!hostname.endsWith(suffix)) return false;
  const prefix = hostname.slice(0, -suffix.length);
  return prefix !== "" && prefix.split(".").every((label) => dnsLabelPattern.test(label));
}

function assertExpectedProjectRef(projectRef: string, expectedProjectRef?: string): void {
  if (expectedProjectRef !== undefined && projectRef !== assertProjectRef(expectedProjectRef)) {
    fail("supabase_project_mismatch");
  }
}

export function parseSupabaseProjectOrigin(value: string): SupabaseProjectIdentity {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    fail("supabase_project_origin_invalid");
  }
  const labels = parsed.hostname.split(".");
  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    labels.length !== 3 ||
    labels[1] !== "supabase" ||
    labels[2] !== "co"
  ) {
    fail("supabase_project_origin_invalid");
  }
  return { projectRef: assertProjectRef(labels[0] ?? "") };
}

export function parseSupabaseRuntimeDatabaseUrl(input: {
  readonly url: string;
  readonly environment: CloudDeploymentEnvironment;
  readonly kind: CloudRuntimeLoginKind;
  readonly expectedProjectRef?: string;
}): SupabaseRuntimeDatabaseIdentity {
  const { parsed, username } = parseCredentialedPostgresUrl(input.url);
  if (
    parsed.port !== "6543" ||
    parsed.pathname !== "/postgres" ||
    !isSharedPoolerHostname(parsed.hostname)
  ) {
    fail("supabase_runtime_endpoint_invalid");
  }

  const spec = cloudRuntimeLoginSpecs(input.environment).find(({ kind }) => kind === input.kind);
  if (spec === undefined) fail("supabase_runtime_login_mismatch");
  const prefix = `${spec.loginRole}.`;
  if (!username.startsWith(prefix)) fail("supabase_runtime_login_mismatch");
  const projectRef = username.slice(prefix.length);
  if (!projectReferencePattern.test(projectRef)) fail("supabase_runtime_login_mismatch");
  assertExpectedProjectRef(projectRef, input.expectedProjectRef);

  return {
    projectRef,
    connectionMode: "shared-transaction",
    database: "postgres",
    kind: input.kind,
    loginRole: spec.loginRole,
  };
}

export function parseSupabaseAdminDatabaseUrl(input: {
  readonly url: string;
  readonly expectedProjectRef?: string;
}): SupabaseAdminDatabaseIdentity {
  const { parsed, username } = parseCredentialedPostgresUrl(input.url);
  if (parsed.pathname !== "/postgres") fail("supabase_admin_endpoint_invalid");

  let projectRef: string;
  let connectionMode: SupabaseAdminDatabaseIdentity["connectionMode"];
  if (parsed.port === "5432" && isSharedPoolerHostname(parsed.hostname)) {
    const prefix = "postgres.";
    if (!username.startsWith(prefix)) fail("supabase_admin_login_mismatch");
    projectRef = username.slice(prefix.length);
    if (!projectReferencePattern.test(projectRef)) fail("supabase_admin_login_mismatch");
    connectionMode = "shared-session";
  } else {
    const labels = parsed.hostname.split(".");
    if (
      parsed.port !== "5432" ||
      labels.length !== 4 ||
      labels[0] !== "db" ||
      labels[2] !== "supabase" ||
      labels[3] !== "co"
    ) {
      fail("supabase_admin_endpoint_invalid");
    }
    if (username !== "postgres") fail("supabase_admin_login_mismatch");
    projectRef = assertProjectRef(labels[1] ?? "");
    connectionMode = "direct";
  }
  assertExpectedProjectRef(projectRef, input.expectedProjectRef);

  return { projectRef, connectionMode, database: "postgres", loginRole: "postgres" };
}
