import { connect } from "node:net";

import { canonicalize, parseJsonStrict } from "./canonical.mjs";
import { CustodyError, invariant } from "./errors.mjs";

export async function brokerRequest(socketPath, request, { timeoutMs = 3_000, maxResponseBytes = 1_048_576 } = {}) {
  invariant(typeof socketPath === "string" && socketPath.startsWith("/") && !socketPath.includes("/../"), "SOCKET_PATH_INVALID", "Broker socket path must be absolute and normalized.");
  const outbound = Buffer.from(`${canonicalize(request)}\n`, "utf8");
  return new Promise((resolvePromise, reject) => {
    const socket = connect(socketPath);
    let settled = false;
    let response = Buffer.alloc(0);
    const finishError = (error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(error instanceof CustodyError ? error : new CustodyError("BROKER_TRANSPORT_FAILED", "Broker transport failed.", { cause: error.message }));
    };
    socket.setTimeout(timeoutMs, () => finishError(new CustodyError("BROKER_TRANSPORT_TIMEOUT", "Broker response timed out; command outcome may be unknown and must be reconciled by command ID.")));
    // Half-close the request side after the one canonical NDJSON frame. The
    // broker does not dispatch until EOF proves that no second frame or
    // trailing bytes can follow the authorized request.
    socket.once("connect", () => socket.end(outbound));
    socket.on("data", (chunk) => {
      if (settled) return;
      response = Buffer.concat([response, chunk]);
      if (response.length > maxResponseBytes) return finishError(new CustodyError("BROKER_RESPONSE_TOO_LARGE", "Broker response exceeded the limit."));
      const newline = response.indexOf(0x0a);
      if (newline < 0) return;
      try {
        const parsed = parseJsonStrict(response.subarray(0, newline).toString("utf8"), "broker response");
        settled = true;
        socket.end();
        resolvePromise(parsed);
      } catch (error) { finishError(error); }
    });
    socket.once("error", finishError);
    socket.once("end", () => {
      if (!settled) finishError(new CustodyError("BROKER_RESPONSE_TRUNCATED", "Broker closed before one complete response."));
    });
  });
}

export function publicStatusRequest() {
  return { protocolVersion: "AGNG-SECTOR10-CUSTODY/1", operation: "STATUS", documentClass: "SECTOR10_PUBLIC_STATUS_REQUEST" };
}
