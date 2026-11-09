import { admitOffline } from "./policy.mjs";
import { ROOT, validateRecord } from "./contracts.mjs";
import { readBounded } from "./refs.mjs";
import { parseStrict, payloadDigest } from "./canonical.mjs";
import { apify } from "./adapters/apify.mjs";
import { obsidian } from "./adapters/obsidian.mjs";
import { ycQM } from "./adapters/yc-qm.mjs";
import { qmTasks } from "./adapters/qm-tasks.mjs";
import { voyage } from "./adapters/voyage.mjs";
const adapters = {
  APIFY: apify,
  OBSIDIAN: obsidian,
  YC_QM: ycQM,
  QM_TASKS: qmTasks,
  VOYAGE: voyage,
};
export function runFixture(request, { now = Date.now(), root = ROOT } = {}) {
  admitOffline(request, { now });
  const r = request.payload.fixture_ref,
    f = parseStrict(readBounded(root, r.path, r));
  const value = adapters[request.integration](f, request);
  validateRecord(request.integration, value.record);
  const out = {
    schema: "cerg.perimeter.fixture-result.v1",
    status: "FIXTURE_PASS_NOT_LIVE",
    integration: request.integration,
    request_id: request.request_id,
    evidence_class: "SYNTHETIC_FIXTURE",
    input_sha256: payloadDigest(request),
    record: value.record,
    details: value.details,
    effects: { network: 0, filesystem: 0, core: 0 },
    green: false,
    live: false,
  };
  const result_sha256 = payloadDigest(out);
  return { ...out, result_sha256 };
}
