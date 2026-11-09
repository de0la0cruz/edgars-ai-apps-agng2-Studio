import { fixture, id, text, ref } from "./common.mjs";
import { requireThat } from "../errors.mjs";
export function ycQM(f, request) {
  fixture(f, "YC_QM", ["principal", "session_id", "intent", "requested_effect"]);
  text(f.principal);
  id(f.session_id);
  text(f.intent);
  requireThat(
    f.principal === request.issued_by &&
      ["PLAN_ONLY", "RUN_PROPOSAL", "EXPORT_PROPOSAL"].includes(f.requested_effect),
    "PROPOSAL_AUTHORITY_REJECTED",
  );
  return {
    record: {
      schema: "cerg.yc-qm-proposal.v1",
      principal: f.principal,
      session_id: f.session_id,
      proposal_id: request.request_id,
      requested_scope: ["SYNTHETIC_FIXTURE_ONLY"],
      intent: f.intent,
      requested_product: "CERG-R(ASe)LDLOMLAN",
      requested_version: "fixture-v1",
      activation_ref: ref("nonactivation", { synthetic: true, active: false }),
      candidate_refs: [],
      requested_effect: f.requested_effect,
      human_approval_ref: null,
      qm_cannot_authorize: true,
      status: "OWNER_ADMISSION_WAIT",
    },
    details: { issued_run_id: null, performed_effect: false, activation_verified: false },
  };
}
