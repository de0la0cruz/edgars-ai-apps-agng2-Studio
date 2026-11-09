import { requireThat, PerimeterError } from "./errors.mjs";
import { parseStrict } from "./canonical.mjs";
import { readBounded } from "./refs.mjs";
import { ROOT, validateRequest } from "./contracts.mjs";
export function binding() {
  const v = parseStrict(readBounded(ROOT, "config/offline.json"));
  requireThat(
    v.scope === "P2_P4_OFFLINE_ONLY" &&
      v.external_requests === 0 &&
      v.external_budget_usd === 0 &&
      v.unattended === false,
    "OFFLINE_BINDING_DRIFT",
  );
  requireThat(
    Object.keys(v.adapters_enabled).length === 5 &&
      Object.values(v.adapters_enabled).every((x) => x === false),
    "EXTERNAL_EFFECT_NOT_AUTHORIZED",
    3,
  );
  return v;
}
export function admitOffline(request, opts) {
  binding();
  return validateRequest(request, opts);
}
export function denyLiveEffect() {
  binding();
  throw new PerimeterError("EXTERNAL_AND_PERSISTENT_EFFECTS_HELD_P5_REQUIRED", 3);
}
export function knownBudget(b) {
  requireThat(
    b &&
      b.measured === true &&
      b.stale === false &&
      Number.isFinite(b.remaining) &&
      b.remaining >= 0,
    "BUDGET_UNKNOWN_OR_STALE",
    3,
  );
}
