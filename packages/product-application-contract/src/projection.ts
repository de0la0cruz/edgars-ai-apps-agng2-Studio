import { createHash } from "node:crypto";
import {
  coverageMap,
  PRODUCT_ROUTE_ACTIVE,
  PRODUCT_6,
  FUNCTIONAL_PRODUCT_ACTIVE,
} from "./handlers.js";
import { PRODUCT_APPLICATION_OPERATION_GRAPH_VERSION, OPERATIONS } from "./ops.js";

export function buildA1ProductInterfaceProjection(): {
  projection: Record<string, unknown>;
  digestSha256: string;
} {
  const projection = {
    schemaVersion: "agng-a1-product-interface-projection-v1",
    operationGraphVersion: PRODUCT_APPLICATION_OPERATION_GRAPH_VERSION,
    productRouteActive: PRODUCT_ROUTE_ACTIVE,
    product6: PRODUCT_6,
    functionalProductActive: FUNCTIONAL_PRODUCT_ACTIVE,
    gapCoverage: coverageMap(),
    interfaceEpochFrozen: true,
    disclosure:
      "AEN commit is proven only by committed code zero + required readback; HTTP/UI is not an AEN commit. Single-validator D1A — no BFT redundancy. D1A canary is not product semantics.",
    sourceTerminals: Object.fromEntries(
      OPERATIONS.filter((o) => o.gapClass === "SOURCE_INTERFACE").map((o) => [
        o.gapId,
        o.sourceTerminal,
      ]),
    ),
  };
  const digestSha256 = createHash("sha256").update(JSON.stringify(projection)).digest("hex");
  return { projection, digestSha256 };
}
