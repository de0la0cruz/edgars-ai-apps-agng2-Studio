/**
 * PRODUCT_APPLICATION_OPERATION_GRAPH.v1 — G-01…G-14 source contracts.
 * Derived from A1 product-surface sequence + PRODUCT_1 + Owner product-truth axes.
 * Exact A1 sixteen-row ledger bytes were not found on disk; this graph is
 * reconstructed from admitted A1 surface map / product-truth / PRODUCT_1 seals
 * and is the Phase I source-of-truth for fan-in until A1 supplies a superseding
 * exact ledger admission.
 */
export const PRODUCT_APPLICATION_OPERATION_GRAPH_VERSION =
  "agng-product-application-operation-graph-v1" as const;

export type SourceTerminal =
  | "SOURCE_IMPLEMENTED_READ_ONLY"
  | "SOURCE_IMPLEMENTED_DISABLED"
  | "SOURCE_IMPLEMENTED_PENDING_RUNTIME_BINDING"
  | "BLOCKED_EXACT_SEMANTIC_DECISION";

export type GapRowClass = "SOURCE_INTERFACE" | "RUNTIME_EVIDENCE";

export type OperationSpec = {
  gapId: string;
  gapClass: GapRowClass;
  operationId: string;
  contractVersion: string;
  route: string;
  method: "GET" | "POST";
  sourceTerminal: SourceTerminal;
  a1RequiredObservable: string;
  controllingOwnerSemantic: string;
  auth: string;
  productRouteActiveRequired: false;
  d1aReuse: false;
};

export const OPERATIONS: readonly OperationSpec[] = Object.freeze([
  {
    gapId: "G-01",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.session.status",
    contractVersion: "v1",
    route: "/api/product/v1/session",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_PENDING_RUNTIME_BINDING",
    a1RequiredObservable: "SESSION_AUTH distinct presentation state",
    controllingOwnerSemantic:
      "Session authentication is distinct from product-intent authorization",
    auth: "optional_bearer_or_cookie_server_verified",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-02",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.intent.review",
    contractVersion: "v1",
    route: "/api/product/v1/intent/review",
    method: "POST",
    sourceTerminal: "SOURCE_IMPLEMENTED_DISABLED",
    a1RequiredObservable: "PRODUCT_INTENT_AUTHORIZATION distinct action",
    controllingOwnerSemantic: "Product-intent authorization is an explicit Owner/user action",
    auth: "server_verified_session_plus_step_up_when_configured",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-03",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.s2.preview.decide",
    contractVersion: "v1",
    route: "/api/product/v1/s2/preview/decide",
    method: "POST",
    sourceTerminal: "SOURCE_IMPLEMENTED_DISABLED",
    a1RequiredObservable: "S2_PREVIEW_APPROVAL approve-only; reject leaves no archive/ledger path",
    controllingOwnerSemantic: "S2 preview approval/rejection is distinct from final tx signature",
    auth: "server_verified_session",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-04",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.tx.prepare",
    contractVersion: "v1",
    route: "/api/product/v1/tx/prepare",
    method: "POST",
    sourceTerminal: "SOURCE_IMPLEMENTED_DISABLED",
    a1RequiredObservable: "FINAL_TYPED_TX_SIGNATURE boundary without signing secrets in UI",
    controllingOwnerSemantic:
      "Final typed product message is distinct from D1A canary and from session auth",
    auth: "server_verified_session_plus_product_intent",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-05",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.tx.status",
    contractVersion: "v1",
    route: "/api/product/v1/tx/status",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_PENDING_RUNTIME_BINDING",
    a1RequiredObservable: "CHECKTX_PENDING is not success",
    controllingOwnerSemantic: "CheckTx/mempool admission is pending only",
    auth: "server_verified_session",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-06",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.tx.reconcile",
    contractVersion: "v1",
    route: "/api/product/v1/tx/reconcile",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_PENDING_RUNTIME_BINDING",
    a1RequiredObservable: "COMMIT_UNKNOWN_RECONCILE held; no blind retry",
    controllingOwnerSemantic: "Unknown outcomes quarantine; no blind retry",
    auth: "server_verified_session",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-07",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.tx.rejection",
    contractVersion: "v1",
    route: "/api/product/v1/tx/rejection",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_PENDING_RUNTIME_BINDING",
    a1RequiredObservable: "COMMITTED_NONZERO_REJECT terminal; no replay",
    controllingOwnerSemantic: "Committed nonzero execution is terminal rejection",
    auth: "server_verified_session",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-08",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.tx.success",
    contractVersion: "v1",
    route: "/api/product/v1/tx/success",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_PENDING_RUNTIME_BINDING",
    a1RequiredObservable: "COMMITTED_ZERO_PLUS_READBACK_SUCCESS only after multi-surface readback",
    controllingOwnerSemantic: "Success only after committed code zero + required readbacks",
    auth: "server_verified_session",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-09",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product1.device.pairing.status",
    contractVersion: "v1",
    route: "/api/product/v1/product1/pairing/status",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_PENDING_RUNTIME_BINDING",
    a1RequiredObservable: "PRODUCT_1 device pairing auth class (not wallet SIWE as product auth)",
    controllingOwnerSemantic: "PRODUCT_1 device pairing remains authoritative product-auth class",
    auth: "device_pairing_challenge_or_bridge_signed",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-10",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product1.job.submit",
    contractVersion: "v1",
    route: "/api/product/v1/product1/jobs",
    method: "POST",
    sourceTerminal: "SOURCE_IMPLEMENTED_DISABLED",
    a1RequiredObservable:
      "Allowlisted PRODUCT_1 job submit remains fail-closed until route policy enable",
    controllingOwnerSemantic: "PRODUCT_1 allowlist operations; not on-chain destination",
    auth: "bridge_signed_request",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-11",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.provider.capability",
    contractVersion: "v1",
    route: "/api/product/v1/provider/capability",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_DISABLED",
    a1RequiredObservable: "Provider capability typed unavailable when unbound",
    controllingOwnerSemantic: "Missing provider config never invokes external systems",
    auth: "server_verified_session",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-12",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.archive.capability",
    contractVersion: "v1",
    route: "/api/product/v1/archive/capability",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_DISABLED",
    a1RequiredObservable: "Archive capability typed unavailable when unbound",
    controllingOwnerSemantic: "Immutable archive create/readback is Phase II gated",
    auth: "server_verified_session",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-13",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.aen.capability",
    contractVersion: "v1",
    route: "/api/product/v1/aen/capability",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_DISABLED",
    a1RequiredObservable: "Distinct product AEN message path; D1A canary not product semantics",
    controllingOwnerSemantic:
      "D1A MsgRecordCanaryEffect permanently closed; product message is distinct",
    auth: "server_verified_session",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-14",
    gapClass: "SOURCE_INTERFACE",
    operationId: "product.route.policy",
    contractVersion: "v1",
    route: "/api/product/v1/route/policy",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_READ_ONLY",
    a1RequiredObservable: "PRODUCT_ROUTE_ACTIVE false unless Owner-controlled canary enable",
    controllingOwnerSemantic: "Public multi-user mutation route remains inactive by default",
    auth: "public_or_session",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-15",
    gapClass: "RUNTIME_EVIDENCE",
    operationId: "runtime.aen.commit.proof",
    contractVersion: "v1",
    route: "N/A_RUNTIME_ONLY",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_PENDING_RUNTIME_BINDING",
    a1RequiredObservable: "Committed product effect + H+1 AppHash runtime proof",
    controllingOwnerSemantic: "Phase II product saga only; not source-success convertible",
    auth: "runtime_gate",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
  {
    gapId: "G-16",
    gapClass: "RUNTIME_EVIDENCE",
    operationId: "runtime.a1.live.acceptance",
    contractVersion: "v1",
    route: "N/A_RUNTIME_ONLY",
    method: "GET",
    sourceTerminal: "SOURCE_IMPLEMENTED_PENDING_RUNTIME_BINDING",
    a1RequiredObservable: "A1 live acceptance of deployed epoch after product canary",
    controllingOwnerSemantic:
      "Phase II join with A1 deployed digest; PEACH does not invent acceptance",
    auth: "runtime_gate",
    productRouteActiveRequired: false,
    d1aReuse: false,
  },
] as const);

export function interfaceOps(): OperationSpec[] {
  return OPERATIONS.filter((o) => o.gapClass === "SOURCE_INTERFACE");
}

export function runtimeOps(): OperationSpec[] {
  return OPERATIONS.filter((o) => o.gapClass === "RUNTIME_EVIDENCE");
}
