export function publicSummary(result) {
  return {
    schema: "cerg.perimeter.summary.v1",
    status: result.status,
    integration: result.integration,
    request_id: result.request_id,
    result_sha256: result.result_sha256,
    evidence_class: result.evidence_class,
    effects: { network: 0, filesystem: 0, core: 0 },
    green: false,
    live: false,
    next_exact: "BIND_ONE_P5_CANARY",
  };
}
