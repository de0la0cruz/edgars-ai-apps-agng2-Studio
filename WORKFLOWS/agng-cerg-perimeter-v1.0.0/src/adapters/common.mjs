import { objectKeys } from "../contracts.mjs";
import { canonical, digest, LIMITS } from "../canonical.mjs";
import { requireThat } from "../errors.mjs";
export { objectKeys };
export function text(v) {
  requireThat(typeof v === "string" && v.length > 0 && v.length <= 8192, "FIXTURE_STRING_INVALID");
  return v;
}
export function id(v) {
  text(v);
  requireThat(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(v), "FIXTURE_ID_INVALID");
  return v;
}
export function list(v) {
  requireThat(Array.isArray(v) && v.length > 0 && v.length <= LIMITS.items, "FIXTURE_ITEM_BUDGET");
  return v;
}
export function ref(name, value) {
  const bytes = Buffer.from(canonical(value));
  return {
    path: "/synthetic-not-on-disk/" + name + ".json",
    sha256: digest(bytes),
    bytes: bytes.length,
  };
}
export function fixture(v, integration, keys) {
  objectKeys(v, ["synthetic", "integration", ...keys]);
  requireThat(v.synthetic === true && v.integration === integration, "OFFLINE_FIXTURE_ONLY");
}
export function syntheticURL(v) {
  text(v);
  const u = new URL(v);
  requireThat(
    u.protocol === "https:" &&
      u.hostname === "example.invalid" &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.hash,
    "FIXTURE_URL_NOT_ALLOWED",
  );
  return u.href;
}
