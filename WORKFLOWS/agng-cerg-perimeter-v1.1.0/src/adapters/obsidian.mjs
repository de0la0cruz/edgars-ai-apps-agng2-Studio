import { fixture, id, list, objectKeys, text, ref } from "./common.mjs";
import { digest } from "../canonical.mjs";
import { requireThat } from "../errors.mjs";
export function escapeMarkdown(v) {
  return text(v)
    .replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    )
    .replace(/[\\`*_{}\[\]()#!|~>]/g, (c) => "\\" + c)
    .replace(/:/g, "&#58;")
    .replace(/\r?\n/g, " ");
}
export function projectionState(expected, observed) {
  return digest(observed) === expected ? "UNCHANGED" : "DRIFT_PRESERVE_USER_BYTES";
}
export function obsidian(f, request) {
  fixture(f, "OBSIDIAN", ["run_id", "title", "receipts"]);
  id(f.run_id);
  text(f.title);
  const receipts = list(f.receipts),
    classes = [],
    refs = [];
  let body =
    "# " +
    escapeMarkdown(f.title) +
    "\n\nSynthetic fixture — rebuildable projection, not source or authority.\n";
  const seen = new Set();
  for (const r of receipts) {
    objectKeys(r, ["id", "run_id", "evidence_class", "locator", "text"]);
    id(r.id);
    requireThat(r.run_id === f.run_id && !seen.has(r.id), "RECEIPT_RUN_MISMATCH");
    seen.add(r.id);
    requireThat(
      ["LEXICAL_OCCURRENCE", "SOURCE_POSTURE", "TRUTH_NEUTRAL_ANALYSIS"].includes(r.evidence_class),
      "EVIDENCE_CLASS_REJECTED",
    );
    text(r.locator);
    text(r.text);
    classes.push(r.evidence_class);
    refs.push(ref("receipt-" + r.id, r));
    body +=
      "\n- " +
      escapeMarkdown(r.evidence_class) +
      " · " +
      escapeMarkdown(r.locator) +
      " — " +
      escapeMarkdown(r.text) +
      "\n";
  }
  return {
    record: {
      schema: "cerg.obsidian-projection.v1",
      projection_id: request.request_id,
      projection: true,
      authority: "REBUILDABLE_HUMAN_VIEW",
      product_version: "fixture-v1",
      run_id: f.run_id,
      source_receipt_refs: refs,
      evidence_classes: [...new Set(classes)],
      created_at: request.issued_at,
      content_sha256: digest(body),
      projection_encoding: "escaped-markdown-utf8-v1-body-only",
      vault_path: "/synthetic-not-on-disk/vault",
      relative_note_path: request.request_id + ".md",
      sync_mode: "LOCAL_ONLY",
      canonical: false,
    },
    details: { materialized: false, body, source_write: false },
  };
}
