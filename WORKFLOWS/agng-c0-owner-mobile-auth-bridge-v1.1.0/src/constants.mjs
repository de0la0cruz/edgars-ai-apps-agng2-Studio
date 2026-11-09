import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_VERSION = "1.1.0";
export const PROTOCOL_VERSION = "AGNG-C0-OWNER-MOBILE-AUTH-BRIDGE/1.1.0";
export const BASE_PROTOCOL = "AEN-TRIAD/1.0.0";
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const REQUEST_ID_RE = /^C0-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{32}$/;
export const LEGACY_REQUEST_ID_RE = /^C0-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;
export const AEN_REQUEST_ID_RE = /^req_[0-9a-f]{32}$/;
export const TERMINAL_ID_RE = /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/;

export const RESPONSE_STATUSES = Object.freeze([
  "APPROVED",
  "DENIED",
  "MODIFIED",
  "NEED_INFO",
]);

export const PROJECTED_STATUSES = Object.freeze([
  "PENDING_NONAUTHORITATIVE",
  "APPROVED",
  "DENIED",
  "MODIFIED",
  "NEED_INFO",
  "EXPIRED",
  "QUARANTINED",
]);

export const ROUTES = Object.freeze([
  "",
  "ROUTE:C0",
  "ROUTE:A0",
  "ROUTE:G0",
  "ROUTE:A1",
  "ROUTE:TRIAD",
  "ROUTE:A0,G0",
  "ROUTE:A0,A1",
]);

export const EFFECT_CLASSES = Object.freeze([
  "LOCAL_DANGEROUS",
  "LOCAL_PUBLISH_PREP",
  "OWNER_TEXT_EDIT",
  "OTHER",
  "A1_UI_PEN_REQUEST",
  "AEN_EXTERNAL_REQUEST",
  "AEN_SIGN_REQUEST",
  "AEN_BROADCAST_REQUEST",
  "NETLIFY_PREVIEW_REQUEST",
  "NETLIFY_PROD_REQUEST",
  "SUPABASE_MUTATION_REQUEST",
]);

export const LOCAL_EMPTY_ROUTE_CLASSES = new Set([
  "LOCAL_DANGEROUS",
  "LOCAL_PUBLISH_PREP",
  "OWNER_TEXT_EDIT",
  "OTHER",
]);

export const EXTERNAL_EFFECT_CLASSES = new Set([
  "AEN_EXTERNAL_REQUEST",
  "AEN_SIGN_REQUEST",
  "AEN_BROADCAST_REQUEST",
  "NETLIFY_PREVIEW_REQUEST",
  "NETLIFY_PROD_REQUEST",
  "SUPABASE_MUTATION_REQUEST",
]);

export const FORMAL_REQUEST_REQUIRED_CLASSES = new Set([
  "AEN_SIGN_REQUEST",
  "AEN_BROADCAST_REQUEST",
  "NETLIFY_PROD_REQUEST",
  "SUPABASE_MUTATION_REQUEST",
]);

export const AUTO_LOOP_EXCLUDED_CLASSES = new Set([
  "WORK_PACKAGE",
  "CUSTODY_ALLOCATION",
]);

export const TERMINALS = Object.freeze({
  APPROVED: "MOBILE_PREDICATE_ACCEPTED",
  DENIED: "MOBILE_PREDICATE_DENIED",
  MODIFIED: "MODIFIED_CANDIDATE",
  NEED_INFO: "NEED_INFO",
  EXPIRED: "EXPIRED",
  QUARANTINED: "QUARANTINED",
});

export const MAX_BODY_BYTES = 4096;
export const MAX_ENVELOPE_BYTES = 16384;
export const MAX_SUMMARY_BYTES = 240;
export const DEFAULT_TTL_SECONDS = 900;
export const MAX_TTL_SECONDS = 3600;
export const MIN_TTL_SECONDS = 60;

export const HANDOFF_FLAGS = Object.freeze({
  completionCanSatisfyTriadGate: false,
  custodyEffectAllowed: false,
  deliveryRequiredForProgress: false,
  semanticOutcomeEstablished: false,
  custodyTransferred: false,
});
