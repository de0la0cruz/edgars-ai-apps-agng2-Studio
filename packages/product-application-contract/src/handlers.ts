import { problem, type ProblemDetails } from "./problem.js";
import { OPERATIONS, type OperationSpec } from "./ops.js";
import { requestDigest } from "./digest.js";

export const PRODUCT_ROUTE_ACTIVE = false as const;
export const PRODUCT_6 = false as const;
export const FUNCTIONAL_PRODUCT_ACTIVE = false as const;

/** D1A one-shot is permanently closed — never reused. */
export const D1A_CANARY_EFFECT_ID = "aen-canary-wave6-supported-baseline-2026-08-08-v1" as const;
export const D1A_REUSE_PROHIBITED = true as const;

export type AdapterCapability =
  | { state: "UNBOUND"; reason: string }
  | { state: "DISABLED"; reason: string }
  | { state: "BOUND_PENDING_RUNTIME"; reason: string }
  | { state: "READY"; reason: string };

export type ContractResponse =
  | {
      ok: true;
      status: number;
      operationId: string;
      contractVersion: string;
      requestDigest: string;
      body: Record<string, unknown>;
    }
  | {
      ok: false;
      status: number;
      operationId: string;
      contractVersion: string;
      requestDigest: string;
      problem: ProblemDetails;
    };

function findOp(operationId: string): OperationSpec | undefined {
  return OPERATIONS.find((o) => o.operationId === operationId);
}

function baseReceipt(
  op: OperationSpec,
  req: Record<string, unknown>,
  state: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const digest = requestDigest({ operationId: op.operationId, ...req });
  return {
    schemaVersion: "agng-product-operation-receipt-v1",
    operationId: op.operationId,
    contractVersion: op.contractVersion,
    gapId: op.gapId,
    requestDigest: digest,
    state,
    productRouteActive: PRODUCT_ROUTE_ACTIVE,
    product6: PRODUCT_6,
    functionalProductActive: FUNCTIONAL_PRODUCT_ACTIVE,
    d1aReuseProhibited: D1A_REUSE_PROHIBITED,
    closedD1aEffectId: D1A_CANARY_EFFECT_ID,
    costDisclosure: "NOT_CONFIGURED",
    feeDisclosure: "NOT_CONFIGURED",
    retentionDisclosure: "NOT_CONFIGURED",
    privacyClass: "OWNER_CONTROLLED_CANARY_ONLY",
    observedAt: new Date().toISOString(),
    ...extra,
  };
}

/** Server facade: never trusts client-supplied role/tenant/completion claims. */
export function handleProductOperation(
  operationId: string,
  input: {
    method: string;
    body?: Record<string, unknown>;
    headers?: Record<string, string | undefined>;
  },
): ContractResponse {
  const op = findOp(operationId);
  if (!op || op.gapClass === "RUNTIME_EVIDENCE") {
    const p = problem(404, "operation_not_found", "Not Found", `Unknown operation ${operationId}`);
    return {
      ok: false,
      status: 404,
      operationId,
      contractVersion: "v1",
      requestDigest: requestDigest({ operationId, method: input.method }),
      problem: p,
    };
  }

  if (input.method !== op.method) {
    return {
      ok: false,
      status: 405,
      operationId: op.operationId,
      contractVersion: op.contractVersion,
      requestDigest: requestDigest({ operationId, method: input.method }),
      problem: problem(405, "method_not_allowed", "Method Not Allowed", `Use ${op.method}`),
    };
  }

  // Reject client authority claims
  const body = input.body ?? {};
  for (const forbidden of ["role", "tenantId", "isOwner", "completed", "aenCommit", "product6"]) {
    if (forbidden in body) {
      return {
        ok: false,
        status: 400,
        operationId: op.operationId,
        contractVersion: op.contractVersion,
        requestDigest: requestDigest({ operationId, body }),
        problem: problem(
          400,
          "client_claim_forbidden",
          "Bad Request",
          `Client-supplied ${forbidden} is never authoritative`,
          { operationId: op.operationId },
        ),
      };
    }
  }

  // Unknown fields policy: reject extras on POST
  if (op.method === "POST") {
    const allowed = new Set(["idempotencyKey", "resourceId", "decision", "intentDigest"]);
    for (const k of Object.keys(body)) {
      if (!allowed.has(k)) {
        return {
          ok: false,
          status: 400,
          operationId: op.operationId,
          contractVersion: op.contractVersion,
          requestDigest: requestDigest({ operationId, body }),
          problem: problem(400, "unknown_field", "Bad Request", `Unknown field ${k}`, {
            operationId: op.operationId,
          }),
        };
      }
    }
  }

  // Route policy: product mutations stay disabled while PRODUCT_ROUTE_ACTIVE is false
  if (op.method === "POST" && PRODUCT_ROUTE_ACTIVE === false) {
    const receipt = baseReceipt(op, body, "DISABLED", {
      adapter: adapterFor(op.gapId),
      idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
    });
    return {
      ok: false,
      status: 503,
      operationId: op.operationId,
      contractVersion: op.contractVersion,
      requestDigest: String(receipt.requestDigest),
      problem: problem(
        503,
        "product_route_disabled",
        "Service Unavailable",
        "PRODUCT_ROUTE_ACTIVE is false; Owner-controlled canary enable is required before mutation",
        {
          operationId: op.operationId,
          requestDigest: String(receipt.requestDigest),
        },
      ),
    };
  }

  // GET capability / status surfaces
  const receipt = baseReceipt(op, body, terminalState(op), {
    adapter: adapterFor(op.gapId),
    sourceTerminal: op.sourceTerminal,
    route: op.route,
  });

  if (op.sourceTerminal === "SOURCE_IMPLEMENTED_DISABLED") {
    return {
      ok: true,
      status: 200,
      operationId: op.operationId,
      contractVersion: op.contractVersion,
      requestDigest: String(receipt.requestDigest),
      body: { ...receipt, disposition: "DISABLED_TYPED" },
    };
  }

  if (op.sourceTerminal === "SOURCE_IMPLEMENTED_PENDING_RUNTIME_BINDING") {
    return {
      ok: true,
      status: 200,
      operationId: op.operationId,
      contractVersion: op.contractVersion,
      requestDigest: String(receipt.requestDigest),
      body: { ...receipt, disposition: "PENDING_RUNTIME_BINDING" },
    };
  }

  // READ_ONLY route policy
  return {
    ok: true,
    status: 200,
    operationId: op.operationId,
    contractVersion: op.contractVersion,
    requestDigest: String(receipt.requestDigest),
    body: {
      ...receipt,
      disposition: "READ_ONLY",
      productRouteActive: PRODUCT_ROUTE_ACTIVE,
    },
  };
}

function terminalState(op: OperationSpec): string {
  switch (op.sourceTerminal) {
    case "SOURCE_IMPLEMENTED_DISABLED":
      return "DISABLED";
    case "SOURCE_IMPLEMENTED_PENDING_RUNTIME_BINDING":
      return "PENDING_RUNTIME_BINDING";
    case "SOURCE_IMPLEMENTED_READ_ONLY":
      return "READ_ONLY";
    case "BLOCKED_EXACT_SEMANTIC_DECISION":
      return "BLOCKED_SEMANTIC_DECISION";
  }
}

function adapterFor(gapId: string): AdapterCapability {
  switch (gapId) {
    case "G-11":
      return { state: "UNBOUND", reason: "provider credentials and budget receipt not current" };
    case "G-12":
      return { state: "UNBOUND", reason: "archive destination and retention receipt not current" };
    case "G-13":
      return {
        state: "DISABLED",
        reason: "distinct product AEN message not enabled; D1A one-shot closed and non-reusable",
      };
    case "G-14":
      return { state: "READY", reason: "route policy enforced productRouteActive=false" };
    default:
      return {
        state: "BOUND_PENDING_RUNTIME",
        reason: "source contract present; runtime binding/effect gated to Phase II",
      };
  }
}

export function coverageMap(): Array<{
  gapId: string;
  operationId: string;
  sourceTerminal: string;
  route: string;
  method: string;
  gapClass: string;
}> {
  return OPERATIONS.map((o) => ({
    gapId: o.gapId,
    operationId: o.operationId,
    sourceTerminal: o.sourceTerminal,
    route: o.route,
    method: o.method,
    gapClass: o.gapClass,
  }));
}
