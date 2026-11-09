import { fixture, id, list, objectKeys, syntheticURL, ref, text } from "./common.mjs";
import { payloadDigest } from "../canonical.mjs";
import { requireThat } from "../errors.mjs";
export function apify(f, request) {
  fixture(f, "APIFY", ["actor_id", "build_id", "dataset_id", "pages", "total"]);
  id(f.actor_id);
  id(f.build_id);
  id(f.dataset_id);
  const pages = list(f.pages),
    items = [],
    seen = new Set();
  for (const page of pages) {
    objectKeys(page, ["offset", "items"]);
    requireThat(page.offset === items.length, "DATASET_PAGE_GAP");
    for (const item of list(page.items)) {
      objectKeys(item, ["id", "url", "text"]);
      id(item.id);
      syntheticURL(item.url);
      text(item.text);
      requireThat(!seen.has(item.id), "DATASET_DUPLICATE");
      seen.add(item.id);
      items.push(item);
      requireThat(items.length <= 100, "FIXTURE_ITEM_BUDGET");
    }
  }
  requireThat(Number.isInteger(f.total) && f.total === items.length, "DATASET_COUNT_MISMATCH");
  const raw = ref("apify-dataset", items);
  return {
    record: {
      schema: "cerg.apify-candidate.v1",
      actor_id: f.actor_id,
      actor_build_id: f.build_id,
      actor_task_id: null,
      run_id: "fixture-" + request.request_id,
      dataset_id: f.dataset_id,
      input_sha256: payloadDigest(f),
      dataset_sha256: raw.sha256,
      items: items.length,
      raw_artifact: raw,
      requested_urls: [...new Set(items.map((x) => x.url))],
      retrieved_at: request.issued_at,
      rights_review: { status: "HOLD", evidence_refs: [] },
      content_class: "PUBLIC_WEB_CANDIDATE_UNTRUSTED",
      admission: "NOT_ADMITTED",
    },
    details: {
      materialized: false,
      raw_reference_kind: "SYNTHETIC_MEMORY_ONLY",
      source_membership: false,
    },
  };
}
