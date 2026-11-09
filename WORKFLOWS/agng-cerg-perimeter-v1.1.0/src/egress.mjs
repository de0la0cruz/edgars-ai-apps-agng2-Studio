import { PerimeterError } from "./errors.mjs";
// No transport exists in P2-P4. Changing a config flag cannot enable network.
export function requestExternal() {
  throw new PerimeterError("EGRESS_DISABLED_OFFLINE_BUILD", 3);
}
