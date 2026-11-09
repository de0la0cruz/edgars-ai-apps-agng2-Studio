import { canonical, digest, parseStrict, payloadDigest } from "./canonical.mjs";
import { ROOT, objectKeys, validateRequest } from "./contracts.mjs";
import { readBounded } from "./refs.mjs";
import { requireThat } from "./errors.mjs";
import { runFixture } from "./runner.mjs";
import { publicSummary } from "./redaction.mjs";
export function selectedPath(value, kind) {
  requireThat(
    typeof value === "string" && new RegExp("^" + kind + "/[a-z0-9-]+\\.json$").test(value),
    "FACE_PATH_NOT_ALLOWED",
  );
  return value;
}
export function plan(relative, { now = Date.now(), root = ROOT } = {}) {
  selectedPath(relative, "requests");
  const bytes = readBounded(root, relative),
    request = parseStrict(bytes);
  validateRequest(request, { now });
  const f = request.payload.fixture_ref;
  readBounded(root, f.path, f);
  const value = {
    schema: "cerg.perimeter.fixture-plan.v1",
    scope: "OFFLINE_FIXTURE_ONLY",
    request_ref: { path: relative, sha256: digest(bytes), bytes: bytes.length },
    request_id: request.request_id,
    integration: request.integration,
    operation: request.operation,
    fixture_ref: f,
    expires_at: request.expires_at,
    effects: { network: 0, filesystem: 0, core: 0 },
    green: false,
    live: false,
  };
  return { ...value, plan_sha256: payloadDigest(value) };
}
export function runPlan(value, { now = Date.now(), root = ROOT } = {}) {
  objectKeys(value, [
    "schema",
    "scope",
    "request_ref",
    "request_id",
    "integration",
    "operation",
    "fixture_ref",
    "expires_at",
    "effects",
    "green",
    "live",
    "plan_sha256",
  ]);
  objectKeys(value.request_ref, ["path", "sha256", "bytes"]);
  selectedPath(value.request_ref.path, "requests");
  const bytes = readBounded(root, value.request_ref.path, value.request_ref),
    expected = plan(value.request_ref.path, { now, root });
  requireThat(canonical(expected) === canonical(value), "PLAN_DRIFT");
  return publicSummary(runFixture(parseStrict(bytes), { now, root }));
}
