import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import path from "node:path";
import type { NextRequest } from "next/server";
import { z } from "zod";
import type { CergSession } from "./cerg-browser-types";
import { CergError, isExists, privateDirectory, readJson, writeOnce } from "./cerg-storage";

export const CERG_COOKIE = "agng_cerg_owner";
export const CERG_CSRF_COOKIE = "agng_cerg_csrf";
export const CERG_OWNER = "cerg-local-owner";
const lifetime = 8 * 60 * 60 * 1000;
const capabilitySchema = z
  .object({
    schema: z.literal("cerg-studio-web-owner-v1"),
    capability: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
  })
  .strict();
const sessionSchema = z
  .object({
    owner: z.literal(CERG_OWNER),
    id: z.string().regex(/^[a-f0-9]{32}$/u),
    expires: z.number().int(),
  })
  .strict();
function equal(a: string, b: string): boolean {
  const aa = Buffer.from(a),
    bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
export function assertCergLocalRequest(request: NextRequest, mutation = false): void {
  if (process.env.AGNG_CERG_LOCAL_OWNER !== "true")
    throw new CergError(404, "CERG_DISABLED", "Local Studio is not enabled.");
  const expected = new URL(process.env.CERG_WEB_ORIGIN ?? "http://127.0.0.1:3000");
  if (
    expected.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(expected.hostname) ||
    expected.pathname !== "/"
  )
    throw new CergError(
      503,
      "LOCAL_ORIGIN_CONFIGURATION",
      "Local Studio origin is not configured correctly.",
    );
  const incoming = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host");
  if (
    request.headers.get("host") !== expected.host ||
    incoming.port !== expected.port ||
    !["127.0.0.1", "localhost"].includes(incoming.hostname) ||
    incoming.protocol !== expected.protocol ||
    (forwardedHost !== null && forwardedHost !== expected.host) ||
    request.headers.has("forwarded") ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    throw new CergError(403, "LOCAL_ORIGIN_REQUIRED", "Use the dedicated local Studio address.");
  const origin = request.headers.get("origin");
  if ((mutation && origin !== expected.origin) || (origin !== null && origin !== expected.origin))
    throw new CergError(403, "LOCAL_ORIGIN_REQUIRED", "Local Studio origin validation failed.");
}
export async function provisionCergCapability(state: string): Promise<string> {
  await privateDirectory(state);
  const filename = path.join(state, "OWNER_CAPABILITY.json");
  try {
    await writeOnce(filename, {
      schema: "cerg-studio-web-owner-v1",
      capability: randomBytes(32).toString("base64url"),
    });
  } catch (error) {
    if (!isExists(error)) throw error;
  }
  capabilitySchema.parse(await readJson(filename, 1024, true));
  return filename;
}
async function capability(state: string): Promise<string> {
  await privateDirectory(state);
  try {
    return capabilitySchema.parse(
      await readJson(path.join(state, "OWNER_CAPABILITY.json"), 1024, true),
    ).capability;
  } catch {
    throw new CergError(
      401,
      "LOCAL_OWNER_UNLOCK_REQUIRED",
      "Open Studio with its local launcher to unlock this browser.",
    );
  }
}
function sign(key: string, body: string): string {
  return createHmac("sha256", key).update(body).digest("base64url");
}
export async function issueCergSession(
  candidate: string,
  state: string,
  now = Date.now(),
): Promise<{ cookie: string; session: CergSession }> {
  const key = await capability(state);
  if (!/^[A-Za-z0-9_-]{43}$/u.test(candidate) || !equal(candidate, key))
    throw new CergError(
      401,
      "LOCAL_OWNER_UNLOCK_REQUIRED",
      "The local owner capability did not match.",
    );
  const body = { owner: CERG_OWNER, id: randomBytes(16).toString("hex"), expires: now + lifetime };
  const encoded = Buffer.from(JSON.stringify(body)).toString("base64url");
  return {
    cookie: `${encoded}.${sign(key, encoded)}`,
    session: {
      mode: "local-owner",
      csrfToken: sign(key, `csrf:${body.id}`),
      expiresAt: new Date(body.expires).toISOString(),
    },
  };
}
export async function requireCergSession(
  request: NextRequest,
  state: string,
  mutation = false,
  now = Date.now(),
): Promise<CergSession> {
  assertCergLocalRequest(request, mutation);
  const key = await capability(state);
  const cookie = request.cookies.get(CERG_COOKIE)?.value;
  const denied = () =>
    new CergError(
      401,
      "LOCAL_OWNER_UNLOCK_REQUIRED",
      "Open Studio with its local launcher to unlock this browser.",
    );
  if (!cookie || cookie.length > 1024) throw denied();
  const [body, signature, extra] = cookie.split(".");
  if (!body || !signature || extra || !equal(sign(key, body), signature)) throw denied();
  let session: z.infer<typeof sessionSchema>;
  try {
    session = sessionSchema.parse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
  } catch {
    throw denied();
  }
  if (session.expires <= now || session.expires > now + lifetime) throw denied();
  const csrfToken = sign(key, `csrf:${session.id}`);
  if (mutation && !equal(request.headers.get("x-csrf-token") ?? "", csrfToken))
    throw new CergError(403, "CSRF_INVALID", "Refresh the local Studio session before submitting.");
  return { mode: "local-owner", csrfToken, expiresAt: new Date(session.expires).toISOString() };
}
