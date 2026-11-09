import test from "node:test";
import assert from "node:assert/strict";
import { hostNameMatches } from "../src/doctor.mjs";

test("configured host name may match kernel hostname or exact LocalHostName", () => {
  assert.equal(hostNameMatches("Edgars-Air", "Edgars-Air", "Edgars-Air"), true);
  assert.equal(hostNameMatches("Edgars-Air", "other.example", "Edgars-Air"), true);
  assert.equal(hostNameMatches("Edgars-Air", "other.example", "Edgars-MacBook-Air"), false);
});
